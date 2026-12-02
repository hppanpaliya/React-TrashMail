const request = require("supertest");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const createApp = require("../../app");
const config = require("../../config");
const { ObjectId, Binary } = require("mongodb");
const path = require("path");
const fs = require("fs");
const { Readable } = require("stream");
const { handleIncomingEmail } = require("../../services/emailService");
const { attachmentsRoot } = require("../../config/paths");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");

let mongoServer;
let app;
let authToken;

const INBOX = "features@myserver.pw";

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  config.mongoURL = mongoServer.getUri();
  await connectMongoDB();
  app = createApp();

  const db = getDB();
  const hashedPassword = await bcrypt.hash("testpassword", 10);
  const testUser = {
    username: "featureuser",
    password: hashedPassword,
    role: "admin",
    allowedDomains: ["myserver.pw", "example.com", "gmail.com"],
    createdAt: new Date(),
  };
  const result = await db.collection("users").insertOne(testUser);

  authToken = jwt.sign({ id: result.insertedId.toString(), username: testUser.username, role: testUser.role }, config.jwtSecret, {
    expiresIn: "24h",
  });
});

afterAll(async () => {
  await closeMongoDB();
  await mongoServer.stop();
});

const seedInbox = async () => {
  const db = getDB();
  await db.collection("emails").deleteMany({});
  await db.collection("emails").insertMany([
    {
      emailId: INBOX,
      subject: "Your invoice is ready",
      from: { text: "Billing <billing@shop.com>" },
      text: "Please pay the invoice",
      date: new Date(),
      readStatus: false,
    },
    {
      emailId: INBOX,
      subject: "Welcome aboard",
      from: { text: "Onboarding <hello@service.io>" },
      text: "Great to have you",
      date: new Date(Date.now() - 1000),
      readStatus: true,
    },
    {
      emailId: INBOX,
      subject: "Another message",
      from: { text: "Invoice Robot <robot@shop.com>" },
      text: "Nothing to see here",
      date: new Date(Date.now() - 2000),
      readStatus: false,
    },
  ]);
};

describe("POST /api/eml-preview", () => {
  const preview = (file, type = "message/rfc822") => request(app).post("/api/eml-preview")
    .set("x-auth-token", authToken).set("Content-Type", type).send(file);

  test("requires a signed-in account and accepts only a bounded MIME upload", async () => {
    await request(app).post("/api/eml-preview").set("Content-Type", "message/rfc822").send("Subject: Test\r\n\r\nBody").expect(401);
    await preview("hello", "text/plain").expect(415);
    await preview("").expect(400);
    await preview("x".repeat(1024 * 1024 + 1)).expect(413);
  });

  test("distinguishes embedded, unresolved and remote images in preview and delivery", async () => {
    const fixture = fs.readFileSync(path.join(__dirname, "../fixtures/image-diagnostics.eml"));
    const { body: sample } = await preview(fixture).expect(200);
    const details = { remote: true, inline: 1, unresolved: 1 };
    expect(sample.imageDetails).toEqual(details);
    expect(sample.html).toContain("data:image/png;base64,");
    expect(sample.html).not.toContain("cid:missing");
    expect(JSON.stringify(sample.imageDetails)).not.toMatch(/tracking|example|missing/);

    await handleIncomingEmail(Readable.from([fixture]), { envelope: { rcptTo: [{ address: INBOX }] } });
    const row = await getDB().collection("emails").findOne({ emailId: INBOX, subject: "Three image sources" });
    try {
      const { body: [delivered] } = await request(app).get(`/api/email/${INBOX}/${row._id}`).set("x-auth-token", authToken).expect(200);
      expect(delivered.imageDetails).toEqual(details);
      expect(delivered.html).toBe(sample.html);
      expect(delivered.htmlOriginal).toContain("cid:missing@example.test");
      expect(delivered.htmlOriginal).toBe(row.htmlOriginal);
    } finally {
      await getDB().collection("emails").deleteOne({ _id: row._id });
      for (const attachment of row.attachments ?? []) {
        fs.rmSync(path.join(attachmentsRoot, attachment.directory), { recursive: true, force: true });
      }
    }
  });

  test("parses plain and HTML parts without inserting a message", async () => {
    const emails = getDB().collection("emails");
    const count = await emails.countDocuments();
    const alternative = [
      "From: Sender <sender@example.com>", "To: preview@example.com", "Subject: Preview fixture",
      "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="fixture"', "",
      "--fixture", "Content-Type: text/plain; charset=utf-8", "", "Plain test body",
      "--fixture", "Content-Type: text/html; charset=utf-8", "",
      '<table><tr><td colspan="2">HTML test body</td></tr></table><script>alert(1)</script>', "--fixture--", "",
    ].join("\r\n");
    const result = await preview(alternative).expect(200).expect("Cache-Control", "no-store");
    expect(result.body).toMatchObject({ subject: "Preview fixture", to: "preview@example.com", attachmentCount: 0 });
    expect(result.body.text.trim()).toBe("Plain test body");
    expect(result.body.html).toContain('<td colspan="2">HTML test body</td>');
    expect(result.body.html).not.toContain("<script");

    const plain = await preview("Subject: Plain\r\nContent-Type: text/plain\r\n\r\nPlain only").expect(200);
    expect(plain.body).toMatchObject({ html: "", text: "Plain only" });
    expect(await emails.countDocuments()).toBe(count);
  });
});

