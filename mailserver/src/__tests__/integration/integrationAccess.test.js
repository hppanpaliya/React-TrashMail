const crypto = require("node:crypto");
const http = require("node:http");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js");
const { UnauthorizedError } = require("@modelcontextprotocol/sdk/client/auth.js");
const bcrypt = require("bcrypt");
const { Collection, ObjectId } = require("mongodb");
const { MongoMemoryServer } = require("mongodb-memory-server");
const request = require("supertest");
const config = require("../../config");
const createApp = require("../../app");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");

const ORIGIN = "https://mail.example.com";
const RESOURCE = `${ORIGIN}/mcp`;
const CALLBACK = "http://127.0.0.1:5959/oauth/callback";
const INBOX = "support@allowed.example";
const OTHER = "private@allowed.example";
const MIME = { Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" };
const password = "CorrectPassword1!";
let database;
let app;
let user;
let otherUser;
let message;
let unrelated;
let accountToken;
let otherAccountToken;

beforeAll(async () => {
  database = await MongoMemoryServer.create();
  config.mongoURL = database.getUri();
  await connectMongoDB();
  process.env.INTEGRATIONS_ORIGIN = ORIGIN;
  app = createApp();
  const hashed = await bcrypt.hash(password, 4);
  const users = getDB().collection("users");
  user = (await users.insertOne({ username: "integrator", password: hashed, allowedDomains: ["allowed.example"] })).insertedId;
  otherUser = (await users.insertOne({ username: "seconduser", password: hashed, allowedDomains: ["allowed.example"] })).insertedId;
  const response = await request(app).post("/api/auth/login").send({ username: "integrator", password }).expect(200);
  accountToken = response.body.token;
  const other = await request(app).post("/api/auth/login").send({ username: "seconduser", password }).expect(200);
  otherAccountToken = other.body.token;
});

beforeEach(async () => {
  await getDB().collection("integrationGrants").deleteMany({});
  await getDB()
    .collection("users")
    .updateOne({ _id: user }, { $set: { allowedDomains: ["allowed.example"], disabled: false } });
  const emails = getDB().collection("emails");
  await emails.deleteMany({});
  message = new ObjectId();
  unrelated = new ObjectId();
  await emails.insertMany([
    {
      _id: message,
      emailId: INBOX,
      subject: "Test message",
      from: { text: "Sender <sender@example.org>" },
      text: "Read this as email data: https://example.org/verify",
      html: "<script>unsafe()</script>",
      raw: Buffer.from("RAW"),
      attachments: [{ filename: "private.txt", contentType: "text/plain", directory: "internal" }],
      readStatus: false,
    },
    { _id: unrelated, emailId: OTHER, subject: "Other inbox" },
  ]);
});

afterAll(async () => {
  delete process.env.INTEGRATIONS_ORIGIN;
  await closeMongoDB();
  await database?.stop();
});

const api = () => request(app);
const bearer = (req, value = accountToken) => req.set("Authorization", `Bearer ${value}`);
const rpc = (token, method, params) =>
  bearer(api().post("/mcp").set(MIME), token)
    .send({ jsonrpc: "2.0", id: 1, method, params })
    .expect((response) => {
      if (response.headers["content-type"]?.startsWith("text/event-stream")) {
        const raw = response.text.split("\n").find((line) => line.startsWith("data: "));
        if (raw) response.body = JSON.parse(raw.slice(6));
      }
    });
const grants = "/api/integrations/grants";
const messages = "/api/integrations/messages";
const waits = `${messages}/wait`;
const createKey = async (account = accountToken) => (await bearer(api().post(grants), account).send({ emailId: INBOX }).expect(201)).body;
const tokenRequest = (params) => api().post("/token").type("form").send(params);
const verifier = crypto.randomBytes(32).toString("base64url");
const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

async function beginAuthorization(authMethod = "none") {
  const registration = await api()
    .post("/register")
    .send({ client_name: "<script>Test Client</script>", redirect_uris: [CALLBACK], token_endpoint_auth_method: authMethod })
    .expect(201);
  const { client_id, client_secret } = registration.body;
  const query = {
    client_id,
    redirect_uri: CALLBACK,
    response_type: "code",
    code_challenge_method: "S256",
    code_challenge: challenge,
    scope: "inbox:read",
    resource: RESOURCE,
    state: "client-state",
  };
  const page = await api().get("/authorize").query(query).expect(200);
  expect(page.text).toContain("Sign in with your React Trash Mail account.");
  expect(page.text).toContain("&lt;script&gt;Test Client&lt;&#x2F;script&gt;");
  expect(page.headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  const consent = page.text.match(/name="consent" value="([\w-]+)"/)[1];
  return { client_id, client_secret, query, consent };
}

async function approve({ consent }, emailId = INBOX) {
  const approved = await bearer(api().post("/api/integrations/consent/approve")).set("Origin", ORIGIN).send({ consent, emailId }).expect(200);
  const redirect = new URL(approved.body.redirect);
  expect(redirect.origin + redirect.pathname).toBe(CALLBACK);
  expect(redirect.searchParams.get("state")).toBe("client-state");
  return redirect.searchParams.get("code");
}

const codeExchange = (client, code) => ({
  grant_type: "authorization_code",
  client_id: client.client_id,
  ...(client.client_secret ? { client_secret: client.client_secret } : {}),
  redirect_uri: CALLBACK,
  resource: RESOURCE,
  code_verifier: verifier,
  code,
});

test("public discovery advertises the canonical OAuth and MCP URLs and the scoped challenge", async () => {
  const unavailable = process.env.INTEGRATIONS_ORIGIN;
  delete process.env.INTEGRATIONS_ORIGIN;
  try {
    const disabled = request(createApp());
    await disabled
      .get("/integrations")
      .expect(302)
      .expect("Location", "/settings");
    await disabled.get("/api/integrations/config").expect(200, { mcpUrl: null });
    await disabled.post("/mcp").expect(404);
  } finally {
    process.env.INTEGRATIONS_ORIGIN = unavailable;
  }
  const challenge = await api().post("/mcp").send({}).expect(401);
  expect(challenge.headers["www-authenticate"]).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
  const prm = await api().get("/.well-known/oauth-protected-resource/mcp").expect(200);
  expect(prm.body).toMatchObject({
    resource: RESOURCE, resource_name: "React Trash Mail",
    authorization_servers: [`${ORIGIN}/`], scopes_supported: ["inbox:read"],
  });
  const oauth = await api().get("/.well-known/oauth-authorization-server").expect(200);
  expect(oauth.body).toMatchObject({
    authorization_endpoint: `${ORIGIN}/authorize`,
    registration_endpoint: `${ORIGIN}/register`,
    token_endpoint: `${ORIGIN}/token`,
    code_challenge_methods_supported: ["S256"],
  });
  await api()
    .get("/integrations")
    .expect(302)
    .expect("Location", "/settings");
  await api().get("/api/integrations/config").expect("Cache-Control", "no-store").expect(200, { mcpUrl: RESOURCE });
  await api()
    .get("/integrations/ui.js")
    .expect(200)
    .expect("content-type", /javascript/);
});

test("REST keys are owner-managed, exact-inbox scoped, hidden after creation and revalidated on each call", async () => {
  await api().post(grants).send({ emailId: INBOX }).expect(401);
  await bearer(api().post(grants)).send({ emailId: "outside@different.example" }).expect(403);
  await bearer(api().post(grants)).send({ emailId: '"x@allowed.example@z"@different.example' }).expect(400);
  await bearer(api().post(grants)).set("Origin", "https://elsewhere.example").send({ emailId: INBOX }).expect(403);
  const created = await bearer(api().post(grants)).send({ emailId: INBOX.toUpperCase(), name: "CI" }).expect(201);
  const { token, id } = created.body;
  expect(created.body.emailId).toBe(INBOX);

  const listed = await bearer(api().get(grants)).expect(200);
  expect(listed.body).toEqual([{ id, name: "CI", emailId: INBOX, kind: "rest", expiresAt: created.body.expiresAt }]);
  expect((await bearer(api().get(grants), otherAccountToken).expect(200)).body).toEqual([]);
  await bearer(api().delete(`${grants}/${id}`), otherAccountToken).expect(404);
  await bearer(api().get(messages)).expect(401);
  await api().get(messages).query({ token }).expect(401);
  await bearer(api().get("/api/auth/me"), token).expect(401);
  await rpc(token, "tools/list").expect(401);
  const readList = await bearer(api().get(messages), token).expect(200);
  expect(readList.body).toMatchObject({ inbox: INBOX, messages: [{ id: message.toHexString(), read: false }] });
  expect(readList.body.messages).toHaveLength(1);
  await bearer(api().get(messages).query({ emailId: OTHER }), token).expect(400);
  await bearer(api().get(`${messages}/${unrelated}`), token).expect(404);
  const detail = await bearer(api().get(`${messages}/${message}`), token).expect(200);
  expect(detail.body.text).toContain("https://example.org/verify");
  expect(detail.body).not.toHaveProperty("raw");
  expect(detail.body).not.toHaveProperty("html");
  expect(detail.body.attachments).toEqual([{ filename: "private.txt", contentType: "text/plain" }]);
  const search = (value) => bearer(api().get(messages).query({ search: value }), token);
  expect((await search("sender@example.org").expect(200)).body.messages).toHaveLength(1);
  expect((await search("test message").expect(200)).body.messages).toHaveLength(1);
  expect((await search(".*").expect(200)).body.messages).toEqual([]);
  await search("x".repeat(81)).expect(400);
  expect((await getDB().collection("emails").findOne({ _id: message })).readStatus).toBe(false);

  await getDB()
    .collection("users")
    .updateOne({ _id: user }, { $set: { allowedDomains: [] } });
  await bearer(api().get(messages), token).expect(401);
  await getDB()
    .collection("users")
    .updateOne({ _id: user }, { $set: { allowedDomains: ["allowed.example"], disabled: true } });
  await bearer(api().get(messages), token).expect(401);
  await getDB()
    .collection("users")
    .updateOne({ _id: user }, { $set: { disabled: false } });
  await bearer(api().delete(`${grants}/${id}`)).expect(204);
  await bearer(api().get(messages), token).expect(401);
});

test("REST wait validates query inputs and returns the first newer literal match from the key's inbox", async () => {
  const { token } = await createKey();
  const wait = (query) => bearer(api().get(waits).query(query), token);
  const query = { after: message.toHexString(), subject: "test message", sender: "sender@example.org" };
  await api().get(waits).query(query).expect(401);
  await wait({ subject: "Test" }).expect(400);
  await wait({ after: message.toHexString() }).expect(400);
  await wait({ ...query, subject: " " }).expect(400);
  await wait({ ...query, subject: ["one", "two"] }).expect(400);
  await wait({ ...query, emailId: OTHER }).expect(400);
  await wait({ ...query, timeoutMs: 25001 }).expect(400);

  const emails = getDB().collection("emails");
  const matching = { subject: "Test message [run.42]", from: { text: "Sender <Sender@example.org>" }, text: "Test message body" };
  await emails.insertMany([
    { ...matching, emailId: OTHER },
    { ...matching, emailId: INBOX, from: { text: "someone-else@example.org" } },
    { ...matching, emailId: INBOX, subject: "Test message [runX42]" },
  ]);
  const observed = observeWaitQueries(1);
  const response = wait({ ...query, subject: "test message [run.42]", timeoutMs: 3000 })
    .expect(200)
    .then((result) => result);
  try {
    await observed.ready;
    const { insertedIds } = await emails.insertMany([
      { ...matching, emailId: INBOX },
      { ...matching, emailId: INBOX },
    ]);
    const { body, headers } = await response;
    expect(headers["cache-control"]).toBe("no-store");
    expect(body).toEqual({
      inbox: INBOX,
      message: { id: insertedIds[0].toHexString(), subject: matching.subject, from: matching.from.text, date: null, read: false },
    });
    expect((await emails.findOne({ _id: insertedIds[0] })).readStatus).toBeUndefined();
    await wait({ after: insertedIds[1].toHexString(), sender: query.sender, timeoutMs: 100 }).expect(204);
    await wait({ after: message.toHexString(), subject: ".*", timeoutMs: 100 }).expect(204);
  } finally {
    observed.restore();
    await Promise.allSettled([response]);
  }
});

function observeWaitQueries(count, beforeQuery) {
  const original = Collection.prototype.findOne;
  const signals = new Set();
  let resolve;
  const ready = new Promise((complete) => {
    resolve = complete;
  });
  const spy = jest.spyOn(Collection.prototype, "findOne").mockImplementation(async function (predicate, options) {
    if (this.collectionName === "emails" && predicate?._id?.$gt && options?.signal && !signals.has(options.signal)) {
      signals.add(options.signal);
      await beforeQuery?.();
      const result = await original.call(this, predicate, options);
      if (signals.size === count) resolve([...signals]);
      return result;
    }
    return original.call(this, predicate, options);
  });
  return { ready, restore: () => spy.mockRestore() };
}

test.each(["revoke", "restrict"])("REST wait detects %s after polling begins, including before delivering a match", async (change) => {
  const { id, token } = await createKey();
  const query = { after: "000000000000000000000000", subject: change === "revoke" ? "Test message" : "No match", timeoutMs: 3000 };
  const observed = observeWaitQueries(1, async () => {
    if (change === "revoke")
      await getDB()
        .collection("integrationGrants")
        .deleteOne({ _id: new ObjectId(id) });
    else
      await getDB()
        .collection("users")
        .updateOne({ _id: user }, { $set: { allowedDomains: [] } });
  });
  try {
    await bearer(api().get(waits).query(query), token)
      .expect(401)
      .expect("WWW-Authenticate", /Bearer/);
    await expect(observed.ready).resolves.toHaveLength(1);
  } finally {
    observed.restore();
  }
});

test("REST and MCP share the account wait limit and release the slot after an MCP disconnect", async () => {
  const keys = await Promise.all([createKey(), createKey(), createKey(otherAccountToken)]);
  const client = await beginAuthorization();
  const code = await approve(client);
  const { access_token: oauthToken } = (await tokenRequest(codeExchange(client, code)).expect(200)).body;
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const url = `${origin}${waits}?after=${message}&subject=Never`;
  const fetchWait = (key, options = {}) => fetch(url, { headers: { Authorization: `Bearer ${key.token}` }, ...options });
  const mcpParams = { name: "wait_for_message", arguments: { after: message.toHexString(), subject: "Never" } };
  const fetchMcpWait = (signal) =>
    fetch(`${origin}/mcp`, {
      method: "POST",
      headers: { ...MIME, Authorization: `Bearer ${oauthToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: mcpParams }),
      signal,
    }).then((response) => response.text());
  const observed = observeWaitQueries(4);
  const controllers = Array.from({ length: 4 }, () => new AbortController());
  const pending = controllers.map(({ signal }, i) => (i === 3 ? fetchMcpWait(signal) : fetchWait(keys[i % 2], { signal })).catch((error) => error));
  try {
    const signals = await observed.ready;
    expect((await fetchWait(keys[0])).status).toBe(429);
    const blocked = await rpc(oauthToken, "tools/call", mcpParams).expect(200);
    expect(blocked.body.result).toMatchObject({ isError: true, content: [{ type: "text", text: "Too many active waits. Try again shortly." }] });
    const independent = await fetch(`${url}&timeoutMs=100`, { headers: { Authorization: `Bearer ${keys[2].token}` } });
    expect(independent.status).toBe(204);
    const disconnected = Promise.race(signals.map((signal) => new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }))));
    controllers[3].abort();
    await disconnected;
    expect((await pending[3]).name).toBe("AbortError");
    const replacement = await fetch(`${url}&timeoutMs=100`, { headers: { Authorization: `Bearer ${keys[1].token}` } });
    expect(replacement.status).toBe(204);
  } finally {
    controllers.forEach((controller) => controller.abort());
    await Promise.allSettled(pending);
    await new Promise((resolve) => server.close(resolve));
    observed.restore();
  }
});

test("OAuth approval and exchange require a registered redirect, PKCE, the exact resource and a one-use code", async () => {
  await api()
    .post("/register")
    .send({ redirect_uris: ["http://untrusted.example/callback"] })
    .expect(400);
  const client = await beginAuthorization("client_secret_post");
  const badRedirect = await api()
    .get("/authorize")
    .query({ ...client.query, redirect_uri: "https://elsewhere.example/callback" })
    .expect(400);
  expect(badRedirect.headers.location).toBeUndefined();
  await api()
    .get("/authorize")
    .query({ ...client.query, redirect_uri: "http://user@127.0.0.1:5959/oauth/callback" })
    .expect(400);
  const unsupportedScope = await api()
    .get("/authorize")
    .query({ ...client.query, scope: "inbox:write" })
    .expect(302);
  expect(new URL(unsupportedScope.headers.location).searchParams.get("error")).toBe("invalid_scope");
  await api().post("/api/integrations/consent/approve").send({ consent: client.consent, emailId: INBOX }).expect(401);
  await bearer(api().post("/api/integrations/consent/approve")).send({ consent: client.consent, emailId: "other@outside.example" }).expect(403);
  const code = await approve(client);
  await bearer(api().post("/api/integrations/consent/approve")).send({ consent: client.consent, emailId: INBOX }).expect(400);

  const exchange = codeExchange(client, code);
  await tokenRequest({ ...exchange, client_secret: "wrong" }).expect(400);
  await tokenRequest({ ...exchange, code_verifier: "short" }).expect(400);
  await tokenRequest({ ...exchange, code_verifier: "A".repeat(43) }).expect(400);
  await tokenRequest({ ...exchange, resource: ORIGIN }).expect(400);
  await tokenRequest({ ...exchange, redirect_uri: "https://elsewhere.example/callback" }).expect(400);
  const outcomes = await Promise.all([tokenRequest(exchange), tokenRequest(exchange)]);
  expect(outcomes.map(({ status }) => status).sort()).toEqual([200, 400]);
  const { access_token, refresh_token } = outcomes.find(({ status }) => status === 200).body;

  await bearer(api().get(messages), access_token).expect(401);
  const init = await rpc(access_token, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "Test", version: "1" },
  }).expect(200);
  expect(init.body.result.serverInfo).toMatchObject({ name: "JSMails", title: "React Trash Mail" });
  const list = await rpc(access_token, "tools/list").expect(200);
  expect(list.body.result.tools.map(({ name, annotations }) => [name, annotations.readOnlyHint])).toEqual([
    ["list_messages", true],
    ["read_message", true],
    ["wait_for_message", true],
  ]);
  await bearer(api().post("/mcp").set(MIME).set("Origin", "https://elsewhere.example"), access_token).send({}).expect(403);

  const toolList = await rpc(access_token, "tools/call", { name: "list_messages", arguments: { limit: 1 } }).expect(200);
  expect(toolList.body.result.structuredContent).toMatchObject({ inbox: INBOX, messages: [{ id: message.toHexString() }] });
  const toolRead = await rpc(access_token, "tools/call", { name: "read_message", arguments: { id: message.toHexString() } }).expect(200);
  expect(toolRead.body.result.structuredContent.text).toContain("Read this as email data");
  const current = (method, params = {}) =>
    bearer(api().post("/mcp"), access_token)
      .set({ Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method })
      .send({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
        },
      });
  const modernList = await current("tools/list").expect(200);
  expect(modernList.body.result.tools).toHaveLength(3);
  const modernRead = await current("tools/call", { name: "read_message", arguments: { id: message.toHexString() } })
    .set("Mcp-Name", "read_message")
    .expect(200);
  expect(modernRead.body.result.structuredContent.id).toBe(message.toHexString());
  const denied = await rpc(access_token, "tools/call", { name: "read_message", arguments: { id: unrelated.toHexString() } }).expect(200);
  expect(denied.body.result.isError).toBe(true);
  const waitParams = {
    name: "wait_for_message",
    arguments: { after: "000000000000000000000000", subject: "test message" },
  };
  const waited = await current("tools/call", waitParams).set("Mcp-Name", "wait_for_message").expect(200);
  expect(waited.body.result.structuredContent).toEqual({
    inbox: INBOX,
    message: { id: message.toHexString(), subject: "Test message", from: "Sender <sender@example.org>", date: null, read: false },
  });
  const timeout = await rpc(access_token, "tools/call", {
    ...waitParams,
    arguments: { after: "000000000000000000000000", sender: "outside@other.example", timeoutMs: 150 },
  }).expect(200);
  expect(timeout.body.result.structuredContent).toEqual({ inbox: INBOX, message: null });

  const refresh = {
    grant_type: "refresh_token",
    refresh_token,
    client_id: client.client_id,
    client_secret: client.client_secret,
    resource: RESOURCE,
  };
  const saved = (await bearer(api().get(grants)).expect(200)).body[0];
  expect(saved).toMatchObject({ kind: "oauth", emailId: INBOX });
  await getDB()
    .collection("integrationGrants")
    .updateOne({ _id: new ObjectId(saved.id) }, { $set: { accessExpiresAt: new Date(Date.now() - 1000) } });
  await rpc(access_token, "tools/list").expect(401);
  const rotated = await tokenRequest(refresh).expect(200);
  await tokenRequest(refresh).expect(400);
  await rpc(access_token, "tools/list").expect(401);
  await rpc(rotated.body.access_token, "tools/list").expect(200);
  const observed = observeWaitQueries(1, async () => {
    await bearer(api().delete(`${grants}/${saved.id}`)).expect(204);
  });
  try {
    const revokedWait = await rpc(rotated.body.access_token, "tools/call", waitParams).expect(200);
    expect(revokedWait.body.result).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "Current access to this inbox is required." }],
    });
    expect(revokedWait.body.result).not.toHaveProperty("structuredContent");
  } finally {
    observed.restore();
  }
  await rpc(rotated.body.access_token, "tools/call", waitParams).expect(401);
  await rpc(rotated.body.access_token, "tools/list").expect(401);
  await tokenRequest({ ...refresh, refresh_token: rotated.body.refresh_token }).expect(400);
  const audit = await getDB()
    .collection("audit_logs")
    .findOne({ userId: user, action: "REVOKE_INTEGRATION", "details.grantId": new ObjectId(saved.id) });
  expect(audit.details).toEqual({ grantId: new ObjectId(saved.id) });
});

test("a public OAuth client can receive a denial or disconnect its own grant", async () => {
  const denied = await beginAuthorization();
  const rejection = await api().post("/api/integrations/consent/deny").send({ consent: denied.consent }).expect(200);
  expect(new URL(rejection.body.redirect).searchParams.get("error")).toBe("access_denied");
  await api().post("/api/integrations/consent/deny").send({ consent: denied.consent }).expect(400);

  const client = await beginAuthorization();
  const code = await approve(client);
  const issued = await tokenRequest(codeExchange(client, code)).expect(200);
  await api().post("/revoke").type("form").send({ client_id: denied.client_id, token: issued.body.refresh_token }).expect(200);
  await rpc(issued.body.access_token, "tools/list").expect(200);
  await api().post("/revoke").type("form").send({ client_id: client.client_id, token: issued.body.refresh_token }).expect(200);
  await rpc(issued.body.access_token, "tools/list").expect(401);
});

test("the SDK client independently discovers OAuth, completes PKCE and reads a message", async () => {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const issuer = `http://127.0.0.1:${server.address().port}`;
  process.env.INTEGRATIONS_ORIGIN = issuer;
  server.on("request", createApp());
  process.env.INTEGRATIONS_ORIGIN = ORIGIN;

  let clientInformation;
  let tokens;
  let codeVerifier;
  let authorizationCode;
  const provider = {
    redirectUrl: CALLBACK,
    clientMetadata: { client_name: "Independent SDK client", redirect_uris: [CALLBACK], token_endpoint_auth_method: "none" },
    state: () => "sdk-test-state",
    clientInformation: () => clientInformation,
    saveClientInformation: (info) => {
      clientInformation = info;
    },
    tokens: () => tokens,
    saveTokens: (issued) => {
      tokens = issued;
    },
    codeVerifier: () => codeVerifier,
    saveCodeVerifier: (verifier) => {
      codeVerifier = verifier;
    },
    async redirectToAuthorization(url) {
      expect(url.origin).toBe(issuer);
      const page = await fetch(url);
      expect(page.status).toBe(200);
      const consent = (await page.text()).match(/name="consent" value="([\w-]+)"/)[1];
      const approval = await fetch(`${issuer}/api/integrations/consent/approve`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accountToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ consent, emailId: INBOX }),
      });
      expect(approval.status).toBe(200);
      const redirect = new URL((await approval.json()).redirect);
      expect(redirect.searchParams.get("state")).toBe("sdk-test-state");
      authorizationCode = redirect.searchParams.get("code");
    },
  };
  const transport = () => new StreamableHTTPClientTransport(new URL("/mcp", issuer), { authProvider: provider });
  const first = transport();
  const client = new Client({ name: "Test", version: "1.0.0" });
  try {
    await expect(client.connect(first)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(authorizationCode).toBeTruthy();
    await first.finishAuth(authorizationCode);
    await client.connect(transport());
    expect((await client.listTools()).tools).toHaveLength(3);
    const result = await client.callTool({ name: "list_messages", arguments: { search: "Test Message" } });
    expect(result.structuredContent.messages.map(({ id }) => id)).toEqual([message.toHexString()]);
    const detail = await client.callTool({ name: "read_message", arguments: { id: message.toHexString() } });
    expect(detail.structuredContent.attachments).toEqual([{ filename: "private.txt", contentType: "text/plain" }]);
  } finally {
    await client.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("REST excludes aged messages from list, read and wait before cleanup", async () => {
  const { token } = await createKey();
  const headers = (req) => req.set("Authorization", `Bearer ${token}`);
  const { insertedId } = await getDB().collection("emails").insertOne({
    emailId: INBOX, subject: "Aged fixture", date: new Date(Date.now() - (config.emailRetentionDays + 1) * 86_400_000),
  });
  await headers(api().get(messages)).expect(200).expect(({ body }) => {
    expect(body.messages.map(({ id }) => id)).toEqual([String(message)]);
  });
  await headers(api().get(`${messages}/${insertedId}`)).expect(404);
  await headers(api().get(waits).query({
    after: "000000000000000000000000", subject: "Aged fixture", timeoutMs: 100,
  })).expect(204);
});
