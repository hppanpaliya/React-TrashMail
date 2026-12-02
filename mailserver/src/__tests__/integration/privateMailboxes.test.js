const fs = require("node:fs/promises");
const { once } = require("node:events");
const nodemailer = require("nodemailer");
const { createServer } = require("node:http");
const path = require("node:path");
const { Readable } = require("node:stream");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
const createApp = require("../../app");
const config = require("../../config");
const { attachmentsRoot } = require("../../config/paths");
const { getDB, connectMongoDB, closeMongoDB } = require("../../db");
const { startSMTPServer } = require("../../services/smtpService");
const sseService = require("../../services/sseService");
const { handleIncomingEmail } = require("../../services/emailService");
const { deleteEmailAndAttachments, getOldEmails } = require("../../controllers/emailController");

const domain = "owned.example";
const base = "/api/private-mailboxes";
const legacyAddress = `existing@${domain}`;
let server;
let app;
let owner;
let reader;
let admin;

const send = () => request(app);
const token = (id) => jwt.sign({ id: String(id) }, config.jwtSecret);
const auth = (req, id = owner) => req.set("Authorization", `Bearer ${token(id)}`);
const smtpDelivery = (emailId, subject, mime = false) => {
  const headers = [`To: ${emailId}`, "From: sender@sender.example", `Subject: ${subject}`];
  const body = mime
    ? [
        'Content-Type: multipart/mixed; boundary="test"',
        "",
        "--test",
        "Content-Type: text/plain",
        "",
        "Mailbox message",
        "--test",
        "Content-Type: text/plain",
        'Content-Disposition: attachment; filename="report.txt"',
        "",
        "Private attachment content",
        "--test--",
      ]
    : ["", "Mailbox message"];
  return handleIncomingEmail(Readable.from([Buffer.from([...headers, ...body, ""].join("\r\n"))]), { envelope: { rcptTo: [{ address: emailId }] } });
};

beforeAll(async () => {
  server = await MongoMemoryServer.create();
  config.mongoURL = server.getUri();
  config.allowedDomainsConfigured = true;
  config.allowedDomains = [domain];
  process.env.INTEGRATIONS_ORIGIN = "https://trashmail.example";
  await connectMongoDB();
  app = createApp();
  const users = await getDB()
    .collection("users")
    .insertMany([{ username: "mailowner" }, { username: "mailreader" }, { username: "mailadmin", role: "admin" }]);
  [owner, reader, admin] = Object.values(users.insertedIds);
  await smtpDelivery(legacyAddress, "Legacy message");
});

afterAll(async () => {
  delete process.env.INTEGRATIONS_ORIGIN;
  await closeMongoDB();
  await server?.stop();
});