describe("GET /api/emails-list/:emailId search/filter/sort", () => {
  beforeEach(seedInbox);

  test("returns 200 with empty array (not 404) for an empty inbox", async () => {
    const response = await request(app).get("/api/emails-list/empty@myserver.pw").set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual([]);
    expect(response.headers["x-total-count"]).toBe("0");
  });

  test("search matches subject, from.text and text body (case-insensitive)", async () => {
    // "invoice" appears in subject of #1, from.text of #3, text of #1
    const response = await request(app).get(`/api/emails-list/${INBOX}?search=INVOICE`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body.length).toBe(2);
    expect(response.headers["x-total-count"]).toBe("2");
    const subjects = response.body.map((e) => e.subject).sort();
    expect(subjects).toEqual(["Another message", "Your invoice is ready"]);
  });

  test("search escapes regex metacharacters", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}?search=.*`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    // ".*" as a literal string matches nothing (would match everything unescaped)
    expect(response.body.length).toBe(0);
  });

  test("filter=unread returns only unread emails and headers reflect filtered totals", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}?filter=unread`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body.length).toBe(2);
    expect(response.headers["x-total-count"]).toBe("2");
    response.body.forEach((email) => expect(email.readStatus).toBe(false));
  });

  test("filter=read returns only read emails", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}?filter=read`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body.length).toBe(1);
    expect(response.body[0].subject).toBe("Welcome aboard");
  });

  test("sortBy=subject&sortOrder=asc sorts alphabetically", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}?sortBy=subject&sortOrder=asc`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body.map((e) => e.subject)).toEqual(["Another message", "Welcome aboard", "Your invoice is ready"]);
  });

  test("default sort is date desc", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body.map((e) => e.subject)).toEqual(["Your invoice is ready", "Welcome aboard", "Another message"]);
  });

  test("negative page and huge limit are clamped", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}?page=-5&limit=99999`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.headers["x-current-page"]).toBe("1");
    expect(response.body.length).toBe(3);
  });

  test("same params work on GET /api/all-emails (admin)", async () => {
    const response = await request(app)
      .get("/api/all-emails?search=invoice&filter=unread&sortBy=date&sortOrder=asc")
      .set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body.length).toBe(2);
    expect(response.headers["x-total-count"]).toBe("2");
    expect(response.body.map((e) => e.subject)).toEqual(["Another message", "Your invoice is ready"]);
  });
});

describe("GET /api/emails-list/:emailId/unread-count", () => {
  beforeEach(seedInbox);

  test("returns the unread count", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}/unread-count`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ unreadCount: 2 });
  });

  test("returns 0 for an empty inbox", async () => {
    const response = await request(app).get("/api/emails-list/empty@myserver.pw/unread-count").set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ unreadCount: 0 });
  });

  test("requires authentication", async () => {
    const response = await request(app).get(`/api/emails-list/${INBOX}/unread-count`);
    expect(response.status).toBe(401);
  });
});

