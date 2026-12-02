const request = require("supertest");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { Binary } = require("mongodb");
const createApp = require("../../app");
const config = require("../../config");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");

const MAILBOX = "one+test@watch.example";
const OTHER_MAILBOX = "two@watch.example";
const watchPath = `/watch/${encodeURIComponent(MAILBOX)}`;
const apiPath = `/api/inbox-access/${encodeURIComponent(MAILBOX)}`;

let server;
let app;
let owner;
let other;
let messageId;
let otherMessageId;
let expiredMessageId;

const send = () => request(app);
const sign = (userId) => jwt.sign({ id: userId.toHexString() }, config.jwtSecret, { expiresIn: "1h" });
const auth = (req, userId = owner) => req.set("Authorization", `Bearer ${sign(userId)}`);
const mint = async (kind) => {
  const result = await auth(send().post(apiPath)).send({ kind }).expect(201);
  expect(result.headers["cache-control"]).toContain("no-store");
  return result.body;
};
const pair = (code) => send().post("/watch/pair").type("form").send({ code });
const cookie = (result) => result.headers["set-cookie"][0].split(";", 1)[0];

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  config.mongoURL = server.getUri();
  config.emailRetentionDays = 30;
  await connectMongoDB();
  app = createApp();
  const db = getDB();
  const users = await db.collection("users").insertMany([
    { username: "watchowner", allowedDomains: ["watch.example"] },
    { username: "watchother", allowedDomains: ["watch.example"] },
  ]);
  owner = users.insertedIds[0];
  other = users.insertedIds[1];
  const messages = await db.collection("emails").insertMany([
    {
      emailId: MAILBOX,
      from: { text: "Sender <test@watch.example>" },
      subject: "Verification code 482913 <test>",
      text: "Read this <script> as plain text",
      html: '<img src="https://tracker.example/">',
      raw: new Binary(Buffer.from("private raw source")),
      attachments: [{ filename: "private attachment" }],
      date: new Date(),
      readStatus: false,
    },
    { emailId: OTHER_MAILBOX, subject: "Separate mailbox", date: new Date() },
    { emailId: MAILBOX, subject: "Expired email", date: new Date(Date.now() - 60 * 86_400_000) },
  ]);
  messageId = messages.insertedIds[0];
  otherMessageId = messages.insertedIds[1];
  expiredMessageId = messages.insertedIds[2];
  await db.collection("emails").insertMany(Array.from({ length: 10 }, (_, i) => ({
    emailId: MAILBOX,
    subject: `Older message ${i}`,
    date: new Date(Date.now() - (10 - i) * 86_400_000),
  })));
});

beforeEach(async () => {
  const db = getDB();
  await db.collection("inboxAccessGrants").deleteMany({});
  await db.collection("users").updateOne({ _id: owner }, { $set: { disabled: false, allowedDomains: ["watch.example"] } });
});

afterAll(async () => {
  await closeMongoDB();
  await server?.stop();
});

test("one-time pairing makes Watch readable without JavaScript or changing read state", async () => {
  const home = await send().get("/watch").expect(200);
  expect(home.text).toContain("<h1>React Trash Mail Watch</h1>");
  expect(home.text).toContain('<form method="post" action="/watch/pair">');
  expect(home.text).not.toContain("<script");
  await send().get(watchPath).expect(401);

  const { code, pairingPath } = await mint("pairing");
  const confirmation = await send().get(pairingPath).expect(200);
  expect(confirmation.headers["cache-control"]).toContain("no-store");
  expect(confirmation.headers["referrer-policy"]).toBe("no-referrer");
  expect(confirmation.headers["set-cookie"]).toBeUndefined();
  expect(confirmation.text).toContain(`<input type="hidden" name="code" value="${code}">`);
  await pair(code).set("Origin", "https://elsewhere.example").expect(403);
  await pair(code).set("Origin", "null").set("Sec-Fetch-Site", "same-site").expect(403);
  const sameOrigin = () => pair(code).set("Origin", "null").set("Sec-Fetch-Site", "same-origin");
  const results = await Promise.all([sameOrigin(), sameOrigin()]);
  expect(results.map((result) => result.status).sort()).toEqual([303, 400]);
  const success = results.find((result) => result.status === 303);
  expect(success.headers.location).toBe(watchPath);
  expect(success.headers["set-cookie"][0]).toMatch(/Path=\/watch;.*HttpOnly; SameSite=Strict/);
  const accessCookie = cookie(success);

  const list = await send().get(watchPath).set("Cookie", accessCookie).expect(200);
  expect(list.headers["referrer-policy"]).toBe("no-referrer");
  expect(list.text).toContain(`${watchPath}/${messageId}`);
  expect(list.text).toContain("Verification code 482913 &lt;test&gt;");
  expect(list.text).not.toContain("Separate mailbox");
  expect(list.text).toContain(`href="${watchPath}?page=2">Older</a>`);
  expect(list.text).not.toContain("Older message 0");
  const older = await send().get(`${watchPath}?page=2`).set("Cookie", accessCookie).expect(200);
  expect(older.text).toContain("Older message 0");
  expect(older.text).not.toContain("Expired email");
  expect(older.text).toContain(`href="${watchPath}">Newer</a>`);

  const detail = await send().get(`${watchPath}/${messageId}`).set("Cookie", accessCookie).expect(200);
  expect(detail.text).toContain('<code class="code">482913</code>');
  expect(detail.text).toContain("Read this &lt;script&gt; as plain text");
  expect(detail.text).not.toMatch(/<script|tracker\.example|private raw source|private attachment/);
  await send().get(`${watchPath}/${otherMessageId}`).set("Cookie", accessCookie).expect(404);
  await send().get(`${watchPath}/${expiredMessageId}`).set("Cookie", accessCookie).expect(404);
  await send().get(`/watch/${OTHER_MAILBOX}`).set("Cookie", accessCookie).expect(401);
  await send().get(`/api/email/${encodeURIComponent(MAILBOX)}/${messageId}`).set("Cookie", accessCookie).expect(401);
  const signedIn = await auth(send().get(`${apiPath}/messages/${messageId}`)).expect(200);
  expect(signedIn.body.text).toBe("Read this <script> as plain text");
  expect(signedIn.body.html).toBeUndefined();
  expect((await getDB().collection("emails").findOne({ _id: messageId })).readStatus).toBe(false);
});

