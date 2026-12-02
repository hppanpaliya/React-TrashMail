const request = require("supertest");
const { Resolver } = require("node:dns/promises");
const { MongoMemoryServer } = require("mongodb-memory-server");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const { connectMongoDB, closeMongoDB, getDB } = require("../../db");
const createApp = require("../../app");
const config = require("../../config");
const { recordSmtpProcessing, recordCleanup } = require("../../services/operatorMetrics");
const settingsService = require("../../services/settingsService");

let mongoServer;
let app;
let admin;
let adminToken;

const mintToken = (user) =>
  jwt.sign({ id: user._id.toString(), username: user.username, role: user.role }, config.jwtSecret, { expiresIn: "24h" });

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  config.mongoURL = mongoServer.getUri();
  await connectMongoDB();
  app = createApp();

  const hashed = await bcrypt.hash("Password1", 10);
  const { insertedId } = await getDB().collection("users").insertOne({
    username: "settingsadmin",
    password: hashed,
    role: "admin",
    allowedDomains: null,
    createdAt: new Date(),
  });
  admin = { _id: insertedId, username: "settingsadmin", role: "admin" };
  adminToken = mintToken(admin);
});

afterAll(async () => {
  await closeMongoDB();
  await mongoServer.stop();
});

describe("Admin settings (email retention)", () => {
  beforeEach(async () => {
    await getDB().collection("settings").deleteMany({});
  });

  test("GET returns the env default when nothing is stored", async () => {
    const res = await request(app).get("/api/admin/settings").set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ emailRetentionDays: config.emailRetentionDays, source: "env-default" });
  });

  test("PUT stores an override and GET reflects it", async () => {
    const put = await request(app).put("/api/admin/settings").set("Authorization", `Bearer ${adminToken}`).send({ emailRetentionDays: 90 });
    expect(put.status).toBe(200);

    const res = await request(app).get("/api/admin/settings").set("Authorization", `Bearer ${adminToken}`);
    expect(res.body).toEqual({ emailRetentionDays: 90, source: "db" });

    const clientConfig = await request(app).get("/api/config").set("Authorization", `Bearer ${adminToken}`);
    expect(clientConfig.body.retentionDays).toBe(90);

    // The cron path resolves the same effective value
    expect(await settingsService.getEffectiveRetentionDays()).toBe(90);

    const log = await getDB().collection("audit_logs").findOne({ action: "UPDATE_SETTINGS" });
    expect(log.details.emailRetentionDays).toBe(90);
  });

  test.each([0, -5, 3651, 1.5, "abc", null])("PUT rejects invalid retention %p", async (bad) => {
    const res = await request(app).put("/api/admin/settings").set("Authorization", `Bearer ${adminToken}`).send({ emailRetentionDays: bad });
    expect(res.status).toBe(400);
  });

  test("getEffectiveRetentionDays falls back to env default", async () => {
    expect(await settingsService.getEffectiveRetentionDays()).toBe(config.emailRetentionDays);
  });
});