test("scopes direct access, delegations and bulk admin surfaces to the mailbox role", async () => {
  const { body: mailbox } = await auth(send().post(base)).send({ domain }).expect(201);
  expect(mailbox).toMatchObject({ address: expect.stringMatching(/^private-[a-f0-9]{32}@owned\.example$/), role: "owner", expiresAt: null });
  const encoded = encodeURIComponent(mailbox.address);
  await smtpDelivery(mailbox.address, "Confidential subject", true);
  const message = await getDB().collection("emails").findOne({ emailId: mailbox.address });
  const id = message._id.toHexString();
  const inbox = `/api/emails-list/${encoded}`;
  const detail = `/api/email/${encoded}/${id}`;
  const attachment = `/api/attachment/${id}/report.txt`;
  const watch = `/api/inbox-access/${encoded}`;
  const exportPath = `/api/emails/${encoded}/export`;

  try {
    const rule = { emailId: mailbox.address, label: "Private", subject: "Confidential" };
    await auth(send().post("/api/message-rules/preview")).send(rule).expect(200);
    await auth(send().post("/api/message-rules/preview"), admin).send(rule).expect(403);
    await auth(send().get(inbox), reader).expect(404);
    await auth(send().get(detail), admin).expect(404);
    await auth(send().get(attachment), admin).expect(404);
    await auth(send().get(exportPath), admin).expect(404);
    await auth(send().post(exportPath), admin).send({ ids: [id] }).expect(404);
    await send().get(`/api/sse/${encoded}`).set("x-auth-token", token(admin)).expect(404);
    await auth(send().get("/api/all-emails"), admin)
      .expect(200)
      .expect(({ body }) => {
        expect(body.map(({ subject }) => subject)).toEqual(["Legacy message"]);
      });
    for (const route of ["received-emails", "top-emails", "emails-with-attachments", "logs"]) {
      await auth(send().get(`/api/admin/${route}`), admin)
        .expect(200)
        .expect(({ text }) => {
          expect(text).not.toContain(mailbox.address);
          expect(text).not.toContain("Confidential subject");
        });
    }
    await auth(send().get(`/api/emails-list/${legacyAddress}`), reader).expect(200);

    await auth(send().put(`${base}/${encoded}/readers`))
      .send({ username: "mailreader" })
      .expect(204);
    await auth(send().get(base), reader)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toEqual([{ address: mailbox.address, role: "reader", expiresAt: null }]);
      });
    await auth(send().get(inbox), reader).expect(200).expect("X-Mailbox-Role", "reader");
    await auth(send().get(detail), reader).expect(200);
    await auth(send().get(`${detail}/raw`), reader).expect(200);
    await auth(send().get(attachment), reader).expect(200);
    await auth(send().get(exportPath), reader).expect(200);
    await auth(send().post(exportPath), reader).send({ ids: [id] }).expect(200);
    await auth(send().get(`${watch}/messages/${id}`), reader).expect(200);
    expect((await getDB().collection("emails").findOne({ _id: message._id })).readStatus).toBe(false);

    await auth(send().delete(detail), reader).expect(404);
    await auth(send().delete(`/api/emails/${encoded}`), reader).expect(404);
    await auth(send().put(`${base}/${encoded}/readers`), reader)
      .send({ username: "mailadmin" })
      .expect(404);
    await auth(send().post(watch), reader).send({ kind: "rss" }).expect(404);
    await auth(send().post(`/api/webhooks/${encoded}/test`), reader).expect(404);
    await auth(send().post("/api/integrations/grants"), reader).send({ emailId: mailbox.address }).expect(404);
    const grant = (await auth(send().post(watch)).send({ kind: "rss" }).expect(201)).body;
    await send()
      .get(grant.feedPath)
      .expect(200)
      .expect(/Confidential subject/);
    const key = (await auth(send().post("/api/integrations/grants")).send({ emailId: mailbox.address }).expect(201)).body.token;
    expect(key).toBeTruthy();
    await send()
      .get("/api/integrations/messages")
      .set("Authorization", `Bearer ${key}`)
      .expect(200)
      .expect(/Confidential subject/);

    await auth(send().delete(`${base}/${encoded}/readers/${reader}`)).expect(204);
    await auth(send().get(inbox), reader).expect(404);
    await auth(send().get(attachment), reader).expect(404);
    await auth(send().get(`${watch}/messages`), reader).expect(404);
    await auth(send().get(base), reader).expect(200, []);
    await auth(send().delete(detail)).expect(200);
  } finally {
    await fs.rm(path.join(attachmentsRoot, id), { recursive: true, force: true });
  }
});

test("expires access and cleans stored mail even when the message date is recent", async () => {
  await auth(send().post(base)).send({ domain, expiresInDays: 0 }).expect(400);
  const { body: mailbox } = await auth(send().post(base)).send({ domain, expiresInDays: 1 }).expect(201);
  const encoded = encodeURIComponent(mailbox.address);
  await smtpDelivery(mailbox.address, "Expires soon");
  const db = getDB();
  const mail = db.collection("emails");
  const message = await mail.findOne({ emailId: mailbox.address });
  expect(message.privateExpiresAt.toISOString()).toEqual(mailbox.expiresAt);
  const rss = (
    await auth(send().post(`/api/inbox-access/${encoded}`))
      .send({ kind: "rss" })
      .expect(201)
  ).body.feedPath;
  const key = (await auth(send().post("/api/integrations/grants")).send({ emailId: mailbox.address }).expect(201)).body.token;

  const past = new Date(Date.now() - 1000);
  await db.collection("privateMailboxes").updateOne({ _id: mailbox.address }, { $set: { expiresAt: past } });
  await mail.updateOne({ _id: message._id }, { $set: { privateExpiresAt: past } });
  await auth(send().get(`/api/emails-list/${encoded}`)).expect(404);
  await auth(send().get(base)).expect(({ body }) => {
    expect(body.map(({ address }) => address)).not.toContain(mailbox.address);
  });
  await send().get(rss).expect(404);
  await send().get("/api/integrations/messages").set("Authorization", `Bearer ${key}`).expect(401);
  await smtpDelivery(mailbox.address, "Expired delivery");
  await smtpDelivery(`private-${"0".repeat(32)}@${domain}`, "Unallocated delivery");
  expect(await mail.countDocuments({ subject: { $in: ["Expired delivery", "Unallocated delivery"] } })).toBe(0);

  const candidates = await getOldEmails(30);
  expect(candidates).toContainEqual({ emailID: mailbox.address, emailId: message._id });
  for (const { emailID, emailId } of candidates) await deleteEmailAndAttachments(emailID, emailId);
  expect(await mail.findOne({ _id: message._id })).toBeNull();
  expect(await mail.countDocuments({ emailId: legacyAddress })).toBe(1);
});