test("feeds use their own scoped credentials and expose recent metadata only", async () => {
  const { feedPath } = await mint("rss");
  const { code } = await mint("pairing");
  await pair(feedPath.split("/").at(-1)).expect(400);
  await send().get(`/watch/feed/${code}`).expect(404);
  const response = await send().get(feedPath).expect("Content-Type", /application\/rss\+xml/).expect(200);
  expect(response.headers["cache-control"]).toContain("no-store");
  expect(response.text).toContain("<rss version=\"2.0\"");
  expect(response.text).toContain(`<title>React Trash Mail · ${MAILBOX}</title>`);
  expect(response.text).toContain("Verification code [code hidden] &lt;test&gt;");
  expect(response.text).not.toContain("482913");
  expect(response.text).toContain("Sender &lt;test@watch.example&gt;");
  expect(response.text).not.toMatch(/Separate mailbox|Expired email|plain text|tracker\.example|private raw source|private attachment/);
  expect(response.text).not.toContain(feedPath);
});

test("management requires owner authentication and grants honor revocation and expiry", async () => {
  await send().get(apiPath).expect(401);
  await auth(send().post("/api/inbox-access/random@forbidden.example")).send({ kind: "rss" }).expect(400);
  await send().get(`${apiPath}?token=${sign(owner)}`).expect(400);
  const feed = await mint("rss");
  const watch = await mint("pairing");
  const accessCookie = cookie(await pair(watch.code).expect(303));
  const listing = await auth(send().get(apiPath)).expect(200);
  expect(listing.body).toEqual(expect.arrayContaining([
    { id: watch.id, kind: "watch", expiresAt: expect.any(String) },
    { id: feed.id, kind: "rss", expiresAt: feed.expiresAt },
  ]));
  expect(listing.text).not.toContain(feed.feedPath);
  expect(listing.text).not.toContain("secretHash");
  await auth(send().delete(`${apiPath}/${watch.id}`), other).expect(404);
  await auth(send().delete(`/api/inbox-access/${OTHER_MAILBOX}/${watch.id}`)).expect(404);
  await auth(send().delete(`${apiPath}/${watch.id}`)).expect(204);
  await send().get(watchPath).set("Cookie", accessCookie).expect(401);

  const pending = await mint("pairing");
  await getDB().collection("inboxAccessGrants").updateMany({}, { $set: { expiresAt: new Date(0) } });
  await pair(pending.code).expect(400);
  await send().get(feed.feedPath).expect(404);
});

test("every use checks current mailbox access and account state", async () => {
  const { feedPath } = await mint("rss");
  const grant = await mint("pairing");
  const pending = await mint("pairing");
  const accessCookie = cookie(await pair(grant.code).expect(303));
  const users = getDB().collection("users");

  await users.updateOne({ _id: owner }, { $set: { allowedDomains: [] } });
  await send().get(watchPath).set("Cookie", accessCookie).expect(401);
  await send().get(feedPath).expect(404);
  await pair(pending.code).expect(400);

  await users.updateOne({ _id: owner }, { $set: { allowedDomains: ["watch.example"], disabled: true } });
  await send().get(watchPath).set("Cookie", accessCookie).expect(401);
  await send().get(feedPath).expect(404);
  await pair(pending.code).expect(400);
});
