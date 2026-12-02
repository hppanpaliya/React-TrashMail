const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
const jwt = require("jsonwebtoken");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const createApp = require("../../app");
const config = require("../../config");

const inbox = "labels@example.test";
const list = `/api/emails-list/${inbox}`;
let mongo;
let api;
let owner;
let peer;
let outside;
let first;
let second;

async function account(username, allowedDomains) {
  const { insertedId } = await getDB().collection("users").insertOne({ username, role: "user", allowedDomains });
  return jwt.sign({ id: insertedId.toHexString() }, config.jwtSecret, { expiresIn: "1h" });
}

const onBehalfOf = (req, token) => req.set("x-auth-token", token);
const labelPath = (messageId) => `/api/email/${inbox}/${messageId}/labels`;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  config.mongoURL = mongo.getUri();
  await connectMongoDB();
  api = request(createApp());
  owner = await account("labels-owner", ["example.test"]);
  peer = await account("labels-peer", ["example.test"]);
  outside = await account("labels-outside", ["elsewhere.test"]);
});

beforeEach(async () => {
  await getDB().collection("messageLabels").deleteMany({});
  await getDB().collection("emails").deleteMany({});
  const { insertedIds } = await getDB().collection("emails").insertMany([
    { emailId: inbox, subject: "Ticket ABC", from: { text: "Sender A" }, date: new Date("2026-09-01"), readStatus: false },
    { emailId: inbox, subject: "Ticket XYZ", from: { text: "Sender B" }, date: new Date("2026-10-01"), readStatus: true },
  ]);
  [first, second] = [insertedIds[0].toHexString(), insertedIds[1].toHexString()];
});

afterAll(async () => {
  await closeMongoDB();
  await mongo?.stop();
});

test("keeps labels private in shared inboxes and applies filters before pagination", async () => {
  await api.post(labelPath(first)).send({ label: "Private" }).expect(401);
  await onBehalfOf(api.post(labelPath(first)), outside).send({ label: "Private" }).expect(400);
  await onBehalfOf(api.post(`/api/email/other@example.test/${first}/labels`), owner).send({ label: "Private" }).expect(404);
  await onBehalfOf(api.post(labelPath(first)), owner).send({ label: "Private" }).expect(200, ["Private"]);
  await onBehalfOf(api.post(labelPath(second)), owner).send({ label: "Private" }).expect(200, ["Private"]);
  await onBehalfOf(api.post(labelPath(first)), peer).send({ label: "Shared account" }).expect(200, ["Shared account"]);

  const ownerDetail = await onBehalfOf(api.get(`/api/email/${inbox}/${first}`), owner).expect(200);
  expect(ownerDetail.body[0].labels).toEqual(["Private"]);
  const peerDetail = await onBehalfOf(api.get(`/api/email/${inbox}/${first}`), peer).expect(200);
  expect(peerDetail.body[0].labels).toEqual(["Shared account"]);
  await onBehalfOf(api.get(list).query({ label: "Private" }), peer).expect(200, []).expect("X-Total-Count", "0");
  const ownPage = await onBehalfOf(api.get(list).query({ label: "Private", page: 2, limit: 1 }), owner)
    .expect(200).expect("X-Total-Count", "2").expect("X-Total-Pages", "2").expect("Cache-Control", "private, no-store");
  expect(ownPage.body.map((row) => row._id)).toEqual([first]);
  const result = await onBehalfOf(api.get(list).query({ label: "Private", search: "xyz", filter: "read" }), owner).expect(200);
  expect(result.body.map((row) => row._id)).toEqual([second]);
  const sorted = await onBehalfOf(api.get(list).query({ label: "Private", sortBy: "from", sortOrder: "asc" }), owner).expect(200);
  expect(sorted.body.map((row) => row._id)).toEqual([first, second]);

  await onBehalfOf(api.delete(labelPath(first)), peer).send({ label: "Private" }).expect(200, ["Shared account"]);
  await onBehalfOf(api.delete(labelPath(first)), owner).send({ label: "Private" }).expect(200, []);
  const filtered = await onBehalfOf(api.get(list).query({ label: "Private" }), owner).expect(200).expect("X-Total-Count", "1");
  expect(filtered.body.map((row) => row._id)).toEqual([second]);
  const unfiltered = await onBehalfOf(api.get(list), peer).expect(200).expect("X-Total-Count", "2");
  expect(unfiltered.body.every((row) => !("labels" in row))).toBe(true);
});

test("removes all accounts’ labels when the associated messages are removed", async () => {
  await onBehalfOf(api.post(labelPath(first)), peer).send({ label: "Shared account" }).expect(200, ["Shared account"]);
  await onBehalfOf(api.post(labelPath(second)), peer).send({ label: "Peer label" }).expect(200, ["Peer label"]);
  await onBehalfOf(api.delete(`/api/email/${inbox}/${second}`), owner).expect(200);
  const records = getDB().collection("messageLabels");
  expect(await records.find({ emailId: inbox }).toArray()).toEqual(expect.arrayContaining([
    expect.objectContaining({ labels: ["Shared account"] }),
  ]));
  expect(await records.findOne({ emailId: inbox, labels: "Peer label" })).toBeNull();
  await onBehalfOf(api.delete(`/api/emails/${inbox}`), owner).expect(200);
  expect(await records.countDocuments({ emailId: inbox })).toBe(0);
});

test("validates names and caps concurrent additions without duplicating a label", async () => {
  await onBehalfOf(api.post(labelPath(first)), owner).send({ label: "a".repeat(41) }).expect(400);
  await onBehalfOf(api.post(labelPath(first)), owner).send({ label: { value: "nested" } }).expect(400);
  await onBehalfOf(api.get(list).query({ label: "*" }), owner).expect(400);
  const added = await Promise.all(Array.from({ length: 12 }, (_, index) =>
    onBehalfOf(api.post(labelPath(first)), owner).send({ label: `Tag ${index}` })));
  expect(added.filter(({ status }) => status === 200)).toHaveLength(10);
  expect(added.filter(({ status }) => status === 409)).toHaveLength(2);
  const existing = added.find(({ status }) => status === 200).body[0];
  const duplicate = await onBehalfOf(api.post(labelPath(first)), owner).send({ label: existing }).expect(200);
  expect(duplicate.body).toHaveLength(10);
  expect(new Set(duplicate.body).size).toBe(10);
});
