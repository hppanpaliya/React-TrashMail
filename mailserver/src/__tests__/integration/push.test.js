const { MongoMemoryServer } = require("mongodb-memory-server");
const { ObjectId } = require("mongodb");
const request = require("supertest");
const jwt = require("jsonwebtoken");
jest.mock("web-push", () => ({ ...jest.requireActual("web-push"), sendNotification: jest.fn() }));
const webpush = require("web-push");
const config = require("../../config");
const { getDB, connectMongoDB, closeMongoDB } = require("../../db");
const { notifyInbox } = require("../../services/pushService");
const createApp = require("../../app");
let mongo, app, owner, token;
const inbox = "alerts@example.test";
const endpoint = "https://web.push.apple.com/QAtest";
const keys = { auth: Buffer.alloc(16).toString("base64url"), p256dh: webpush.generateVAPIDKeys().publicKey };
beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  config.mongoURL = mongo.getUri();
  await connectMongoDB();
  app = createApp();
  owner = new ObjectId();
  await getDB().collection("users").insertOne({ _id: owner, username: "push-user", allowedDomains: ["example.test"] });
  token = jwt.sign({ id: owner.toString() }, config.jwtSecret);
  const vapid = webpush.generateVAPIDKeys();
  Object.assign(process.env, { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: "mailto:test@example.test" });
});
afterAll(async () => { await closeMongoDB(); await mongo.stop(); });
const post = (action, data, box = inbox) => request(app).post("/api/push/" + box + "/" + action).set("Authorization", "Bearer " + token).send(data);
test("only browser push endpoints and authorized inboxes can subscribe", async () => {
  expect((await post("enable", { endpoint: "https://example.test/private", keys })).status).toBe(400);
  expect((await post("enable", { endpoint, keys }, "alerts@unavailable.test")).status).toBe(400);
  expect((await post("enable", { endpoint, keys: {} })).status).toBe(400);
});
test("repeat registration, generic delivery, disabling and expired subscriptions", async () => {
  const send = webpush.sendNotification.mockResolvedValue({});
  try {
    await post("enable", { endpoint, keys }).expect(204);
    await post("enable", { endpoint, keys }).expect(204);
    expect((await post("status", { endpoint })).body.subscribed).toBe(true);
    const id = new ObjectId();
    await notifyInbox(inbox, id);
    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(send.mock.calls[0][1])).toEqual({ inbox, messageId: id.toString() });
    await post("disable", { endpoint }).expect(204);
    expect((await post("status", { endpoint })).body.subscribed).toBe(false);
    await post("enable", { endpoint, keys }).expect(204);
    send.mockRejectedValueOnce({ statusCode: 410 });
    await notifyInbox(inbox, id);
    expect((await post("status", { endpoint })).body.subscribed).toBe(false);
    await post("enable", { endpoint, keys }).expect(204);
    await getDB().collection("users").updateOne({ _id: owner }, { $set: { disabled: true } });
    await notifyInbox(inbox, id);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await getDB().collection("push_subscriptions").countDocuments()).toBe(0);
  } finally { send.mockReset(); }
});