test("an already connected reader stops receiving events after removal", async () => {
  const { body: mailbox } = await auth(send().post(base)).send({ domain }).expect(201);
  const encoded = encodeURIComponent(mailbox.address);
  await auth(send().put(`${base}/${encoded}/readers`))
    .send({ username: "mailreader" })
    .expect(204);

  const http = createServer(app);
  const controller = new AbortController();
  try {
    await new Promise((resolve) => http.listen(0, "127.0.0.1", resolve));
    const stream = await fetch(`http://127.0.0.1:${http.address().port}/api/sse/${encoded}`, {
      headers: { "x-auth-token": token(reader) },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
    });
    expect(stream.status).toBe(200);
    const events = stream.body.getReader();
    const decoder = new TextDecoder();
    expect(decoder.decode((await events.read()).value)).toContain("connected");
    sseService.sendUpdate(mailbox.address, { subject: "Allowed event" });
    expect(decoder.decode((await events.read()).value)).toContain("Allowed event");
    await auth(send().delete(`${base}/${encoded}/readers/${reader}`)).expect(204);
    sseService.sendUpdate(mailbox.address, { subject: "Revoked event" });
    expect(await events.read()).toMatchObject({ done: true });
  } finally {
    controller.abort();
    await new Promise((resolve) => http.close(resolve));
  }
});

test("suspends reader access and SMTP delivery when an owner is disabled or removed", async () => {
  const users = getDB().collection("users");
  const { insertedId: retiringOwner } = await users.insertOne({ username: "retiringowner" });
  const { body: mailbox } = await auth(send().post(base), retiringOwner).send({ domain }).expect(201);
  const encoded = encodeURIComponent(mailbox.address);
  const inbox = `/api/emails-list/${encoded}`;
  await auth(send().put(`${base}/${encoded}/readers`), retiringOwner)
    .send({ username: "mailreader" })
    .expect(204);
  await auth(send().get(inbox), reader).expect(200);

  config.smtpPort = 0;
  const smtp = await startSMTPServer();
  if (!smtp.server.listening) await once(smtp.server, "listening");
  const relay = nodemailer.createTransport({ host: "127.0.0.1", port: smtp.server.address().port, ignoreTLS: true });
  const sendMail = () => relay.sendMail({ from: "sender@sender.example", to: mailbox.address, text: "Local delivery" });
  try {
    await expect(sendMail()).resolves.toMatchObject({ accepted: [mailbox.address] });
    await users.updateOne({ _id: retiringOwner }, { $set: { disabled: true } });
    await auth(send().get(inbox), reader).expect(404);
    await auth(send().get(base), reader).expect(({ body }) => {
      expect(body.map(({ address }) => address)).not.toContain(mailbox.address);
    });
    await expect(sendMail()).rejects.toMatchObject({ responseCode: 550 });
    await users.deleteOne({ _id: retiringOwner });
    await auth(send().get(inbox), reader).expect(404);
    await expect(sendMail()).rejects.toMatchObject({ responseCode: 550 });
  } finally {
    relay.close();
    await new Promise((resolve) => smtp.close(resolve));
  }
});