describe("DELETE /api/emails/:emailId (delete whole inbox)", () => {
  test("deletes all emails for the inbox and their attachment folders", async () => {
    await seedInbox();
    const db = getDB();

    // Give one email an attachment folder on disk
    const email = await db.collection("emails").findOne({ emailId: INBOX });
    const folder = path.join(attachmentsRoot, email._id.toHexString());
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "file.txt"), "data");

    const response = await request(app).delete(`/api/emails/${INBOX}`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deletedCount: 3 });
    expect(await db.collection("emails").countDocuments({ emailId: INBOX })).toBe(0);
    expect(fs.existsSync(folder)).toBe(false);

    // Audit logged as DELETE_INBOX
    const log = await db.collection("audit_logs").findOne({ action: "DELETE_INBOX", "details.emailId": INBOX });
    expect(log).toBeTruthy();
    expect(log.details.deletedCount).toBe(3);
  });

  test("returns deletedCount 0 for an empty inbox", async () => {
    const response = await request(app).delete("/api/emails/empty@myserver.pw").set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ deletedCount: 0 });
  });
});

describe("GET /api/email/:emailId/:email_id/raw", () => {
  test("returns 404 with 'Raw source not available' when raw was never stored", async () => {
    const db = getDB();
    const insertResult = await db.collection("emails").insertOne({
      emailId: INBOX,
      subject: "Legacy email",
      from: { text: "old@sender.com" },
      date: new Date(),
    });

    const response = await request(app)
      .get(`/api/email/${INBOX}/${insertResult.insertedId.toHexString()}/raw`)
      .set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ message: "Raw source not available" });
  });

  test("downloads the raw RFC822 source as .eml when available", async () => {
    const rawSource = `From: Sender <sender@example.com>\r\nTo: ${INBOX}\r\nSubject: Raw download test\r\n\r\nHello raw body.\r\n`;
    const emailStream = Readable.from([Buffer.from(rawSource)]);
    await handleIncomingEmail(emailStream, { envelope: { rcptTo: [{ address: INBOX }] } });

    const db = getDB();
    const saved = await db.collection("emails").findOne({ subject: "Raw download test", emailId: INBOX });
    expect(saved).toBeTruthy();
    expect(saved.raw).toBeTruthy();

    const response = await request(app)
      .get(`/api/email/${INBOX}/${saved._id.toHexString()}/raw`)
      .set("Authorization", `Bearer ${authToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/message\/rfc822/);
    expect(response.headers["content-disposition"]).toBe('attachment; filename="Raw download test.eml"');
    expect(response.body.toString("utf8")).toBe(rawSource);
  });

  test("getEmail response does not include the raw source blob", async () => {
    const db = getDB();
    const saved = await db.collection("emails").findOne({ subject: "Raw download test", emailId: INBOX });

    const response = await request(app).get(`/api/email/${INBOX}/${saved._id.toHexString()}`).set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(200);
    expect(response.body[0].raw).toBeUndefined();
  });
});

describe("/api/emails/:emailId/export", () => {
  const exportPath = (emailId) => `/api/emails/${encodeURIComponent(emailId)}/export`;
  const download = (emailId, ids) =>
    (ids ? request(app).post(exportPath(emailId)).send({ ids }) : request(app).get(exportPath(emailId)))
      .set("Authorization", `Bearer ${authToken}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => callback(null, Buffer.concat(chunks)));
      });

  test("exports only the latest exact-inbox messages and round-trips mboxrd escaping and bytes", async () => {
    const emailId = "mbox.test+case@gmail.com";
    const emails = getDB().collection("emails");
    const first = "Subject: Escaping\r\n\r\nFrom first\r\n>From second\r\n>>From third\r\n\xff\r\n";
    const second = "Subject: Newest\r\n\r\nNo final newline";
    const raw = (text) => new Binary(Buffer.from(text, "latin1"));
    await emails.insertMany([
      { emailId, raw: raw("Too old") },
      ...Array.from({ length: 23 }, () => ({ emailId, readStatus: false })),
      { emailId, raw: raw(first), readStatus: false },
      { emailId, raw: raw(second), readStatus: false },
      { emailId: "mboxtest@gmail.com", raw: raw("Different address") },
    ]);
    await request(app).get(exportPath(emailId)).expect(401);
    await download("someone@other.example").expect(400);
    const response = await download(emailId).expect(200);
    expect(response.headers["content-type"]).toMatch(/^application\/mbox/);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.headers["content-disposition"]).toContain(".mbox");
    expect(response.headers["x-exported-messages"]).toBe("2");
    expect(response.headers["x-skipped-messages"]).toBe("23");
    const mbox = response.body.toString("latin1");
    expect(mbox).toContain("\n>From first\n>>From second\n>>>From third\n");
    const recovered = mbox
      .split(/^From MAILER-DAEMON [^\n]+\n/gm)
      .slice(1)
      .map((record) => record.slice(0, -1).replace(/(^|\n)>(>*From )/g, "$1$2"));
    expect(recovered).toEqual([second.replace(/\r\n/g, "\n") + "\n", first.replace(/\r\n/g, "\n")]);
    expect(await emails.countDocuments({ emailId, readStatus: true })).toBe(0);
  });

  test("exports older selected messages and refuses any ID from outside the mailbox", async () => {
    const emailId = "selected.test+mail@gmail.com";
    const emails = getDB().collection("emails");
    const rows = await emails.insertMany([
      { emailId, raw: new Binary(Buffer.from("Subject: Older selection\r\n\r\nFrom quoted\r\n")), readStatus: false },
      ...Array.from({ length: 26 }, () => ({ emailId, raw: new Binary(Buffer.from("Unselected message")) })),
      { emailId, subject: "Raw source missing" },
      { emailId: "selectedtest@gmail.com", raw: new Binary(Buffer.from("Different inbox")) },
    ]);
    const older = rows.insertedIds[0].toHexString();
    const missingRaw = rows.insertedIds[27].toHexString();
    const unrelated = rows.insertedIds[28].toHexString();

    await request(app).post(exportPath(emailId)).send({ ids: [older] }).expect(401);
    await download(emailId, [older, older.toUpperCase()]).expect(400);
    await download(emailId, Array.from({ length: 26 }, () => new ObjectId().toHexString())).expect(400);
    await download(emailId, [older, unrelated]).expect(404);
    const response = await download(emailId, [older, missingRaw]).expect(200);
    expect(response.headers["x-exported-messages"]).toBe("1");
    expect(response.headers["x-skipped-messages"]).toBe("1");
    expect(response.body.toString()).toContain("Subject: Older selection\n\n>From quoted");
    expect(response.body.toString()).not.toMatch(/Unselected message|Different inbox/);
    expect((await emails.findOne({ _id: rows.insertedIds[0] })).readStatus).toBe(false);
  });

  test("enforces the archive byte cap and handles unavailable raw source", async () => {
    const emailId = "bulk-export@myserver.pw";
    await download(emailId).expect(404);
    const emails = getDB().collection("emails");
    const payload = new Binary(Buffer.alloc(5 * 1024 * 1024, "x"));
    await emails.insertMany([{ emailId, raw: payload }, { emailId, raw: payload }]);
    const response = await download(emailId).expect(200);
    expect(response.headers["x-exported-messages"]).toBe("1");
    expect(response.headers["x-skipped-messages"]).toBe("1");
    expect(response.body.length).toBeLessThanOrEqual(10 * 1024 * 1024);

    const tooLarge = "bulk-export-oversize@myserver.pw";
    await emails.insertOne({ emailId: tooLarge, raw: new Binary(Buffer.alloc(10 * 1024 * 1024, "x")) });
    await download(tooLarge).expect(413);
  });
});

