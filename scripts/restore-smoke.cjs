// Exercise the backup format against disposable databases and attachments only.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");
const backend = createRequire(path.resolve(__dirname, "../mailserver/package.json"));
const { MongoMemoryServer } = backend("mongodb-memory-server");
const { MongoClient, ObjectId, Binary } = backend("mongodb");

async function check() {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "jsmails-restore-"));
  const servers = [];
  const clients = [];
  try {
    for (let i = 0; i < 2; i++) {
      const server = await MongoMemoryServer.create();
      servers.push(server);
      const client = new MongoClient(server.getUri());
      clients.push(client);
      await client.connect();
    }

    const database = "restorecheck";
    const id = new ObjectId();
    const filename = "receipt.txt";
    const attachment = Buffer.from("Workshop receipt\n");
    const raw = Buffer.from("Subject: Restore check\r\n\r\nArchive fixture\r\n");
    const relativeDir = path.join("attachments", id.toString());
    await fs.mkdir(path.join(scratch, relativeDir), { recursive: true });
    await fs.writeFile(path.join(scratch, relativeDir, filename), attachment);
    await clients[0].db(database).collection("emails").insertOne({
      _id: id, emailId: "restore@example.test", raw: new Binary(raw),
      attachments: [{ directory: id.toString(), filename }]
    });

    const archive = path.join(scratch, "mail.archive.gz");
    const files = path.join(scratch, "attachments.tgz");
    const restored = path.join(scratch, "restored");
    await fs.mkdir(restored);
    execFileSync("mongodump", ["--uri", servers[0].getUri(), "--db", database, "--gzip", "--archive=" + archive], { stdio: "pipe" });
    execFileSync("tar", ["-czf", files, "-C", scratch, "attachments"]);
    execFileSync("mongorestore", ["--uri", servers[1].getUri(), "--gzip", "--archive=" + archive], { stdio: "pipe" });
    execFileSync("tar", ["-xzf", files, "-C", restored]);

    const row = await clients[1].db(database).collection("emails").findOne({ _id: id });
    assert.equal(row.emailId, "restore@example.test");
    assert.deepEqual(Buffer.from(row.raw.value()), raw);
    const entry = row.attachments[0];
    const file = await fs.readFile(path.join(restored, "attachments", entry.directory, entry.filename));
    assert.equal(crypto.createHash("sha256").update(file).digest("hex"), crypto.createHash("sha256").update(attachment).digest("hex"));
    console.log("PASS: a separate MongoDB restored the original message ID, raw MIME bytes and matching attachment.");
  } finally {
    for (const client of clients) await client.close();
    for (const server of servers) await server.stop();
    await fs.rm(scratch, { recursive: true, force: true });
  }
}
check().catch(error => { console.error(error.message); process.exitCode = 1; });