describe("GET /api/admin/stats", () => {
  test("returns the expected shape with seeded counts", async () => {
    const db = getDB();
    await db.collection("emails").deleteMany({});
    await db.collection("invites").deleteMany({});
    await db.collection("emails").insertMany([
      { emailId: "a@test.com", subject: "old", date: new Date(Date.now() - 3 * 86400000) },
      { emailId: "b@test.com", subject: "today", date: new Date() },
    ]);
    await db.collection("invites").insertMany([
      { code: "STATS-ACTIVE", role: "user", used: false, createdAt: new Date(), expiresAt: null },
      { code: "STATS-EXPIRED", role: "user", used: false, createdAt: new Date(), expiresAt: new Date(Date.now() - 1000) },
      { code: "STATS-USED", role: "user", used: true, createdAt: new Date() },
    ]);

    const res = await request(app).get("/api/admin/stats").set("Authorization", `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.totalUsers).toBeGreaterThanOrEqual(1);
    expect(res.body.totalEmails).toBe(2);
    expect(res.body.emailsToday).toBe(1);
    expect(res.body.activeInvites).toBe(1);
    expect(res.body.usedInvites).toBe(1);
    expect(typeof res.body.attachmentStorageBytes).toBe("number");
    expect(typeof res.body.emailRetentionDays).toBe("number");
    expect(typeof res.body.disabledUsers).toBe("number");
  });
});

test("admin MX lookup is explicit and scoped to configured domains", async () => {
  const { allowedDomains, allowedDomainsConfigured } = config;
  config.allowedDomains = ["MAIL-TEST.example", "not a hostname"];
  config.allowedDomainsConfigured = true;
  const resolve = jest.spyOn(Resolver.prototype, "resolveMx");
  const root = "/api/admin/settings/domains";
  const check = (domain) => request(app).get(`${root}/${domain}/mx`);
  const auth = (req) => req.set("Authorization", `Bearer ${adminToken}`);

  try {
    await check("mail-test.example").expect(401);
    await auth(check("external.example")).expect(404);
    await auth(check("not%20a%20hostname")).expect(404);
    const settings = await auth(request(app).get(root)).expect(200);
    expect(settings.body).toEqual({ domains: ["mail-test.example"], smtpPort: config.smtpPort });
    expect(resolve).not.toHaveBeenCalled();

    const records = [{ exchange: "mx.mail-test.example", priority: 10 }];
    resolve.mockResolvedValueOnce(records);
    await auth(check("mail-test.example")).expect(200, { status: "found", records });
    expect(resolve).toHaveBeenLastCalledWith("mail-test.example.");

    resolve.mockRejectedValueOnce(Object.assign(new Error(), { code: "ENODATA" }));
    await auth(check("mail-test.example")).expect(200, { status: "empty", records: [] });
    resolve.mockResolvedValueOnce([{ exchange: "", priority: 0 }]);
    await auth(check("mail-test.example")).expect(200, { status: "null-mx", records: [{ exchange: ".", priority: 0 }] });
    resolve.mockRejectedValueOnce(Object.assign(new Error(), { code: "ETIMEOUT" }));
    const failed = await auth(check("mail-test.example")).expect(502);
    expect(failed.body.status).toBe("error");
  } finally {
    resolve.mockRestore();
    Object.assign(config, { allowedDomains, allowedDomainsConfigured });
  }
});

test("TXT verification records an exact challenge match and rejects a superseded DNS answer", async () => {
  const { allowedDomains, allowedDomainsConfigured } = config;
  config.allowedDomains = ["inbox.example"];
  config.allowedDomainsConfigured = true;
  const resolver = jest.spyOn(Resolver.prototype, "resolveTxt");
  const endpoint = "/api/admin/settings/domains/inbox.example/verification";
  const auth = (req) => req.set("Authorization", `Bearer ${adminToken}`);
  const load = () => auth(request(app).get(endpoint));
  const verify = () => auth(request(app).post(`${endpoint}/check`));
  const rotate = () => auth(request(app).post(`${endpoint}/challenge`));

  try {
    await request(app).post(`${endpoint}/challenge`).expect(401);
    await auth(request(app).post("/api/admin/settings/domains/elsewhere.example/verification/check")).expect(404);
    await load().expect(200, { challenge: null });
    await verify().expect(409);
    const created = (await rotate().expect(200)).body.challenge;
    expect(created).toEqual({ host: "_jsmails-verify.inbox.example", value: expect.stringMatching(/^jsmails-verification=[\w-]{32}$/), verifiedAt: null });
    expect(resolver).not.toHaveBeenCalled();

    const chunks = [created.value.slice(0, 17), created.value.slice(17)];
    resolver.mockResolvedValueOnce([[chunks[0]], [chunks[1]]]);
    await verify().expect(200, { challenge: created, matched: false });
    resolver.mockResolvedValueOnce([["other TXT"], chunks]);
    const verified = (await verify().expect(200)).body;
    expect(verified).toEqual({ challenge: { ...created, verifiedAt: expect.any(String) }, matched: true });
    expect(Number.isNaN(Date.parse(verified.challenge.verifiedAt))).toBe(false);
    expect(resolver).toHaveBeenLastCalledWith("_jsmails-verify.inbox.example.");
    await load().expect(200, { challenge: verified.challenge });

    resolver.mockRejectedValueOnce(Object.assign(new Error(), { code: "ENOTFOUND" }));
    await verify().expect(200, { challenge: verified.challenge, matched: false });
    resolver.mockRejectedValueOnce(Object.assign(new Error(), { code: "ETIMEOUT" }));
    await verify().expect(502);

    let replacement;
    resolver.mockImplementationOnce(async () => {
      replacement = (await rotate().expect(200)).body.challenge;
      return [chunks];
    });
    await verify().expect(409);
    expect(replacement.verifiedAt).toBeNull();
    expect(replacement.value).not.toBe(created.value);
    await load().expect(200, { challenge: replacement });

    config.allowedDomains = [];
    await load().expect(404);
  } finally {
    resolver.mockRestore();
    Object.assign(config, { allowedDomains, allowedDomainsConfigured });
  }
});

describe("DELETE /api/admin/logs confirmDeleteAll", () => {
  test("clears all logs when confirmDeleteAll:true is sent with null retention", async () => {
    const res = await request(app)
      .delete("/api/admin/logs")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ retentionDays: null, confirmDeleteAll: true });
    expect(res.status).toBe(200);
    expect(res.body.deletedCount).toBeGreaterThanOrEqual(0);
  });

  test("rejects null retention without the confirmation flag", async () => {
    const res = await request(app).delete("/api/admin/logs").set("Authorization", `Bearer ${adminToken}`).send({ retentionDays: null });
    expect(res.status).toBe(400);
  });
});

test("conflicts count recent views by distinct existing, enabled accounts", async () => {
  const db = getDB();
  const users = db.collection("users");
  const accounts = await users.insertMany([{ username: "current" }, { username: "gone" }, { username: "disabled", disabled: true }]);
  await users.deleteOne({ _id: accounts.insertedIds[1] });
  const current = accounts.insertedIds[0];
  const old = new Date(Date.now() - 4000 * 86400000);
  const now = new Date();
  const view = (emailId, userId, timestamp = now) => ({ details: { emailId }, action: "VIEW_INBOX", timestamp, userId });
  const logs = [
    view("stale@test.com", admin._id), view("stale@test.com", current, old),
    view("stale@test.com", accounts.insertedIds[1]), view("stale@test.com", accounts.insertedIds[2]),
    view("active@test.com", admin._id), view("active@test.com", current), view("active@test.com", current)
  ];
  await db.collection("audit_logs").insertMany(logs);
  const res = await request(app).get("/api/admin/conflicts").set("Authorization", `Bearer ${adminToken}`);
  expect(res.status).toBe(200);
  expect(res.body.total).toBe(1);
  expect(res.body.conflicts[0]).toMatchObject({ emailId: "active@test.com", accessCount: 3, users: expect.arrayContaining(["current", "settingsadmin"]) });
  expect(await db.collection("audit_logs").countDocuments({ action: "VIEW_INBOX" })).toBe(7);
});

test("operator metrics have an empty state and expose only aggregate delivery health to admins", async () => {
  const db = getDB();
  const { insertedId: userId } = await db.collection("users").insertOne({ username: "metricsregular" });
  const get = () => request(app).get("/api/admin/stats");
  const getAdmin = () => get().set("Authorization", `Bearer ${adminToken}`);
  await get().expect(401);
  await get().set("Authorization", `Bearer ${mintToken({ _id: userId, role: "user" })}`).expect(403);
  await getAdmin().expect(200).expect(({ body }) => {
    expect(body.observability).toEqual({
      smtp: { processed: 0, failed: 0, averageMs: null },
      webhooks: { configured: 0, attempted: 0, failing: 0, disabledAfterFailures: 0 },
      cleanup: { status: null, lastRunAt: null, lastSucceededAt: null, lagMs: null },
    });
  });

  await Promise.all([recordSmtpProcessing(10, true), recordSmtpProcessing(30, false)]);
  await db.collection("webhooks").insertMany([
    { emailId: "private-specific@test.example", url: "https://private-destination.example", lastStatus: "failed",
      disabledReason: "auto-disabled after repeated delivery failures", enabled: false, subject: "Private subject" },
    { emailId: "awaiting@other.example", lastStatus: null },
  ]);
  await recordCleanup("ok");
  const good = (await getAdmin().expect(200)).body.observability.cleanup;
  expect(good).toMatchObject({ status: "ok", lastSucceededAt: expect.any(String), lagMs: expect.any(Number) });
  await recordCleanup("partial");
  await getAdmin().expect(200).expect("Cache-Control", "no-store").expect(({ body, text }) => {
    expect(body.observability).toMatchObject({
      smtp: { processed: 2, failed: 1, averageMs: 20 },
      webhooks: { configured: 2, attempted: 1, failing: 1, disabledAfterFailures: 1 },
      cleanup: { status: "partial", lastSucceededAt: good.lastSucceededAt, lagMs: expect.any(Number) },
    });
    expect(text).not.toMatch(/private-specific|private-destination|Private subject/);
  });
});