describe("attachment filename sanitization (end-to-end)", () => {
  test("a traversal filename from SMTP is stored sanitized inside the attachment folder", async () => {
    const evilName = "../../../evil.txt";
    const content = "malicious content";
    const rawSource =
      `From: attacker@example.com\r\n` +
      `To: ${INBOX}\r\n` +
      `Subject: Traversal attachment\r\n` +
      `Content-Type: multipart/mixed; boundary="b"\r\n\r\n` +
      `--b\r\n` +
      `Content-Type: text/plain\r\n\r\nbody\r\n\r\n` +
      `--b\r\n` +
      `Content-Type: text/plain; name="${evilName}"\r\n` +
      `Content-Disposition: attachment; filename="${evilName}"\r\n` +
      `Content-Transfer-Encoding: base64\r\n\r\n` +
      `${Buffer.from(content).toString("base64")}\r\n\r\n` +
      `--b--\r\n`;

    const emailStream = Readable.from([Buffer.from(rawSource)]);
    await handleIncomingEmail(emailStream, { envelope: { rcptTo: [{ address: INBOX }] } });

    const db = getDB();
    const saved = await db.collection("emails").findOne({ subject: "Traversal attachment", emailId: INBOX });
    expect(saved).toBeTruthy();
    expect(saved.attachments.length).toBe(1);

    const [attachment] = saved.attachments;
    // DB metadata carries the sanitized name
    expect(attachment.filename).toBe("evil.txt");

    // File landed inside the attachment folder, not outside the root
    const safePath = path.join(attachmentsRoot, attachment.directory, "evil.txt");
    expect(fs.existsSync(safePath)).toBe(true);
    expect(fs.existsSync(path.resolve(attachmentsRoot, "../../../evil.txt"))).toBe(false);
    expect(fs.existsSync(path.resolve(attachmentsRoot, "../evil.txt"))).toBe(false);
    expect(fs.readFileSync(safePath, "utf8")).toBe(content);

    // Cleanup
    fs.rmSync(path.join(attachmentsRoot, attachment.directory), { recursive: true, force: true });
  });
});

