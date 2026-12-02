const { readFileSync } = require("node:fs");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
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
test("a test reaches only the registered device and runs the generic worker notification", async () => {
  const other = new ObjectId();
  const otherEndpoint = "https://web.push.apple.com/another-QA-device";
  const subscriptions = getDB().collection("push_subscriptions");
  const users = getDB().collection("users");
  await users.insertOne({ _id: other, username: "another-push-user", allowedDomains: ["example.test"] });
  const otherToken = jwt.sign({ id: other.toString() }, config.jwtSecret);
  const dispatch = webpush.sendNotification.mockResolvedValue({});
  try {
    await post("test", { endpoint }).expect(404);
    await post("enable", { endpoint, keys }).expect(204);
    await post("test", { endpoint }, "other@example.test").expect(404);
    await post("test", { endpoint: otherEndpoint }).expect(404);
    await request(app).post("/api/push/" + inbox + "/test").set("Authorization", "Bearer " + otherToken).send({ endpoint }).expect(404);
    expect(dispatch).not.toHaveBeenCalled();

    const responses = await Promise.all([post("test", { endpoint, keys: {} }), post("test", { endpoint })]);
    expect(responses.map(response => response.status).sort()).toEqual([204, 429]);
    expect(dispatch).toHaveBeenCalledTimes(1);
    const [storedSubscription, payload] = dispatch.mock.calls[0];
    expect(storedSubscription).toEqual({ endpoint, keys });
    expect(JSON.parse(payload)).toEqual({ type: "device-test" });

    const events = {};
    const showNotification = jest.fn().mockResolvedValue(undefined);
    const openWindow = jest.fn().mockResolvedValue(undefined);
    const worker = path.resolve(__dirname, "../../../../react/public/sw.js");
    runInNewContext(readFileSync(worker, "utf8"), {
      self: { addEventListener: (event, callback) => { events[event] = callback; }, registration: { showNotification }, clients: { openWindow } },
    });
    const waitUntil = jest.fn();
    events.push({ data: { json: () => JSON.parse(payload) }, waitUntil });
    expect(showNotification).toHaveBeenCalledWith("React Trash Mail test notification", {
      body: "Notifications are working on this device.", icon: "/logo192.png", data: { path: "/" },
    });
    expect(waitUntil).toHaveBeenCalledTimes(1);
    events.notificationclick({ notification: { close: jest.fn(), data: showNotification.mock.calls[0][1].data }, waitUntil });
    expect(openWindow).toHaveBeenCalledWith("/");

    await post("enable", { endpoint: otherEndpoint, keys }).expect(204);
    dispatch.mockRejectedValueOnce({ statusCode: 410 });
    await post("test", { endpoint: otherEndpoint }).expect(410);
    expect((await post("status", { endpoint: otherEndpoint })).body.subscribed).toBe(false);
    expect((await post("status", { endpoint })).body.subscribed).toBe(true);
  } finally {
    dispatch.mockReset();
    await subscriptions.deleteMany({ inbox });
    await users.deleteOne({ _id: other });
  }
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
