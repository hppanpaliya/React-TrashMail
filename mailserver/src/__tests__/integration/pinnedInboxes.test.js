const request = require("supertest");
const jwt = require("jsonwebtoken");
const { once } = require("node:events");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const createApp = require("../../app");
const config = require("../../config");

let mongo;
let server;
let token;
let otherToken;

const route = "/api/pinned-inboxes";
const address = "office+alerts@example.test";
const pinPath = (address) => `${route}/${encodeURIComponent(address)}`;
const client = (token) => request.agent(server).set("x-auth-token", token);

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  config.mongoURL = mongo.getUri();
  await connectMongoDB();
  server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
});

beforeEach(async () => {
  const users = getDB().collection("users");
  await users.deleteMany({});
  const { insertedIds } = await users.insertMany([
    { username: "pin-owner", role: "user", allowedDomains: ["example.test"] },
    { username: "other", role: "admin", allowedDomains: ["example.test"] },
  ]);
  token = jwt.sign({ id: String(insertedIds[0]) }, config.jwtSecret);
  otherToken = jwt.sign({ id: String(insertedIds[1]) }, config.jwtSecret);
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closeMongoDB();
  await mongo.stop();
});

test("pins and names are private to the signed-in account", async () => {
  await request(server).get(route).expect(401);
  const owner = client(token);
  const other = client(otherToken);
  await owner.get(route).expect("Cache-Control", "private, no-store").expect(200, []);
  await owner.put(pinPath(address.toUpperCase())).send({ name: "  $Office & Alerts  " })
    .expect(200, [{ address, name: "$Office & Alerts" }]);

  await other.get(route).expect(200, []);
  await other.delete(pinPath(address)).expect(200, []);
  const { body } = await other.get("/api/auth/users").expect(200);
  expect(body.users.find(({ username }) => username === "pin-owner")).not.toHaveProperty("pinnedInboxes");
  await owner.get(route).expect(200, [{ address, name: "$Office & Alerts" }]);
  await owner.put(pinPath(address)).send({ name: "New name" }).expect(200, [{ address, name: "New name" }]);
  await owner.delete(pinPath(address)).expect(200, []);
});

test("checks address, name and domain access, and allows remove after revocation", async () => {
  const owner = client(token);
  await owner.put(pinPath("invalid")).send({ name: "" }).expect(400);
  await owner.put(pinPath("mail@blocked.test")).send({ name: "Blocked" }).expect(403);
  await owner.put(pinPath(address)).send({ name: { unsafe: true } }).expect(400);
  await owner.put(pinPath(address)).send({ name: "x".repeat(61) }).expect(400);
  await owner.put(pinPath(address)).send({ name: "" }).expect(200, [{ address, name: "" }]);

  await getDB().collection("users").updateOne({ username: "pin-owner" }, { $set: { allowedDomains: [] } });
  await owner.put(pinPath(address)).send({ name: "Now blocked" }).expect(403);
  await owner.delete(pinPath(address)).expect(200, []);
});

test("enforces the 20-pin cap during concurrent saves and still allows renaming", async () => {
  const owner = client(token);
  const responses = await Promise.all(Array.from({ length: 24 }, (_, i) =>
    owner.put(pinPath(`inbox${i}@example.test`)).send({ name: "" })
  ));
  expect(responses.filter((response) => response.status === 200)).toHaveLength(20);
  expect(responses.filter((response) => response.status === 409)).toHaveLength(4);
  const { body } = await owner.get(route).expect(200);
  expect(body).toHaveLength(20);
  const { body: result } = await owner.put(pinPath(body[0].address)).send({ name: "Renamed" }).expect(200);
  expect(result).toHaveLength(20);
  expect(result[0]).toEqual({ address: body[0].address, name: "Renamed" });
});
