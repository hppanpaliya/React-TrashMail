const { once } = require("node:events");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const { startSMTPServer } = require("../../services/smtpService");
const nodemailer = require("nodemailer");
const { operatorOverview } = require("../../services/operatorMetrics");
const config = require("../../config");

let mongoServer;
let smtpServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  config.mongoURL = mongoServer.getUri();
  config.smtpPort = 0;
  // Make the SMTP recipient-domain gate deterministic regardless of .env
  config.allowedDomainsConfigured = true;
  config.acceptUnknownDomains = false;
  config.allowedDomains = ["myserver.pw"];
  await connectMongoDB();
  smtpServer = await startSMTPServer();
  if (!smtpServer.server.listening) await once(smtpServer.server, "listening");
});

afterAll(async () => {
  await closeMongoDB();
  await mongoServer.stop();
  await new Promise((resolve) => smtpServer.close(resolve));
});

describe("Email Receiving and Storage", () => {
  test("should receive email and store in DB", async () => {
    const transporter = nodemailer.createTransport({
      host: "127.0.0.1",
      port: smtpServer.server.address().port,
      secure: false,
      tls: { rejectUnauthorized: false },
    });

    await transporter.sendMail({
      from: "SendTestEmail <noreply@sendtestemail.com>",
      to: "harshal@myserver.pw",
      subject: "SendTestEmail.com - Testing Email ID: test123",
      date: new Date("2001-01-01T00:00:00Z"),
      text: "If you are reading this your email address is working.",
      html: "<html>Congratulations!<br><br>If you are reading this your email address is working.</html>",
    });

    const db = getDB();
    const emails = await db.collection("emails").find({ emailId: "harshal@myserver.pw" }).toArray();

    expect(emails.length).toBe(1);
    expect(emails[0].subject).toBe("SendTestEmail.com - Testing Email ID: test123");
    expect(emails[0].text).toContain("If you are reading this your email address is working.");
    expect(emails[0].html).toContain("Congratulations!");
    expect(emails[0].from.text).toBe('"SendTestEmail" <noreply@sendtestemail.com>');
    expect(emails[0].to.text).toBe("harshal@myserver.pw");
    expect(emails[0].readStatus).toBe(false);
    expect(emails[0].createdAt).toBeDefined();
    // Raw RFC822 source should be stored alongside the parsed email
    expect(emails[0].raw).toBeDefined();
    let smtp;
    for (let i = 0; i < 100; i++) {
      ({ smtp } = await operatorOverview());
      if (smtp.processed) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(smtp).toMatchObject({ processed: 1, failed: 0, averageMs: expect.any(Number) });
    expect(smtp.averageMs).toBeLessThan(30_000);
  });

  test("should reject recipients on domains not in allowedDomains", async () => {
    const transporter = nodemailer.createTransport({
      host: "127.0.0.1",
      port: smtpServer.server.address().port,
      secure: false,
      tls: { rejectUnauthorized: false },
    });

    await expect(
      transporter.sendMail({
        from: "SendTestEmail <noreply@sendtestemail.com>",
        to: "someone@not-allowed-domain.com",
        subject: "Should be rejected",
        text: "This should never be stored.",
      })
    ).rejects.toThrow(/550|recipient/i);

    const db = getDB();
    const emails = await db.collection("emails").find({ emailId: "someone@not-allowed-domain.com" }).toArray();
    expect(emails.length).toBe(0);
  });
});

test("records a sender assertion only from the configured SMTP socket peer and a single matching header", async () => {
  const db = getDB();
  const address = `private-${"a".repeat(32)}@myserver.pw`;
  const { insertedId: ownerId } = await db.collection("users").insertOne({ username: "gateway-owner", allowedDomains: ["myserver.pw"] });
  await db.collection("privateMailboxes").insertOne({ _id: address, ownerId, readerIds: [] });

  const transporter = nodemailer.createTransport({
    host: "127.0.0.1", port: smtpServer.server.address().port, secure: false,
    tls: { rejectUnauthorized: false },
  });
  const send = async (subject, headers, gatewayIp) => {
    config.trustedInboundGatewayIp = gatewayIp;
    await transporter.sendMail({
      envelope: { from: "bounce@delivery.example", to: address },
      raw: ["From: Exact@sender.example", `To: ${address}`, `Subject: ${subject}`, ...headers, "", "Test message."].join("\r\n"),
    });
    return db.collection("emails").findOne({ emailId: address, subject });
  };

  const enabled = "127.0.0.1";
  const header = "X-JSMails-Verified-From: Exact@SENDER.EXAMPLE";
  const previousGateway = config.trustedInboundGatewayIp;
  try {
    const untrusted = await send("Different TCP peer", [header], "192.0.2.99");
    expect(untrusted.authenticatedOriginalSender).toBeUndefined();
    const missing = await send("Missing assertion", [], enabled);
    expect(missing.authenticatedOriginalSender).toBeUndefined();
    const duplicate = await send("Duplicate assertions", [header, header], enabled);
    expect(duplicate.authenticatedOriginalSender).toBeUndefined();
    const duplicateFrom = await send("Duplicate From", [header, "From: another@sender.example"], enabled);
    expect(duplicateFrom.authenticatedOriginalSender).toBeUndefined();
    const mismatch = await send("Mismatched local part", ["X-JSMails-Verified-From: exact@sender.example"], enabled);
    expect(mismatch.authenticatedOriginalSender).toBeUndefined();
    const controlled = await send("Verified TCP peer", [header], enabled);
    expect(controlled.authenticatedOriginalSender).toBe(true);
    expect(controlled.from.value[0].address).toBe("Exact@sender.example");
  } finally {
    config.trustedInboundGatewayIp = previousGateway;
    transporter.close();
  }
});
