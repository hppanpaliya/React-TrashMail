// Run after building the React app. Uses only a virtual authenticator and disposable accounts.
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { randomBytes } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const backend = createRequire(path.join(__dirname, "../mailserver/package.json"));
const frontend = createRequire(path.join(__dirname, "../react/package.json"));
const { MongoMemoryServer } = backend("mongodb-memory-server");
const { chromium } = frontend("playwright");
const password = randomBytes(16).toString("hex");
Object.assign(process.env, {
  NODE_ENV: "test", JWT_SECRET: randomBytes(32).toString("hex"), ALLOWED_DOMAINS: "example.test", FORCE_HTTPS: "false",
});

async function run() {
  const db = backend("./src/db");
  const config = backend("./src/config");
  const mongo = await MongoMemoryServer.create();
  let http;
  let browser;
  try {
    config.mongoURL = mongo.getUri();
    await db.connectMongoDB();
    const accounts = db.getDB().collection("users");
    await accounts.insertOne({ username: "passkeytest", password: await backend("bcrypt").hash(password, 4), role: "user" });
    const server = backend("express")();
    server.get("/env.js", (_req, res) => res.type("js").send('window.env={REACT_APP_API_URL:"",REACT_APP_DOMAINS:["example.test"]};'));
    http = server.listen(0);
    await once(http, "listening");
    const origin = `http://localhost:${http.address().port}`;
    config.passkeyOrigin = origin;
    server.use(backend("./src/app")({ buildPath: path.join(__dirname, "../react/build") }));
    browser = await chromium.launch();
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: true,
    } });

    const headers = { Origin: origin };
    const api = `${origin}/api/auth`;
    assert.equal((await context.request.post(`${api}/passkeys/login/options`, { headers: { Origin: "https://other.example" } })).status(), 403);
    assert.equal((await context.request.post(`${api}/passkeys/enroll/options`, { headers })).status(), 401);
    await page.goto(`${origin}/login`);
    await page.getByLabel("Username", { exact: true }).fill("passkeytest");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign In", exact: true }).click();
    await page.getByRole("heading", { name: "Create an address" }).waitFor();
    const passwordToken = await page.evaluate(() => localStorage.getItem("token"));
    await page.goto(`${origin}/settings`);
    await page.getByLabel("Passkey name").fill("Virtual laptop");
    const options = page.waitForResponse(`${api}/passkeys/enroll/options`);
    await page.getByRole("button", { name: "Add passkey", exact: true }).click();
    assert.deepEqual((await (await options).json()).rp, { name: "React Trash Mail", id: new URL(origin).hostname });
    await page.getByText("Passkey added.", { exact: true }).waitFor();
    const keys = await (await context.request.get(`${api}/passkeys`, {
      headers: { "x-auth-token": passwordToken },
    })).json();
    assert.equal(keys.length, 1);
    assert.deepEqual(Object.keys(keys[0]).sort(), ["createdAt", "id", "name"]);

    await page.evaluate(() => localStorage.removeItem("token"));
    await page.goto(`${origin}/login`);
    const assertion = page.waitForRequest((request) => request.url() === `${api}/passkeys/login/verify`);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await page.getByRole("heading", { name: "Create an address" }).waitFor();
    const passkeyToken = await page.evaluate(() => localStorage.getItem("token"));
    const replay = (await assertion).postDataJSON();
    assert.equal((await context.request.post(`${api}/passkeys/login/verify`, { headers, data: replay })).status(), 400);
    const me = await (await context.request.get(`${api}/me`, { headers: { "x-auth-token": passkeyToken } })).json();
    assert.equal(me.username, "passkeytest");
    assert.equal(me.passkeys, undefined);

    await accounts.updateOne({ username: "passkeytest" }, { $set: { disabled: true } });
    assert.equal((await context.request.get(`${api}/me`, { headers: { "x-auth-token": passkeyToken } })).status(), 403);
    await accounts.updateOne({ username: "passkeytest" }, { $set: { disabled: false } });
    await page.evaluate((token) => localStorage.setItem("token", token), passwordToken);
    await page.goto(`${origin}/settings`);
    await page.getByRole("button", { name: "Revoke Virtual laptop" }).click();
    await page.getByText("Passkey revoked.", { exact: true }).waitFor();
    assert.equal((await context.request.get(`${api}/me`, { headers: { "x-auth-token": passkeyToken } })).status(), 401);
    assert.equal((await context.request.get(`${api}/me`, { headers: { "x-auth-token": passwordToken } })).status(), 200);
    console.log("Passkey browser smoke passed");
  } finally {
    await browser?.close();
    if (http) await new Promise((resolve) => http.close(resolve));
    await db.closeMongoDB();
    await mongo.stop();
  }
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
