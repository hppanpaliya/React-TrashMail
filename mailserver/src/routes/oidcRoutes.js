const express = require("express");
const rateLimit = require("express-rate-limit");
const { createHash, randomBytes } = require("node:crypto");
const { ObjectId } = require("mongodb");
const { authMiddleware } = require("../middleware/authMiddleware");
const { getDB } = require("../db");
const { oidcSettings, startAuthorization, resolveAuthorization } = require("../services/oidcService");
const { issueAccountToken } = require("../services/accountSessionService");
const auditService = require("../services/auditService");

const router = express.Router();
const lifetime = 5 * 60_000;
const users = () => getDB().collection("users");
const flows = () => getDB().collection("ssoFlows");
const cookieName = (settings) => settings.origin.protocol === "https:" ? "__Host-jsmails_sso" : "jsmails_sso_local";
const browserProof = (req) => req.get("cookie")?.split(/;\s*/)
  .find((cookie) => cookie.startsWith(`${cookieName(req.sso)}=`))
  ?.split("=")[1]?.match(/^[A-Za-z0-9_-]{43}$/)?.[0];
const proofHash = (proof) => createHash("sha256").update(proof).digest("base64url");
const cookieOptions = (settings) => ({ path: "/", httpOnly: true, sameSite: "lax", secure: settings.origin.protocol === "https:" });
const activeUser = (id) => ({ _id: new ObjectId(id), disabled: { $ne: true } });
const identityProjection = { ssoIdentity: 1 };
const showLink = (identity, issuer) => ({
  linked: identity?.issuer === issuer, linkedAt: identity?.issuer === issuer ? identity.linkedAt : null,
});
const failed = (res) => res.status(400).json({ error: "Team SSO could not be completed. Start again or use your password." });

const limiter = rateLimit({
  windowMs: 5 * 60_000, max: 80,
  standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many team SSO requests. Try again shortly." },
});

router.use((_req, res, next) => {
  res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" });
  next();
});

router.get("/config", (_req, res) => res.json({ enabled: Boolean(oidcSettings()) }));

router.use((req, res, next) => {
  const settings = oidcSettings();
  if (!settings) return res.status(404).json({ error: "Team SSO is unavailable." });
  if (req.method !== "GET" && req.get("origin") !== settings.origin.origin) {
    return res.status(403).json({ error: "This origin cannot use team SSO." });
  }
  req.sso = settings;
  next();
}, limiter);

async function start(req, res) {
  const userId = req.user ? new ObjectId(req.user.id) : null;
  if (userId) {
    const user = await users().findOne(activeUser(userId), { projection: identityProjection });
    if (!user || user.ssoIdentity) return res.status(409).json({ error: "Unlink your existing team account first." });
  }
  let authorization;
  try {
    authorization = await startAuthorization(req.sso);
  } catch {
    return res.status(503).json({ error: "Could not reach the team sign-in provider. You can use your password." });
  }
  const { state, nonce, verifier, redirectUrl } = authorization;
  const proof = randomBytes(32).toString("base64url");
  await flows().insertOne({
    _id: `state:${state}`, proof: proofHash(proof), expiresAt: new Date(Date.now() + lifetime),
    userId, state, nonce, verifier, issuer: req.sso.oidcIssuer, clientId: req.sso.oidcClientId,
  });
  res.cookie(cookieName(req.sso), proof, { ...cookieOptions(req.sso), maxAge: lifetime });
  return res.json({ redirectUrl });
}

router.post("/login/start", start);
router.post("/link/start", authMiddleware, start);

router.get("/callback", async (req, res) => {
  const errorPath = "/sso/complete?error=1";
  const proof = browserProof(req);
  // Rebuild the exact registered redirect URI without trusting Host or proxy headers.
  const callback = new URL(req.sso.redirectUri);
  const search = req.originalUrl.indexOf("?");
  if (search !== -1) callback.search = req.originalUrl.slice(search);
  const state = callback.searchParams.get("state");
  const responseIssuer = callback.searchParams.get("iss");
  if (!proof || !/^[A-Za-z0-9_-]{43}$/.test(state || "") || callback.searchParams.getAll("state").length !== 1 ||
      (responseIssuer !== null && responseIssuer !== req.sso.oidcIssuer)) {
    return res.redirect(303, errorPath);
  }
  const proofDigest = proofHash(proof);
  const flow = await flows().findOneAndDelete({
    _id: `state:${state}`, proof: proofDigest, issuer: req.sso.oidcIssuer, clientId: req.sso.oidcClientId,
    expiresAt: { $gt: new Date() },
  });
  if (!flow) return res.redirect(303, errorPath);
  let identity;
  try {
    identity = await resolveAuthorization(req.sso, flow, callback);
  } catch {
    return res.redirect(303, errorPath);
  }
  await flows().insertOne({
    _id: `finish:${proofDigest}`, userId: flow.userId, clientId: flow.clientId,
    ...identity, expiresAt: flow.expiresAt,
  });
  const completionPath = flow.userId ? "/sso/complete?link=1" : "/sso/complete";
  return res.redirect(303, completionPath);
});

async function consumeIdentity(req, res) {
  const proof = browserProof(req);
  if (!proof) return null;
  res.clearCookie(cookieName(req.sso), cookieOptions(req.sso));
  return flows().findOneAndDelete({
    _id: `finish:${proofHash(proof)}`, userId: req.user ? new ObjectId(req.user.id) : null,
    issuer: req.sso.oidcIssuer, clientId: req.sso.oidcClientId, expiresAt: { $gt: new Date() },
  });
}

router.post("/login/finish", async (req, res) => {
  const identity = await consumeIdentity(req, res);
  if (!identity) return failed(res);
  const user = await users().findOne({
    disabled: { $ne: true }, "ssoIdentity.issuer": identity.issuer, "ssoIdentity.subject": identity.subject,
    "ssoIdentity.clientId": identity.clientId,
  }, { projection: { username: 1, role: 1, ssoIdentity: 1 } });
  if (!user) return failed(res);
  await auditService.logActivity(user._id, "LOGIN", { ip: req.ip, method: "sso" }, user.role || "user");
  return res.json({ token: issueAccountToken(user, { sso: user.ssoIdentity.id.toString() }) });
});

router.post("/link/finish", authMiddleware, async (req, res) => {
  const identity = await consumeIdentity(req, res);
  if (!identity) return failed(res);
  const { issuer, subject, clientId } = identity;
  const ssoIdentity = { id: new ObjectId(), issuer, subject, clientId, linkedAt: new Date() };
  try {
    const result = await users().updateOne(
      { ...activeUser(req.user.id), ssoIdentity: { $exists: false } }, { $set: { ssoIdentity } },
    );
    if (result.matchedCount) return res.json(showLink(ssoIdentity, req.sso.oidcIssuer));
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  return res.status(409).json({ error: "This team identity or React Trash Mail account already has a link." });
});

router.get("/link", authMiddleware, async (req, res) => {
  const user = await users().findOne(activeUser(req.user.id), { projection: identityProjection });
  if (!user) return failed(res);
  const status = showLink(user.ssoIdentity, req.sso.oidcIssuer);
  const stale = Boolean(user.ssoIdentity) && (!status.linked || user.ssoIdentity.clientId !== req.sso.oidcClientId);
  return res.json({ linked: status.linked && !stale, linkedAt: status.linkedAt, stale });
});

router.delete("/link", authMiddleware, async (req, res) => {
  await users().updateOne(activeUser(req.user.id), { $unset: { ssoIdentity: "" } });
  return res.json({ linked: false, linkedAt: null, stale: false });
});

module.exports = router;
