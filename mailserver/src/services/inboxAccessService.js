const { createHash, randomBytes } = require("node:crypto");
const { ObjectId } = require("mongodb");
const { getDB } = require("../db");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");

const PAIRING_MS = 10 * 60 * 1000;
const ACCESS_MS = 30 * 24 * 60 * 60 * 1000;
const PAIRING_CODE = /^[A-Za-z0-9_-]{16}$/;
const ACCESS_TOKEN = /^[A-Za-z0-9_-]{43}$/;

const grants = () => getDB().collection("inboxAccessGrants");
const hash = (secret) => createHash("sha256").update(secret).digest("hex");
const grantInfo = ({ _id, kind, expiresAt }) => ({ id: _id.toHexString(), kind, expiresAt });
const ownedMailbox = (userId, emailId) => ({ ownerId: new ObjectId(userId), emailId });

async function createGrant(userId, emailId, kind) {
  const pairing = kind === "pairing";
  const secret = randomBytes(pairing ? 12 : 32).toString("base64url");
  const grant = {
    _id: new ObjectId(),
    ...ownedMailbox(userId, emailId),
    kind,
    secretHash: hash(secret),
    expiresAt: new Date(Date.now() + (pairing ? PAIRING_MS : ACCESS_MS)),
  };
  await grants().insertOne(grant);
  return { ...grantInfo(grant), secret };
}

async function listGrants(userId, emailId) {
  const docs = await grants().find({ ...ownedMailbox(userId, emailId), expiresAt: { $gt: new Date() } }).sort({ _id: -1 }).toArray();
  return docs.map(grantInfo);
}

async function revokeGrant(userId, emailId, id) {
  const result = await grants().deleteOne({ ...ownedMailbox(userId, emailId), _id: new ObjectId(id) });
  return result.deletedCount === 1;
}

async function findGrant(kind, secret, emailId) {
  const pattern = kind === "pairing" ? PAIRING_CODE : ACCESS_TOKEN;
  if (typeof secret !== "string" || !pattern.test(secret)) return null;
  const query = { kind, secretHash: hash(secret), expiresAt: { $gt: new Date() } };
  if (emailId) query.emailId = emailId;
  const grant = await grants().findOne(query);
  if (!grant) return null;

  const owner = await getDB().collection("users").findOne({ _id: grant.ownerId }, { projection: { disabled: 1, allowedDomains: 1 } });
  if (!owner || owner.disabled || !canAccessEmailDomain(grant.emailId, owner)) return null;
  return grant;
}

async function exchangePairingCode(code) {
  const grant = await findGrant("pairing", code);
  if (!grant) return null;

  const secret = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ACCESS_MS);
  const result = await grants().updateOne(
    { _id: grant._id, kind: "pairing", expiresAt: { $gt: new Date() } },
    { $set: { kind: "watch", secretHash: hash(secret), expiresAt } }
  );
  return result.modifiedCount === 1 ? { emailId: grant.emailId, secret, expiresAt } : null;
}

module.exports = { createGrant, listGrants, revokeGrant, findGrant, exchangePairingCode };
