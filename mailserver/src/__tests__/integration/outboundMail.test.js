const { Readable } = require("node:stream");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
const nodemailer = require("nodemailer");
const createApp = require("../../app");
const config = require("../../config");
const { getDB, connectMongoDB, closeMongoDB } = require("../../db");
const { handleIncomingEmail } = require("../../services/emailService");

jest.mock("nodemailer", () => ({ createTransport: jest.fn() }));

const domain = "inbox.example";
const destination = "receiver@external.example";
const sendMail = jest.fn(async ({ envelope }) => ({ accepted: envelope.to }));
const privateRoot = "/api/private-mailboxes";
let app;
let mongo;
let owner;
let reader;

const auth = (req, id = owner) => req.set("Authorization", `Bearer ${jwt.sign({ id: String(id) }, config.jwtSecret)}`);
const mail = () => request(app);
const send = (address, subject, extra = [], sender = "sender@sender.example") => {
  const raw = [`To: ${address}`, `From: ${sender}`, `Subject: ${subject}`, ...extra, "", "Delivery body.", ""].join("\r\n");
  return handleIncomingEmail(Readable.from([Buffer.from(raw)]), { envelope: { mailFrom: { address: sender }, rcptTo: [{ address }] } });
};
const allocate = async () => {
  const { body } = await auth(mail().post(privateRoot)).send({ domain }).expect(201);
  return { address: body.address, path: `${privateRoot}/${encodeURIComponent(body.address)}` };
};
const waitForStatus = async (address) => {
  for (let i = 0; i < 100; i++) {
    const mailbox = await getDB().collection("privateMailboxes").findOne({ _id: address });
    if (mailbox.forwarding?.lastStatus === "accepted") return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Expected a recorded relay outcome");
};

beforeAll(async () => {
  config.allowedDomainsConfigured = true;
  config.allowedDomains = [domain];
  mongo = await MongoMemoryServer.create();
  config.mongoURL = mongo.getUri();
  await connectMongoDB();
  const users = await getDB()
    .collection("users")
    .insertMany([{ username: "forwardowner" }, { username: "forwardreader" }]);
  [owner, reader] = Object.values(users.insertedIds);
  app = createApp();
});

beforeEach(async () => {
  process.env.OUTBOUND_SMTP_URL = "smtps://relay.example";
  process.env.OUTBOUND_SMTP_FROM = `notifications@${domain}`;
  await getDB().collection("outboundMailQuotas").deleteMany({});
  sendMail.mockClear();
  nodemailer.createTransport.mockReset().mockReturnValue({ sendMail });
});

afterAll(async () => {
  delete process.env.OUTBOUND_SMTP_URL;
  delete process.env.OUTBOUND_SMTP_FROM;
  await closeMongoDB();
  await mongo?.stop();
});

test("verifies one destination, forwards a delivery once, and revokes forwarding", async () => {
  const { address, path } = await allocate();
  const forwarding = `${path}/forwarding`;
  await auth(mail().put(`${path}/readers`))
    .send({ username: "forwardreader" })
    .expect(204);
  await auth(mail().post(`${forwarding}/request`), reader)
    .send({ address: destination })
    .expect(404);
  await auth(mail().delete(forwarding), reader).expect(404);
  await auth(mail().post(`${forwarding}/request`))
    .send({ address: `local@${domain}` })
    .expect(400);
  expect(sendMail).not.toHaveBeenCalled();

  await auth(mail().post(`${forwarding}/request`))
    .send({ address: destination })
    .expect(204);
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(nodemailer.createTransport).toHaveBeenCalledWith(
    expect.objectContaining({
      host: "relay.example",
      secure: true,
      disableFileAccess: true,
      disableUrlAccess: true,
    })
  );
  const confirmation = sendMail.mock.calls[0][0];
  expect(confirmation.envelope.to).toEqual([destination]);
  const code = confirmation.text.match(/: ([A-Za-z0-9_-]{24})/)[1];
  await auth(mail().get(forwarding))
    .expect(200)
    .expect(({ body, text }) => {
      expect(body).toMatchObject({ configured: true, forwarding: null, pending: { address: destination } });
      expect(text).not.toContain(code);
      expect(text).not.toContain("hash");
    });
  await send(address, "Before verification");
  expect(sendMail).toHaveBeenCalledTimes(1);

  await auth(mail().post(`${forwarding}/confirm`))
    .send({ code: "no" })
    .expect(400);
  await auth(mail().post(`${forwarding}/confirm`))
    .send({ code })
    .expect(204);
  await auth(mail().post(`${forwarding}/confirm`))
    .send({ code })
    .expect(400);
  await send(address, "Private forward");
  await waitForStatus(address);
  expect(sendMail).toHaveBeenCalledTimes(2);
  const delivery = sendMail.mock.calls[1][0];
  expect(delivery.envelope).toEqual({ from: `notifications@${domain}`, to: [destination] });
  expect(delivery.headers).toMatchObject({ "Auto-Submitted": "auto-generated", "X-TrashMail-Outbound": "forward" });
  expect(delivery.attachments[0].content.toString()).toContain("Subject: Private forward");

  await send(address, "Private forward");
  await send(address, "Auto generated", ["Auto-Submitted: auto-generated"]);
  await send(address, "Forward loop marker", ["X-TrashMail-Outbound: forward"]);
  await send(address, "Forward destination loop", [], destination);
  await auth(mail().delete(forwarding)).expect(204);
  await send(address, "After revoke");
  expect(sendMail).toHaveBeenCalledTimes(2);
});

test("fails closed without a relay and limits confirmation attempts per destination", async () => {
  const { path } = await allocate();
  const route = `${path}/forwarding/request`;
  delete process.env.OUTBOUND_SMTP_URL;
  await auth(mail().post(route)).send({ address: destination }).expect(503);
  expect(sendMail).not.toHaveBeenCalled();
  process.env.OUTBOUND_SMTP_URL = "smtp://relay.example";
  await auth(mail().post(route)).send({ address: destination }).expect(204);
  await auth(mail().post(route)).send({ address: destination }).expect(204);
  await auth(mail().post(route)).send({ address: destination }).expect(429);
  expect(sendMail).toHaveBeenCalledTimes(2);
  expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({ secure: false, requireTLS: true }));
});
