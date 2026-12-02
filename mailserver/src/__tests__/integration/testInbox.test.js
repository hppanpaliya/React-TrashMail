const request = require("supertest");
const jwt = require("jsonwebtoken");
const { ObjectId } = require("mongodb");
const { MongoMemoryServer } = require("mongodb-memory-server");
const createApp = require("../../app");
const config = require("../../config");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const { saveTestMessage, pruneExpiredTestMessages } = require("../../services/testInboxService");
const sse = require("../../services/sseService");
const webhook = require("../../services/webhookService");

const root = "/api/eml-preview";
const inbox = `${root}/test-inbox`;
const sample = [
  "Subject: Test import",
  "From: sender@example.test",
  "To: ordinary@example.test",
  "MIME-Version: 1.0",
  'Content-Type: multipart/mixed; boundary="import"',
  "",
  "--import",
  "Content-Type: text/html",
  "",
  "<p>Saved body</p><script>bad()</script>",
  "--import",
  "Content-Type: text/plain",
  'Content-Disposition: attachment; filename="note.txt"',
  "",
  "Attachment bytes",
  "--import--",
].join("\r\n");

let mongo;
let app;
let user;
let admin;

const auth = (req, actor = user) => req.set("Authorization", `Bearer ${jwt.sign({ id: String(actor) }, config.jwtSecret)}`);
const upload = (path, message = sample) => auth(request(app).post(path)).set("Content-Type", "message/rfc822").send(message);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  config.mongoURL = mongo.getUri();
  await connectMongoDB();
  const users = await getDB()
    .collection("users")
    .insertMany([{ username: "testinboxowner" }, { username: "testinboxadmin", role: "admin" }]);
  [user, admin] = Object.values(users.insertedIds);
  app = createApp();
});

afterAll(async () => {
  await closeMongoDB();
  await mongo?.stop();
});

test("preview stays temporary, explicit save is idempotent, and another account cannot access the import", async () => {
  const broadcasts = jest.spyOn(sse, "sendUpdate");
  const deliveries = jest.spyOn(webhook, "deliverForEmail");
  try {
    await request(app).get(inbox).expect(401);
    await upload(root).expect(200);
    await auth(request(app).get(inbox)).expect(200, []);
    const requests = await Promise.all([upload(inbox), upload(inbox)]);
    expect(requests.map(({ status }) => status).sort()).toEqual([200, 201]);
    expect(requests[0].body).toEqual(requests[1].body);
    const { id } = requests[0].body;
    const saved = `${inbox}/${id}`;
    await auth(request(app).get(inbox)).expect(200, [requests[0].body]);
    await auth(request(app).get(saved))
      .expect(200)
      .expect("Cache-Control", "no-store")
      .expect(({ body, text }) => {
        expect(body).toMatchObject({ subject: "Test import", html: "<p>Saved body</p>", attachmentCount: 1, attachmentNames: ["note.txt"] });
        expect(text).not.toMatch(/Attachment bytes|digest|<script/);
      });
    await auth(request(app).get(inbox), admin).expect(200, []);
    await auth(request(app).get(saved), admin).expect(404);
    await auth(request(app).delete(saved), admin).expect(404);
    await auth(request(app).get("/api/all-emails"), admin).expect(200, []);
    await auth(request(app).get("/api/admin/received-emails"), admin).expect(({ body }) => expect(body.emails).toEqual([]));
    expect(await getDB().collection("emails").countDocuments()).toBe(0);
    expect(broadcasts).not.toHaveBeenCalled();
    expect(deliveries).not.toHaveBeenCalled();
    await auth(request(app).delete(saved)).expect(204);
    await auth(request(app).get(saved)).expect(404);
  } finally {
    broadcasts.mockRestore();
    deliveries.mockRestore();
  }
});

test("limits concurrent saves per account and removes expired previews", async () => {
  const actor = new ObjectId();
  const results = await Promise.all(
    Array.from({ length: 11 }, (_, index) => saveTestMessage(actor, Buffer.from(String(index)), { subject: `Test ${index}` }))
  );
  expect(results.filter(({ status }) => status === "created")).toHaveLength(10);
  expect(results.filter(({ status }) => status === "full")).toHaveLength(1);

  const saved = await upload(inbox, "Subject: Expiring\r\n\r\nBody").expect(201);
  await getDB()
    .collection("testInboxes")
    .updateOne({ _id: user, "messages._id": new ObjectId(saved.body.id) }, { $set: { "messages.$.expiresAt": new Date(Date.now() - 1000) } });
  const expired = `${inbox}/${saved.body.id}`;
  await auth(request(app).get(expired)).expect(404);
  await auth(request(app).get(inbox)).expect(200, []);
  await pruneExpiredTestMessages();
  expect((await getDB().collection("testInboxes").findOne({ _id: user })).messages).toEqual([]);
  expect((await getDB().collection("testInboxes").findOne({ _id: actor })).messages).toHaveLength(10);
});
