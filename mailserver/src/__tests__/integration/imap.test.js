const { execFileSync } = require("node:child_process");
const { once } = require("node:events");
const tls = require("node:tls");
const { createInterface } = require("node:readline");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { Binary, ObjectId } = require("mongodb");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { ImapFlow } = require("imapflow");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const createApp = require("../../app");
const config = require("../../config");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const { startIMAPServer } = require("../../services/imapService");

const domain = "imap.example";
const inbox = `private-${"a".repeat(32)}@${domain}`;
const other = `private-${"b".repeat(32)}@${domain}`;
const owner = new ObjectId();
const reader = new ObjectId();
const base = "/api/private-mailboxes";
const endpoint = `${base}/${encodeURIComponent(inbox)}/imap`;
const raw = Buffer.concat([
  Buffer.from("From: sender@example.com\r\nSubject: Exact bytes\r\nContent-Transfer-Encoding: 8bit\r\n\r\nBody "),
  Buffer.from([0xff, 0xfe, 0x0d, 0x0a]),
]);
let mongodb, testDirectory, server, app, cert, key;
const clients = new Set();

const auth = (req, id = owner) => req.set("Authorization", `Bearer ${jwt.sign({ id: String(id) }, config.jwtSecret)}`);

function client(credential) {
  const client = new ImapFlow({
    host: "127.0.0.1",
    port: server.address().port,
    secure: true,
    tls: { ca: cert },
    auth: { user: credential.username, pass: credential.password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 2500,
    greetingTimeout: 2500,
    socketTimeout: 3000,
  });
  client.on("error", () => {});
  clients.add(client);
  return client;
}

beforeAll(async () => {
  testDirectory = await mkdtemp(path.join(tmpdir(), "jsmails-imap-"));
  execFileSync("openssl", [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
    "-keyout", "key.pem", "-out", "cert.pem",
  ], { cwd: testDirectory, stdio: "ignore" });
  [cert, key] = await Promise.all(["cert.pem", "key.pem"].map(file => readFile(path.join(testDirectory, file))));
  mongodb = await MongoMemoryServer.create();
  config.mongoURL = mongodb.getUri();
  config.allowedDomains = [domain];
  config.imapEnabled = true;
  await connectMongoDB();
  await getDB().collection("users").insertMany([
    { _id: owner, username: "mailowner", allowedDomains: [domain] },
    { _id: reader, username: "mailreader", allowedDomains: [domain], role: "admin" },
  ]);
  await getDB().collection("privateMailboxes").insertMany([
    { _id: inbox, ownerId: owner, readerIds: [reader], expiresAt: null },
    { _id: other, ownerId: reader, readerIds: [], expiresAt: null },
  ]);
  await getDB().collection("emails").insertMany([
    { emailId: inbox, subject: "Exact bytes", raw: new Binary(raw), readStatus: false },
    { emailId: inbox, subject: "Aged but not cleaned", date: new Date(Date.now() - (config.emailRetentionDays + 1) * 86_400_000), raw: new Binary(Buffer.from("aged")) },
    { emailId: inbox, subject: "Missing raw", readStatus: false },
    { emailId: inbox, subject: "Oversize", raw: new Binary(Buffer.alloc(2 * 1024 * 1024 + 1)) },
    { emailId: other, subject: "Other mailbox", raw: new Binary(Buffer.from("unavailable")) },
  ]);
  app = createApp();
  server = await startIMAPServer({ host: "127.0.0.1", port: 0, certificate: cert, key });
});

afterEach(() => {
  for (const client of clients) client.close();
  clients.clear();
});

afterAll(async () => {
  if (server) {
    server.closeSessions();
    const closed = once(server, "close");
    server.close();
    await closed;
  }
  await closeMongoDB();
  await mongodb?.stop();
  if (testDirectory) await rm(testDirectory, { recursive: true, force: true });
});

test("hides issuance and skips the listener when disabled", async () => {
  config.imapEnabled = false;
  try {
    expect(await startIMAPServer()).toBeNull();
    await auth(request(app).put(endpoint)).expect(404);
  } finally {
    config.imapEnabled = true;
  }
});

test("uses implicit TLS, one private INBOX, exact raw bytes and revocation", async () => {
  await auth(request(app).put(endpoint), reader).expect(404);
  const { body: grant } = await auth(request(app).put(endpoint)).expect(201).expect("Cache-Control", /no-store/);
  expect(grant).toEqual({ username: expect.stringMatching(/^[a-f0-9]{32}$/), password: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), expiresAt: expect.any(String) });
  const { body: listed } = await auth(request(app).get(endpoint)).expect(200);
  expect(listed).toEqual({ username: grant.username, expiresAt: grant.expiresAt });
  const stored = await getDB().collection("privateMailboxes").findOne({ _id: inbox });
  expect(stored.imapCredential.hash).not.toBe(grant.password);
  expect(stored.imapCredential.password).toBeUndefined();

  const session = client(grant);
  await session.connect();
  expect((await session.list()).map(({ path }) => path)).toEqual(["INBOX"]);
  await expect(session.mailboxOpen(other)).rejects.toThrow();
  expect(await session.mailboxOpen("INBOX")).toMatchObject({ readOnly: true, exists: 1 });
  const message = await session.fetchOne("1", { source: true, envelope: true, flags: true, size: true });
  expect(message.envelope.subject).toBe("Exact bytes");
  expect(message.source.equals(raw)).toBe(true);
  expect(message.size).toBe(raw.length);
  expect(message.flags.has("\\Seen")).toBe(false);
  const headerOnly = await session.fetchOne("1", { headers: ["Subject"] });
  expect(headerOnly.headers.toString()).toBe("Subject: Exact bytes\r\n\r\n");
  expect(await session.search({ all: true }, { uid: true })).toEqual([message.uid]);
  await expect(session.messageFlagsAdd("1", ["\\Seen"])).resolves.toBe(false);
  const socket = tls.connect({ host: "127.0.0.1", port: server.address().port, ca: cert });
  const output = createInterface({ input: socket })[Symbol.asyncIterator]();
  try {
    expect((await output.next()).value).toMatch(/^\* OK/);
    socket.write(`A1 LOGIN "${grant.username}" "${grant.password}"\r\n`);
    expect((await output.next()).value).toMatch(/^A1 OK/);
    socket.write("A2 SELECT INBOX\r\n");
    let select;
    do { select = await output.next(); } while (select.value?.startsWith("*"));
    expect(select.value).toMatch(/^A2 OK \[READ-ONLY\]/);
    socket.write("A3 STORE 1 +FLAGS (\\Seen)\r\n");
    expect((await output.next()).value).toMatch(/^A3 NO \[READ-ONLY\]/);
    socket.write("A4 APPEND INBOX {16}\r\n");
    expect((await output.next()).value).toMatch(/^A4 NO \[READ-ONLY\]/);
  } finally {
    socket.destroy();
  }
  const reloaded = await getDB().collection("emails").findOne({ emailId: inbox, subject: "Exact bytes" });
  expect(reloaded.readStatus).toBe(false);

  const { body: replacement } = await auth(request(app).put(endpoint)).expect(201);
  expect(replacement.username).not.toBe(grant.username);
  await expect(session.fetchOne("1", { source: true })).rejects.toThrow();
  await expect(client(grant).connect()).rejects.toThrow();
  const current = client(replacement);
  await current.connect();
  await current.mailboxOpen("INBOX");
  await auth(request(app).delete(endpoint)).expect(204);
  await expect(current.fetchOne("1", { source: true })).rejects.toThrow();
  await expect(client(replacement).connect()).rejects.toThrow();
});

