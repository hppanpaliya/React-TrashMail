const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
const jwt = require("jsonwebtoken");
const { Readable } = require("node:stream");
const { ObjectId } = require("mongodb");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const createApp = require("../../app");
const config = require("../../config");
const { handleIncomingEmail } = require("../../services/emailService");

const inbox = "literal+rules@example.test";
const rules = "/api/message-rules";
const rule = { emailId: inbox, label: "Build", sender: "Build & QA", subject: "[ready].*" };
let mongo;
let api;
let owner;
let peer;
let outside;

async function account(username, allowedDomains, role = "user") {
  const { insertedId } = await getDB().collection("users").insertOne({ username, role, allowedDomains });
  return jwt.sign({ id: insertedId.toHexString() }, config.jwtSecret, { expiresIn: "1h" });
}

const as = (req, token = owner) => req.set("x-auth-token", token);
const labelList = (emailId = inbox) => `/api/emails-list/${encodeURIComponent(emailId)}`;

async function deliver(subject, address = inbox) {
  const raw = `From: "Build & QA" <build@sender.test>\r\nTo: displayed@example.test\r\nSubject: ${subject}\r\n\r\nMessage body\r\n`;
  await handleIncomingEmail(Readable.from([Buffer.from(raw)]), { envelope: { rcptTo: [{ address }] } });
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  config.mongoURL = mongo.getUri();
  await connectMongoDB();
  api = request(createApp());
  owner = await account("rule-owner", ["example.test"]);
  peer = await account("rule-peer", ["example.test"], "admin");
  outside = await account("rule-outside", ["elsewhere.test"]);
});

beforeEach(async () => {
  await getDB().collection("users").updateMany({}, { $unset: { messageRules: "", messageRuleApplication: "" }, $set: { disabled: false } });
  await getDB().collection("users").updateOne({ username: "rule-owner" }, { $set: { allowedDomains: ["example.test"] } });
  await getDB().collection("messageLabels").deleteMany({});
  await getDB().collection("emails").deleteMany({});
});

afterAll(async () => {
  await closeMongoDB();
  await mongo?.stop();
});

test("previews literal sender and subject matches without changes and keeps rules private", async () => {
  const { insertedIds } = await getDB().collection("emails").insertMany([
    { emailId: inbox, subject: "[READY].* complete", from: { text: "build & qa" }, text: "Private body" },
    { emailId: inbox, subject: "ready complete", from: { text: "build & qa" } },
    { emailId: inbox, subject: "[READY].* complete", from: { text: "another sender" } },
    { emailId: "different@example.test", subject: "[READY].* complete", from: { text: "build & qa" } },
  ]);
  await api.get(rules).expect(401);
  await as(api.post(`${rules}/preview`), outside).send(rule).expect(403);
  await as(api.post(`${rules}/preview`)).send(rule).expect(200, {
    scanned: 3, matched: 1,
    samples: [{ id: insertedIds[0].toHexString(), sender: "build & qa", subject: "[READY].* complete" }],
  }).expect("Cache-Control", "private, no-store");
  expect(await getDB().collection("messageLabels").countDocuments()).toBe(0);
  const saved = await as(api.post(rules)).send(rule).expect(201);
  const rulePath = `${rules}/${saved.body[0]._id}`;
  expect(saved.body).toEqual([{ ...rule, enabled: true, _id: expect.any(String) }]);
  await as(api.get(rules), peer).expect(200, []);
  await as(api.patch(rulePath), peer).send({ enabled: false }).expect(404);
  await as(api.delete(rulePath), peer).expect(404);
  const adminList = await as(api.get("/api/auth/users"), peer).expect(200);
  expect(adminList.body.users.every((user) => !("messageRules" in user))).toBe(true);
  expect(await getDB().collection("messageLabels").countDocuments()).toBe(0);
});

test("applies enabled rules to new mail for each accessible account and preserves existing labels", async () => {
  const saved = await as(api.post(rules)).send(rule).expect(201);
  await as(api.post(rules), peer).send({ ...rule, label: "Peer" }).expect(201);
  const rulePath = `${rules}/${saved.body[0]._id}`;
  await deliver("[READY].* matched");
  await deliver("[READY] no literal expression");
  await deliver("[READY].* different inbox", "different@example.test");
  await deliver("[READY].* matched"); // SMTP retry

  const own = await as(api.get(labelList()).query({ label: "Build" })).expect(200);
  expect(own.body.map(({ subject }) => subject)).toEqual(["[READY].* matched"]);
  await as(api.get(labelList()).query({ label: "Build" }), peer).expect(200, []);
  const peerResult = await as(api.get(labelList()).query({ label: "Peer" }), peer).expect(200);
  expect(peerResult.body.map(({ subject }) => subject)).toEqual(["[READY].* matched"]);
  await as(api.get(labelList("different@example.test")).query({ label: "Build" })).expect(200, []);

  await as(api.patch(rulePath)).send({ enabled: false }).expect(200);
  await deliver("[READY].* while disabled");
  await as(api.patch(rulePath)).send({ enabled: true }).expect(200);
  await getDB().collection("users").updateOne({ username: "rule-owner" }, { $set: { allowedDomains: [] } });
  await deliver("[READY].* without access");
  await as(api.patch(rulePath)).send({ enabled: true }).expect(403);
  await as(api.delete(rulePath)).expect(200, []);
  await getDB().collection("users").updateOne({ username: "rule-owner" }, { $set: { allowedDomains: ["example.test"] } });
  await deliver("[READY].* after delete");
  const after = await as(api.get(labelList()).query({ label: "Build" })).expect(200);
  expect(after.body.map(({ subject }) => subject)).toEqual(["[READY].* matched"]);
});

