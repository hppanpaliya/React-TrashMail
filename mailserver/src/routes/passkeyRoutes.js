const express = require("express");
const rateLimit = require("express-rate-limit");
const { ObjectId } = require("mongodb");
const {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} = require("@simplewebauthn/server");
const { getDB } = require("../db");
const config = require("../config");
const { authMiddleware } = require("../middleware/authMiddleware");
const { publicOrigin } = require("../services/accountIdentityOrigin");
const { issueAccountToken } = require("../services/accountSessionService");
const auditService = require("../services/auditService");

const router = express.Router();
const maximumPasskeys = 10;
const challengeLifetime = 5 * 60_000;
const credentialId = /^[A-Za-z0-9_-]{1,2048}$/;
const challengeId = /^[A-Za-z0-9_-]{43}$/;
const users = () => getDB().collection("users");
const challenges = () => getDB().collection("passkeyChallenges");
const userHandle = (id) => Buffer.from(id.id).toString("base64url");
const activeUser = (id) => ({ _id: new ObjectId(id), disabled: { $ne: true } });
const configuredOrigin = () => config.passkeyIndexesReady ? publicOrigin(config.passkeyOrigin) : null;
const failed = (res) => res.status(400).json({ error: "Could not verify this passkey. Start again or use your password." });

const limiter = rateLimit({
  windowMs: 5 * 60_000, max: 30,
  standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many passkey requests. Try again shortly." },
});

router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

router.get("/config", (_req, res) => res.json({ enabled: Boolean(configuredOrigin()) }));

router.use((req, res, next) => {
  const origin = configuredOrigin();
  if (!origin) return res.status(404).json({ error: "Passkeys are unavailable." });
  if (req.method !== "GET" && req.get("origin") !== origin.origin) {
    return res.status(403).json({ error: "This origin cannot use passkeys." });
  }
  req.passkeyOrigin = origin;
  next();
}, limiter);

const listKeys = (passkeys = []) => passkeys.map(({ _id, name, createdAt }) => ({ id: _id, name, createdAt }));

async function saveChallenge(challenge, kind, origin, userId = null) {
  await challenges().insertOne({
    _id: challenge, kind, origin, userId, expiresAt: new Date(Date.now() + challengeLifetime),
  });
}

async function consumeChallenge(req, kind, userId = null) {
  const { challenge } = req.body || {};
  if (typeof challenge !== "string" || !challengeId.test(challenge)) return null;
  return challenges().findOneAndDelete({
    _id: challenge, kind, origin: req.passkeyOrigin.origin, userId, expiresAt: { $gt: new Date() },
  });
}

router.get("/", authMiddleware, async (req, res) => {
  const user = await users().findOne(activeUser(req.user.id), { projection: { passkeys: 1 } });
  return res.json(listKeys(user?.passkeys));
});

router.post("/enroll/options", authMiddleware, async (req, res) => {
  const user = await users().findOne(activeUser(req.user.id), { projection: { username: 1, passkeys: 1 } });
  if (!user) return res.status(403).json({ error: "Account unavailable." });
  if (user.passkeys?.length >= maximumPasskeys) {
    return res.status(409).json({ error: `You can add up to ${maximumPasskeys} passkeys.` });
  }
  const { origin, hostname } = req.passkeyOrigin;
  const options = await generateRegistrationOptions({
    rpName: "React Trash Mail", rpID: hostname, userName: user.username, userID: new Uint8Array(user._id.id),
    attestationType: "none", timeout: 90_000,
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    excludeCredentials: (user.passkeys || []).map(({ credentialId: id }) => ({ id })),
  });
  await saveChallenge(options.challenge, "enroll", origin, user._id);
  return res.json(options);
});

router.post("/enroll/verify", authMiddleware, async (req, res) => {
  const userId = new ObjectId(req.user.id);
  const { name, response } = req.body || {};
  if (typeof name !== "string" || !name.trim() || name.trim().length > 60) {
    return res.status(400).json({ error: "Enter a passkey name of up to 60 characters." });
  }
  const challenge = await consumeChallenge(req, "enroll", userId);
  if (!challenge) return failed(res);
  let result;
  try {
    result = await verifyRegistrationResponse({
      response, expectedChallenge: challenge._id, expectedOrigin: req.passkeyOrigin.origin,
      expectedRPID: req.passkeyOrigin.hostname, requireUserVerification: true,
    });
  } catch {
    return failed(res);
  }
  if (!result.verified) return failed(res);

  const { id, publicKey, counter } = result.registrationInfo.credential;
  const key = { _id: new ObjectId(), name: name.trim(), credentialId: id, publicKey: Buffer.from(publicKey).toString("base64url"),
    counter, createdAt: new Date() };
  try {
    const user = await users().findOneAndUpdate({
      ...activeUser(userId),
      [`passkeys.${maximumPasskeys - 1}`]: { $exists: false }, "passkeys.credentialId": { $ne: id },
    }, { $push: { passkeys: key } }, { projection: { passkeys: 1 }, returnDocument: "after" });
    if (user) return res.status(201).json(listKeys(user.passkeys));
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  return res.status(409).json({ error: "This passkey is already registered or the account cannot add another." });
});

router.post("/login/options", async (req, res) => {
  const options = await generateAuthenticationOptions({
    rpID: req.passkeyOrigin.hostname, userVerification: "required", timeout: 90_000,
  });
  await saveChallenge(options.challenge, "login", req.passkeyOrigin.origin);
  return res.json(options);
});

router.post("/login/verify", async (req, res) => {
  const challenge = await consumeChallenge(req, "login");
  const response = req.body?.response;
  const id = response?.id;
  if (!challenge || typeof id !== "string" || !credentialId.test(id)) return failed(res);
  const user = await users().findOne({
    disabled: { $ne: true }, "passkeys.credentialId": id,
  }, { projection: { passkeys: 1 } });
  const passkey = user?.passkeys.find((key) => key.credentialId === id);
  if (!passkey || response.response?.userHandle !== userHandle(user._id)) return failed(res);

  let result;
  try {
    result = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge._id, expectedOrigin: req.passkeyOrigin.origin,
      expectedRPID: req.passkeyOrigin.hostname, requireUserVerification: true,
      credential: {
        id, publicKey: new Uint8Array(Buffer.from(passkey.publicKey, "base64url")),
        counter: passkey.counter,
      },
    });
  } catch {
    return failed(res);
  }
  if (!result.verified) return failed(res);
  const signedIn = await users().findOneAndUpdate({
    ...activeUser(user._id), passkeys: { $elemMatch: { _id: passkey._id, counter: passkey.counter } },
  }, { $set: { "passkeys.$.counter": result.authenticationInfo.newCounter } }, {
    projection: { username: 1, role: 1 }, returnDocument: "after",
  });
  if (!signedIn) return failed(res);
  await auditService.logActivity(signedIn._id, "LOGIN", { ip: req.ip, method: "passkey" }, signedIn.role || "user");
  return res.json({ token: issueAccountToken(signedIn, { passkey: passkey._id.toString() }) });
});

router.delete("/:id", authMiddleware, async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "Invalid passkey." });
  const id = new ObjectId(req.params.id);
  const user = await users().findOneAndUpdate({
    ...activeUser(req.user.id), "passkeys._id": id,
  }, { $pull: { passkeys: { _id: id } } }, { projection: { passkeys: 1 }, returnDocument: "after" });
  if (!user) return res.status(404).json({ error: "Passkey not found." });
  return res.json(listKeys(user.passkeys));
});

module.exports = router;