test("preserves message UIDs across new mail and sequence renumbering", async () => {
  const emails = getDB().collection("emails");
  const { body: grant } = await auth(request(app).put(endpoint)).expect(201);
  const first = client(grant);
  await first.connect();
  const selected = await first.mailboxOpen("INBOX");
  const original = await first.fetchOne("1", { uid: true });
  await first.logout();

  const incoming = await emails.insertOne({ emailId: inbox, subject: "New source", raw: new Binary(raw) });
  try {
    const updated = client(grant);
    await updated.connect();
    expect(await updated.mailboxOpen("INBOX")).toMatchObject({ uidValidity: selected.uidValidity, exists: 2 });
    const rows = await updated.fetchAll("1:*", { uid: true });
    expect(rows[0].uid).toBe(original.uid);
    expect(rows[1].uid).toBeGreaterThan(original.uid);
    await updated.logout();

    const oldest = await emails.findOne({ emailId: inbox, subject: "Exact bytes" });
    await emails.deleteOne({ _id: oldest._id });
    try {
      const refreshed = client(grant);
      await refreshed.connect();
      expect(await refreshed.mailboxOpen("INBOX")).toMatchObject({ uidValidity: selected.uidValidity, exists: 1 });
      const remaining = await refreshed.fetchOne(String(rows[1].uid), { uid: true, source: true }, { uid: true });
      expect(remaining).toMatchObject({ seq: 1, uid: rows[1].uid, source: raw });
    } finally {
      await emails.insertOne(oldest);
    }
  } finally {
    await emails.deleteOne({ _id: incoming.insertedId });
  }
});

test("rechecks ownership capability, expiry and account access after login", async () => {
  const scenarios = [
    async () => getDB().collection("users").updateOne({ _id: owner }, { $set: { allowedDomains: [] } }),
    async () => getDB().collection("users").updateOne({ _id: owner }, { $set: { disabled: true } }),
    async () => getDB().collection("privateMailboxes").updateOne({ _id: inbox }, { $set: { expiresAt: new Date(0) } }),
    async () => getDB().collection("privateMailboxes").updateOne({ _id: inbox }, { $set: { "imapCredential.expiresAt": new Date(0) } }),
    async () => getDB().collection("privateMailboxes").updateOne({ _id: inbox }, { $set: { ownerId: reader } }),
  ];
  for (const revoke of scenarios) {
    const { body: grant } = await auth(request(app).put(endpoint)).expect(201);
    const session = client(grant);
    await session.connect();
    await session.mailboxOpen("INBOX", { readOnly: true });
    await revoke();
    await expect(session.fetchOne("1", { source: true })).rejects.toThrow();
    await expect(client(grant).connect()).rejects.toThrow();
    await getDB().collection("users").updateOne({ _id: owner }, { $set: { allowedDomains: [domain] }, $unset: { disabled: "" } });
    await getDB().collection("privateMailboxes").updateOne({ _id: inbox }, { $set: { expiresAt: null, ownerId: owner } });
  }
});