test("rejects invalid input and caps concurrent rule creation", async () => {
  await as(api.post(rules)).send({ ...rule, sender: {}, subject: "" }).expect(400);
  await as(api.post(rules)).send({ ...rule, sender: " ", subject: "" }).expect(400);
  await as(api.post(rules)).send({ ...rule, subject: "x".repeat(121) }).expect(400);
  await as(api.post(rules)).send({ ...rule, label: "<script>" }).expect(400);
  await as(api.post(rules)).send({ ...rule, emailId: "not-an-address" }).expect(400);
  const responses = await Promise.all(Array.from({ length: 22 }, () => as(api.post(rules)).send(rule)));
  expect(responses.filter(({ status }) => status === 201)).toHaveLength(20);
  expect(responses.filter(({ status }) => status === 409)).toHaveLength(2);
});

test("preview scans only the latest 100 messages and returns at most 10 sample rows", async () => {
  await getDB().collection("emails").insertMany(
    Array.from({ length: 103 }, (_, index) => ({
      _id: new ObjectId(), emailId: inbox, subject: `[ready].* ${index}`, from: { text: "build & qa" },
    }))
  );
  const { body } = await as(api.post(`${rules}/preview`)).send(rule).expect(200);
  expect(body.scanned).toBe(100);
  expect(body.matched).toBe(100);
  expect(body.samples).toHaveLength(10);
  expect(body.samples[0].subject).toBe("[ready].* 102");
});

test("undo removes only labels added by the account's bulk run", async () => {
  const { insertedIds } = await getDB().collection("emails").insertMany(
    Array.from({ length: 3 }, () => ({ emailId: inbox, subject: "[ready].* complete", from: { text: "build & qa" } }))
  );
  const labelPath = (id) => `/api/email/${encodeURIComponent(inbox)}/${id}/labels`;
  const { body: [saved] } = await as(api.post(rules)).send(rule).expect(201);
  const rulePath = `${rules}/${saved._id}`;
  await as(api.post(labelPath(insertedIds[0]))).send({ label: "Build" }).expect(200);
  await as(api.post(labelPath(insertedIds[1])), peer).send({ label: "Build" }).expect(200);
  await as(api.post(`${rulePath}/apply`), peer).expect(404);
  const attempts = await Promise.all([as(api.post(`${rulePath}/apply`)), as(api.post(`${rulePath}/apply`))]);
  expect(attempts.map(({ status }) => status).sort()).toEqual([200, 409]);
  const { body } = attempts.find(({ status }) => status === 200);
  expect(body.added).toBe(2);
  const { application } = body;
  const applicationPath = `${rules}/application`;
  await as(api.get(applicationPath)).expect(200, application);
  expect((await as(api.get(applicationPath), peer).expect(200)).body).toBeNull();
  await as(api.post(labelPath(insertedIds[2]))).send({ label: "Build" }).expect(200);
  await as(api.delete(`${applicationPath}/${application.batchId}`), peer).expect(404);
  await as(api.delete(rulePath)).expect(200, []);
  await as(api.delete(`${applicationPath}/${application.batchId}`)).expect(200, { removed: 1 });
  const own = await as(api.get(labelList()).query({ label: "Build" })).expect(200);
  expect(own.body.map(({ _id }) => _id).sort()).toEqual([insertedIds[0], insertedIds[2]].map(String).sort());
  const peerList = await as(api.get(labelList()).query({ label: "Build" }), peer).expect(200);
  expect(peerList.body.map(({ _id }) => _id)).toEqual([String(insertedIds[1])]);
});

test("keeping a bulk change preserves its labels and allows another apply", async () => {
  await getDB().collection("emails").insertOne({ emailId: inbox, subject: "[ready].* release", from: { text: "build & qa" } });
  const { body: [saved] } = await as(api.post(rules)).send(rule).expect(201);
  const applyPath = `${rules}/${saved._id}/apply`;
  const { body } = await as(api.post(applyPath)).expect(200);
  expect(body.added).toBe(1);
  await as(api.post(`${rules}/application/${body.application.batchId}/keep`)).expect(200);
  expect((await as(api.get(`${rules}/application`)).expect(200)).body).toBeNull();
  await as(api.post(applyPath)).expect(200, { added: 0, application: null });
});
