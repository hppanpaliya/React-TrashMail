const { once } = require("node:events");
const { createHash, generateKeyPairSync, randomUUID } = require("node:crypto");
const express = require("express");
const request = require("supertest");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const config = require("../../config");
const createApp = require("../../app");

const origin = "http://localhost:42000";
const clientId = "jsmails-fixture";
const clientSecret = "disposable-fixture-secret";
const prefix = "/api/auth/sso";
const headers = { Origin: origin };
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const keyId = "fixture-rsa";
const codes = new Map();
let mongo;
let provider;
let issuer;
let app;
let owner;
let peer;
let corruptNonce = false;

function testProvider() {
  const idp = express();
  idp.get("/.well-known/openid-configuration", (_req, res) => res.json({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    jwks_uri: `${issuer}/jwks`,
    token_endpoint_auth_methods_supported: ["client_secret_basic"],
    response_types_supported: ["code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    code_challenge_methods_supported: ["S256"],
  }));
  idp.get("/authorize", (req, res) => {
    const { client_id, redirect_uri, state, nonce, code_challenge, code_challenge_method } = req.query;
    if (client_id !== clientId || redirect_uri !== `${origin}${prefix}/callback` ||
        !state || !nonce || !code_challenge || code_challenge_method !== "S256") {
      return res.status(400).end();
    }
    const code = randomUUID();
    codes.set(code, { nonce, code_challenge, redirect_uri });
    const callback = new URL(redirect_uri);
    callback.search = new URLSearchParams({ code, state, iss: issuer });
    return res.redirect(callback.href);
  });
  idp.post("/token", express.urlencoded({ extended: false }), (req, res) => {
    const { code, code_verifier, redirect_uri, grant_type } = req.body;
    const grant = codes.get(code);
    codes.delete(code);
    const credentials = (req.get("authorization") || "").match(/^Basic (.+)$/)?.[1];
    const [id, secret] = Buffer.from(credentials || "", "base64").toString().split(":").map(decodeURIComponent);
    if (!grant || id !== clientId || secret !== clientSecret || redirect_uri !== grant.redirect_uri ||
        grant_type !== "authorization_code" || typeof code_verifier !== "string" ||
        createHash("sha256").update(code_verifier).digest("base64url") !== grant.code_challenge) {
      return res.status(400).json({ error: "invalid_grant" });
    }
    const idToken = jwt.sign({ nonce: corruptNonce ? "different-fixture-nonce" : grant.nonce }, privateKey, {
      issuer, audience: clientId, subject: "team-user-01", algorithm: "RS256", keyid: keyId, expiresIn: 120,
    });
    return res.json({ token_type: "Bearer", access_token: "fixture-only", id_token: idToken });
  });
  idp.get("/jwks", (_req, res) => res.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: keyId, alg: "RS256", use: "sig" }] }));
  return idp.listen(0);
}

const session = (user) => jwt.sign({ id: user.toString() }, config.jwtSecret, { expiresIn: "1h" });
const as = (req, token) => token ? req.set("x-auth-token", token) : req;

async function begin(browser, purpose, token) {
  const { body } = await as(browser.post(`${prefix}/${purpose}/start`).set(headers), token).expect(200);
  const providerResponse = await fetch(body.redirectUrl, { redirect: "manual" });
  expect(providerResponse.status).toBe(302);
  const callback = new URL(providerResponse.headers.get("location"));
  return callback.pathname + callback.search;
}

beforeAll(async () => {
  provider = testProvider();
  await once(provider, "listening");
  issuer = `http://localhost:${provider.address().port}`;
  mongo = await MongoMemoryServer.create();
  Object.assign(config, {
    mongoURL: mongo.getUri(), oidcOrigin: origin, oidcIssuer: issuer, oidcClientId: clientId, oidcClientSecret: clientSecret,
  });
  await connectMongoDB();
  app = createApp();
  const { insertedIds } = await getDB().collection("users").insertMany([
    { username: "first", role: "user" }, { username: "second", role: "user" },
  ]);
  [owner, peer] = [insertedIds[0], insertedIds[1]];
});

