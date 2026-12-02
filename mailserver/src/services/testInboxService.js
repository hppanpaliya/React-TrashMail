const { createHash } = require("node:crypto");
const { ObjectId } = require("mongodb");
const { getDB } = require("../db");

const MAX_MESSAGES = 10;
const MAX_VIEW_BYTES = 1024 * 1024;
const WEEK = 7 * 86_400_000;
const inboxes = () => getDB().collection("testInboxes");
const active = (now) => ({ $gt: now });

function summary(message) {
  const { _id, savedAt, expiresAt, view } = message;
  return { id: _id, savedAt, expiresAt, subject: view.subject, from: view.from };
}

async function saveTestMessage(ownerId, raw, view) {
  // Leave room for BSON overhead within MongoDB's per-document limit.
  if (Buffer.byteLength(JSON.stringify(view), "utf8") > MAX_VIEW_BYTES) return { status: "size" };

  const now = new Date();
  const digest = createHash("sha256").update(raw).digest("hex");
  const message = { _id: new ObjectId(), digest, savedAt: now, expiresAt: new Date(now.getTime() + WEEK), view };
  const live = {
    $filter: { input: { $ifNull: ["$messages", []] }, cond: { $gt: ["$$this.expiresAt", now] } },
  };
  // Update one account document atomically to enforce both the quota and deduplication.
  const inbox = await inboxes().findOneAndUpdate(
    { _id: ownerId },
    [
      { $set: { messages: live } },
      {
        $set: {
          messages: {
            $cond: [
              { $or: [{ $in: [digest, "$messages.digest"] }, { $gte: [{ $size: "$messages" }, MAX_MESSAGES] }] },
              "$messages",
              { $concatArrays: ["$messages", [{ $literal: message }]] },
            ],
          },
        },
      },
      { $set: { expiresAt: { $max: "$messages.expiresAt" } } },
    ],
    { upsert: true, returnDocument: "after", projection: { messages: { $elemMatch: { digest } } } }
  );

  const saved = inbox.messages?.[0];
  if (!saved) return { status: "full" };
  return { status: saved._id.equals(message._id) ? "created" : "duplicate", message: summary(saved) };
}

async function listTestMessages(ownerId) {
  const inbox = await inboxes().findOne(
    { _id: ownerId },
    { projection: { "messages._id": 1, "messages.savedAt": 1, "messages.expiresAt": 1, "messages.view.subject": 1, "messages.view.from": 1 } }
  );
  const now = new Date();
  return (inbox?.messages ?? [])
    .filter((message) => message.expiresAt > now)
    .reverse()
    .map(summary);
}

async function getTestMessage(ownerId, id) {
  const inbox = await inboxes().findOne({ _id: ownerId }, { projection: { messages: { $elemMatch: { _id: id, expiresAt: active(new Date()) } } } });
  const message = inbox?.messages?.[0];
  return message ? { ...message.view, ...summary(message) } : null;
}

async function deleteTestMessage(ownerId, id) {
  const result = await inboxes().updateOne({ _id: ownerId }, { $pull: { messages: { _id: id, expiresAt: active(new Date()) } } });
  return result.modifiedCount === 1;
}

function pruneExpiredTestMessages() {
  const expired = { $lte: new Date() };
  return inboxes().updateMany({ "messages.expiresAt": expired }, { $pull: { messages: { expiresAt: expired } } });
}

module.exports = { saveTestMessage, listTestMessages, getTestMessage, deleteTestMessage, pruneExpiredTestMessages };
