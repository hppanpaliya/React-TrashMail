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
let testNumber = 0;

const auth = (req, id = owner) =>
  req.set("Authorization", `Bearer ${jwt.sign({ id: String(id) }, config.jwtSecret)}`).set("X-Forwarded-For", `192.0.2.${testNumber}`);
const mail = () => request(app);
const send = (address, subject, extra = [], sender = "sender@sender.example", envelopeSender = sender, remoteAddress) => {
  const raw = [`To: ${address}`, `From: ${sender}`, `Subject: ${subject}`, ...extra, "", "Delivery body.", ""].join("\r\n");
  return handleIncomingEmail(Readable.from([Buffer.from(raw)]), { remoteAddress, envelope: { mailFrom: { address: envelopeSender }, rcptTo: [{ address }] } });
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
  app.set("trust proxy", 1);
});

beforeEach(async () => {
  testNumber++;
  process.env.OUTBOUND_SMTP_URL = "smtps://relay.example";
  process.env.OUTBOUND_REPLIES_ENABLED = "true";
  process.env.OUTBOUND_SMTP_FROM = `notifications@${domain}`;
  await getDB().collection("outboundMailQuotas").deleteMany({});
  sendMail.mockClear();
  nodemailer.createTransport.mockReset().mockReturnValue({ sendMail });
});