beforeEach(async () => {
  corruptNonce = false;
  codes.clear();
  await getDB().collection("users").updateMany({}, { $unset: { ssoIdentity: "", disabled: "" } });
  await getDB().collection("ssoFlows").deleteMany({});
});

afterAll(async () => {
  await closeMongoDB();
  await mongo?.stop();
  if (provider) await new Promise((resolve) => provider.close(resolve));
});

test("an OIDC identity needs an explicit signed-in link and same browser", async () => {
  const browser = request.agent(app);
  await browser.get(`${prefix}/config`).expect(200, { enabled: true });
  await browser.post(`${prefix}/link/start`).set(headers).expect(401);
  await browser.post(`${prefix}/login/start`).set("Origin", "https://elsewhere.test").expect(403);
  const callback = await begin(browser, "login");
  await request.agent(app).get(callback).expect(303).expect("Location", "/sso/complete?error=1");
  await browser.get(callback).expect(303).expect("Location", "/sso/complete");
  await browser.post(`${prefix}/login/finish`).set(headers).expect(400);
  expect(await getDB().collection("users").countDocuments()).toBe(2);
});

test("links a signed-in account, signs in, denies disabled users, and revokes only SSO sessions", async () => {
  const browser = request.agent(app);
  const pass = session(owner);
  const callback = await begin(browser, "link", pass);
  await browser.get(callback).expect(303).expect("Location", "/sso/complete?link=1");
  const link = await as(browser.post(`${prefix}/link/finish`).set(headers), pass).expect(200);
  expect(link.body).toEqual({ linked: true, linkedAt: expect.any(String) });
  await browser.get(callback).expect(303).expect("Location", "/sso/complete?error=1");

  const login = await begin(browser, "login");
  await browser.get(login).expect(303).expect("Location", "/sso/complete");
  const { body: { token } } = await browser.post(`${prefix}/login/finish`).set(headers).expect(200);
  const response = await as(browser.get("/api/auth/me"), token).expect(200);
  expect(response.body.username).toBe("first");
  expect(response.body.ssoIdentity).toBeUndefined();
  await browser.post(`${prefix}/login/finish`).set(headers).expect(400);

  await getDB().collection("users").updateOne({ _id: owner }, { $set: { disabled: true } });
  await as(browser.get("/api/auth/me"), token).expect(403);
  const disabledLogin = await begin(browser, "login");
  await browser.get(disabledLogin).expect(303).expect("Location", "/sso/complete");
  await browser.post(`${prefix}/login/finish`).set(headers).expect(400);
  await getDB().collection("users").updateOne({ _id: owner }, { $unset: { disabled: "" } });

  await as(browser.delete(`${prefix}/link`).set(headers), pass).expect(200, { linked: false, linkedAt: null, stale: false });
  await as(browser.get("/api/auth/me"), token).expect(401);
  await as(browser.get("/api/auth/me"), pass).expect(200);
});

test("denies a wrong nonce and a provider identity already linked to another account", async () => {
  const browser = request.agent(app);
  corruptNonce = true;
  const invalid = await begin(browser, "link", session(owner));
  await browser.get(invalid).expect(303).expect("Location", "/sso/complete?error=1");
  await as(browser.post(`${prefix}/link/finish`).set(headers), session(owner)).expect(400);
  corruptNonce = false;
  const ownerCallback = await begin(browser, "link", session(owner));
  await browser.get(ownerCallback).expect(303).expect("Location", "/sso/complete?link=1");
  await as(browser.post(`${prefix}/link/finish`).set(headers), session(owner)).expect(200);
  const peerCallback = await begin(browser, "link", session(peer));
  await browser.get(peerCallback).expect(303).expect("Location", "/sso/complete?link=1");
  await as(browser.post(`${prefix}/link/finish`).set(headers), session(peer)).expect(409);
});
