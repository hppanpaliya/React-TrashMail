const { createServer } = require("node:http");
const { once } = require("node:events");
const { ObjectId } = require("mongodb");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");
const config = require("../../config");
const { getDB, connectMongoDB, closeMongoDB } = require("../../db");
const createApp = require("../../app");
const sse = require("../../services/sseService");

const inbox = "alerts@example.test";
const routes = ["/api/sse/" + inbox, "/api/sse-all", "/api/admin/sse/logs"];
let mongo, server, origin;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  config.mongoURL = mongo.getUri();
  await connectMongoDB();
  server = createServer(createApp()).listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  Object.assign(config, {
    passkeyIndexesReady: true,
    passkeyOrigin: "https://mail.example.test",
    oidcIndexesReady: true,
    oidcOrigin: "https://mail.example.test",
    oidcIssuer: "https://identity.example.test",
    oidcClientId: "test-client",
    oidcClientSecret: "test-secret",
  });
});

afterAll(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  await closeMongoDB();
  await mongo?.stop();
});

const targeted = [
  ["disabled account", {}, { $set: { disabled: true } }, [0, 1, 2]],
  ["deleted account", {}, null, [0, 1, 2]],
  ["demoted administrator", {}, { $set: { role: "user" } }, [1, 2]],
  ["removed passkey", { passkey: true }, { $set: { passkeys: [] } }, [0, 1, 2]],
  ["unlinked SSO account", { sso: true }, { $unset: { ssoIdentity: "" } }, [0, 1, 2]],
  ["removed domain access", {}, { $set: { allowedDomains: [] } }, [0]],
];

test.each(targeted)("already-open streams reevaluate a %s before sending again", async (_reason, signIn, mutation, closed) => {
  const users = getDB().collection("users");
  const credential = new ObjectId();
  const _id = new ObjectId();
  await users.insertOne({
    _id, username: "stream-" + _id, role: "admin", allowedDomains: ["example.test"],
    passkeys: [{ _id: credential }],
    ssoIdentity: { id: credential, issuer: config.oidcIssuer, clientId: config.oidcClientId },
  });
  const controller = new AbortController();
  const token = jwt.sign({
    id: String(_id),
    ...(signIn.passkey ? { passkey: String(credential) } : {}),
    ...(signIn.sso ? { sso: String(credential) } : {}),
  }, config.jwtSecret, { expiresIn: "1h" });
  try {
    const streams = await Promise.all(routes.map(async (route) => {
      const res = await fetch(origin + route, {
        headers: { "x-auth-token": token },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      });
      expect(res.status).toBe(200);
      const events = res.body.getReader();
      expect(Buffer.from((await events.read()).value).toString()).toContain("connected");
      return events;
    }));

    const publish = (subject) => Promise.all([
      sse.sendUpdate(inbox, { subject }),
      sse.sendAllEmailsUpdate({ subject }),
      sse.sendAdminUpdate("NEW_LOG", { subject }),
    ]);
    await publish("Allowed before change");
    for (const stream of streams) {
      expect(Buffer.from((await stream.read()).value).toString()).toContain("Allowed before change");
    }

    if (mutation) await users.updateOne({ _id }, mutation);
    else await users.deleteOne({ _id });
    await publish("Recheck access");
    for (const [index, stream] of streams.entries()) {
      const event = await stream.read();
      if (closed.includes(index)) expect(event).toEqual({ done: true, value: undefined });
      else expect(Buffer.from(event.value).toString()).toContain("Recheck access");
    }
  } finally {
    controller.abort();
    await users.deleteOne({ _id });
  }
});