afterAll(async () => {
  delete process.env.OUTBOUND_SMTP_URL;
  delete process.env.OUTBOUND_SMTP_FROM;
  delete process.env.OUTBOUND_REPLIES_ENABLED;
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
  expect(confirmation.subject).toBe("Confirm React Trash Mail forwarding");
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
  expect(delivery.subject).toBe("Mail from your React Trash Mail inbox");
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

const messagePath = async (emailId, subject) => {
  const message = await getDB().collection("emails").findOne({ emailId, subject });
  return `/api/email/${encodeURIComponent(emailId)}/${message._id}`;
};

async function verifyReplyRecipient(path, recipient = "sender@sender.example") {
  const forwarding = `${path}/forwarding`;
  await auth(mail().post(`${forwarding}/request`))
    .send({ address: recipient })
    .expect(204);
  const code = sendMail.mock.calls.at(-1)[0].text.match(/: ([A-Za-z0-9_-]{24})/)[1];
  await auth(mail().post(`${forwarding}/confirm`))
    .send({ code })
    .expect(204);
  sendMail.mockClear();
}

test("replies once to the verified original sender without using Reply-To or a request recipient", async () => {
  const { address, path } = await allocate();
  await auth(mail().put(`${path}/readers`))
    .send({ username: "forwardreader" })
    .expect(204);
  await send(address, "Original reply thread", ["Reply-To: ignoreme@other.example", "Message-ID: <original@sender.example>"]);
  const message = await messagePath(address, "Original reply thread");
  await auth(mail().get(message))
    .expect(200)
    .expect(({ body }) => {
      expect(body[0].replyRecipient).toBeNull();
    });
  await auth(mail().post(`${message}/reply`))
    .send({ text: "Needs recipient verification." })
    .expect(400);
  expect(sendMail).not.toHaveBeenCalled();
  await verifyReplyRecipient(path);
  await auth(mail().get(message), reader)
    .expect(200)
    .expect(({ body }) => {
      expect(body[0].replyRecipient).toBeUndefined();
      expect(body[0].smtpEnvelopeSender).toBeUndefined();
    });
  await auth(mail().get(message))
    .expect(200)
    .expect(({ body }) => {
      expect(body[0].replyRecipient).toBe("sender@sender.example");
    });
  await auth(mail().post(`${message}/reply`), reader)
    .send({ text: "Reader cannot send." })
    .expect(404);
  await auth(mail().post(`${message}/reply`))
    .send({ text: "Owner may not select a recipient.", to: destination })
    .expect(400);
  expect(sendMail).not.toHaveBeenCalled();
  const [first, second] = await Promise.all([
    auth(mail().post(`${message}/reply`)).send({ text: "Owner reply." }),
    auth(mail().post(`${message}/reply`)).send({ text: "Owner reply." }),
  ]);
  expect([first.status, second.status].sort()).toEqual([204, 409]);
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(sendMail.mock.calls[0][0]).toMatchObject({
    from: { address },
    envelope: { from: `notifications@${domain}`, to: ["sender@sender.example"] },
    to: { address: "sender@sender.example" },
    subject: "Re: Original reply thread",
    text: "Owner reply.",
    inReplyTo: "<original@sender.example>",
    headers: { "X-TrashMail-Outbound": "reply" },
  });
  await auth(mail().get(message))
    .expect(200)
    .expect(({ body }) => {
      expect(body[0]).toMatchObject({ replyRecipient: null, replyStatus: "accepted" });
    });
});

test("rejects unconfigured, automatic, mismatched, and cross-mailbox replies", async () => {
  const { address, path } = await allocate();
  await verifyReplyRecipient(path);
  const other = await allocate();
  await send(address, "Automatic", ["Auto-Submitted: auto-replied"]);
  await send(address, "Mismatched sender", [], "different@sender.example", "sender@sender.example");
  await send(address, "Ordinary", []);
  const automatic = await messagePath(address, "Automatic");
  const mismatched = await messagePath(address, "Mismatched sender");
  const message = await messagePath(address, "Ordinary");
  const wrongMailbox = message.replace(encodeURIComponent(address), encodeURIComponent(other.address));
  await auth(mail().post(`${automatic}/reply`))
    .send({ text: "No" })
    .expect(400);
  await auth(mail().post(`${mismatched}/reply`))
    .send({ text: "No" })
    .expect(400);
  await auth(mail().post(`${wrongMailbox}/reply`))
    .send({ text: "No" })
    .expect(404);
  process.env.OUTBOUND_SMTP_FROM = "bounce@unrelated.example";
  await auth(mail().post(`${message}/reply`))
    .send({ text: "No" })
    .expect(503);
  process.env.OUTBOUND_SMTP_FROM = `notifications@${domain}`;
  delete process.env.OUTBOUND_REPLIES_ENABLED;
  await auth(mail().post(`${message}/reply`))
    .send({ text: "No" })
    .expect(503);
  expect(sendMail).not.toHaveBeenCalled();
});

test("records an ambiguous relay failure and prevents resending that reply", async () => {
  const { address, path } = await allocate();
  await verifyReplyRecipient(path);
  await send(address, "Relay closed early");
  const message = await messagePath(address, "Relay closed early");
  sendMail.mockRejectedValueOnce(new Error("SMTP response contains sensitive relay details"));
  await auth(mail().post(`${message}/reply`))
    .send({ text: "First attempt." })
    .expect(502)
    .expect(({ text }) => {
      expect(text).not.toContain("sensitive");
    });
  await auth(mail().post(`${message}/reply`))
    .send({ text: "Second attempt." })
    .expect(409);
  expect(sendMail).toHaveBeenCalledTimes(1);
  await auth(mail().get(message))
    .expect(200)
    .expect(({ body }) => {
      expect(body[0]).toMatchObject({ replyRecipient: null, replyStatus: "failed" });
    });
});

test("does not send replies after verification is revoked or based on an inbound authentication header", async () => {
  const { address, path } = await allocate();
  await verifyReplyRecipient(path);
  await send(address, "Verification will be revoked", ["Authentication-Results: remote.example; dmarc=pass header.from=sender.example"]);
  const message = await messagePath(address, "Verification will be revoked");
  await auth(mail().get(message))
    .expect(200)
    .expect(({ body }) => expect(body[0].replyRecipient).toBe("sender@sender.example"));
  await auth(mail().delete(`${path}/forwarding`)).expect(204);
  await auth(mail().get(message))
    .expect(200)
    .expect(({ body }) => expect(body[0].replyRecipient).toBeNull());
  await auth(mail().post(`${message}/reply`))
    .send({ text: "No unverified recipient." })
    .expect(400);
  expect(sendMail).not.toHaveBeenCalled();
});

test("replies to a gateway-authenticated From even when the SMTP return path differs", async () => {
  const { address } = await allocate();
  const original = "Reports@sender.example";
  const assertion = ["X-JSMails-Verified-From: Reports@SENDER.EXAMPLE", "Reply-To: ignored@other.example"];
  const peer = "192.0.2.10";
  const returnPath = "bounce@delivery.example";
  const previousGateway = config.trustedInboundGatewayIp;

  try {
    config.trustedInboundGatewayIp = undefined;
    await send(address, "Before gateway configuration", assertion, original, returnPath, peer);
    config.trustedInboundGatewayIp = peer;
    const older = await messagePath(address, "Before gateway configuration");
    await auth(mail().post(`${older}/reply`)).send({ text: "No retroactive trust" }).expect(400);

    await send(address, "Authenticated gateway original", assertion, original, returnPath, peer);
    const message = await messagePath(address, "Authenticated gateway original");
    await auth(mail().get(message)).expect(200).expect(({ body }) => {
      expect(body[0].replyRecipient).toBe(original);
      expect(body[0].authenticatedOriginalSender).toBeUndefined();
    });
    config.trustedInboundGatewayIp = undefined;
    await auth(mail().post(`${message}/reply`)).send({ text: "Gateway disabled" }).expect(400);
    config.trustedInboundGatewayIp = peer;
    await auth(mail().post(`${message}/reply`)).send({ text: "Reply to authenticated author" }).expect(204);

    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0]).toMatchObject({ to: { address: original }, envelope: { to: [original] } });
  } finally {
    config.trustedInboundGatewayIp = previousGateway;
  }
});