describe("attachment download hardening", () => {
  test("rejects paths that escape the attachments root", async () => {
    // A literal ".." segment is normalized away before routing, but an
    // encoded slash inside a single path segment ("..%2f..") decodes to
    // "../.." and reaches the controller — the containment check must catch it.
    const response = await request(app).get("/api/attachment/..%2f../package.json").set("Authorization", `Bearer ${authToken}`);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: "Access denied" });
  });
});

test("cuts off aged messages before deletion and retains undated legacy mail", async () => {
  const emailId = "retention@myserver.pw";
  const configDb = getDB();
  await configDb.collection("settings").updateOne({ _id: "global" }, { $set: { emailRetentionDays: 1 } }, { upsert: true });
  const emails = configDb.collection("emails");
  const raw = (subject) => new Binary(Buffer.from(`Subject: ${subject}\r\n\r\nTest content`));
  const { insertedIds } = await emails.insertMany([
    { emailId, subject: "Aged fixture", date: new Date(Date.now() - 2 * 86_400_000), raw: raw("Aged fixture") },
    { emailId, subject: "Current fixture", date: new Date(), raw: raw("Current fixture") },
    { emailId, subject: "Undated fixture", raw: raw("Undated fixture") },
  ]);
  const [old, current, undated] = [0, 1, 2].map((index) => insertedIds[index].toHexString());
  const paths = [old, current].map((id) => path.join(attachmentsRoot, id));
  for (const folder of paths) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "fixture.txt"), "file present");
  }
  const auth = (req) => req.set("Authorization", `Bearer ${authToken}`);
  const detail = (id) => `/api/email/${emailId}/${id}`;
  const archive = `/api/emails/${emailId}/export`;
  try {
    await auth(request(app).get(`/api/emails-list/${emailId}`)).expect(200).expect(({ body }) => {
      expect(body.map(({ _id }) => _id).sort()).toEqual([current, undated].sort());
    });
    await auth(request(app).get(`/api/emails-list/${emailId}/unread-count`)).expect(200, { unreadCount: 2 });
    await auth(request(app).get(detail(old))).expect(404);
    await auth(request(app).get(`${detail(old)}/raw`)).expect(404);
    await auth(request(app).get(`/api/attachment/${old}/fixture.txt`)).expect(404);
    await auth(request(app).post(`${detail(old)}/labels`)).send({ label: "Aged" }).expect(404);
    await auth(request(app).post("/api/message-rules/preview")).send({ emailId, label: "Aged", subject: "Aged" }).expect(({ body }) => {
      expect(body).toMatchObject({ scanned: 2, matched: 0 });
    });
    await auth(request(app).post(archive)).send({ ids: [old, current] }).expect(404);
    await auth(request(app).post(archive)).send({ ids: [current, undated] }).expect(200).expect("X-Exported-Messages", "2");
    await auth(request(app).get(`/api/attachment/${current}/fixture.txt`)).expect(200);
    await auth(request(app).get(detail(current))).expect(200);
    expect(await emails.countDocuments({ _id: new ObjectId(old) })).toBe(1);
    expect(fs.existsSync(path.join(paths[0], "fixture.txt"))).toBe(true);
  } finally {
    for (const folder of paths) fs.rmSync(folder, { recursive: true, force: true });
    await configDb.collection("settings").deleteOne({ _id: "global" });
  }
});
