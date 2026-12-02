const { createHash, randomBytes } = require("node:crypto");
const { ObjectId } = require("mongodb");
const config = require("../config");
const { getDB } = require("../db");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");
const { activeMailbox, isPrivateMailbox, mailboxes } = require("./privateMailboxService");

const USERNAME = /^[a-f0-9]{32}$/;
const PASSWORD = /^[a-zA-Z0-9_-]{43}$/;
const DAY = 86_400_000;
const hash = (value) => createHash("sha256").update(value).digest("hex");

const activeCredential = (id) => ({
  "imapCredential.id": id,
  "imapCredential.expiresAt": { $gt: new Date() },
  $expr: { $eq: ["$ownerId", "$imapCredential.ownerId"] },
  ...activeMailbox(),
});

async function findCredential(id, signal, password) {
  if (!config.imapEnabled || !USERNAME.test(id) || (password !== undefined && !PASSWORD.test(password))) return null;
  const mailbox = await mailboxes().findOne(
    { ...activeCredential(id), ...(password === undefined ? {} : { "imapCredential.hash": hash(password) }) },
    { signal, projection: { ownerId: 1, imapSnapshot: 1 } }
  );
  if (!mailbox || !isPrivateMailbox(mailbox._id)) return null;
  const owner = await getDB().collection("users").findOne(
    { _id: mailbox.ownerId },
    { signal, projection: { allowedDomains: 1, disabled: 1 } }
  );
  return owner && !owner.disabled && canAccessEmailDomain(mailbox._id, owner) ? mailbox : null;
}

function ownedMailbox(address, userId) {
  return { _id: address, ownerId: new ObjectId(userId), ...activeMailbox() };
}

async function credentialStatus(address, userId) {
  const mailbox = await mailboxes().findOne(ownedMailbox(address, userId), { projection: { expiresAt: 1, imapCredential: 1 } });
  const credential = mailbox?.imapCredential;
  if (!credential || !credential.ownerId.equals(userId) || credential.expiresAt <= new Date()) return null;
  return { username: credential.id, expiresAt: credential.expiresAt };
}

async function createCredential(address, userId) {
  const query = ownedMailbox(address, userId);
  const password = randomBytes(32).toString("base64url");
  const id = randomBytes(16).toString("hex");
  const mailbox = await mailboxes().findOne(query, { projection: { expiresAt: 1 } });
  if (!mailbox) return null;
  const expiresAt = new Date(Math.min(Date.now() + 30 * DAY, mailbox.expiresAt?.getTime() ?? Infinity));
  const updated = await mailboxes().updateOne(query, {
    $set: { imapCredential: { id, hash: hash(password), expiresAt, ownerId: query.ownerId } },
  });
  return updated.matchedCount ? { username: id, password, expiresAt } : null;
}

async function revokeCredential(address, userId) {
  const result = await mailboxes().updateOne(ownedMailbox(address, userId), { $unset: { imapCredential: "" } });
  return Boolean(result.matchedCount);
}

module.exports = { activeCredential, findCredential, createCredential, revokeCredential, credentialStatus };
