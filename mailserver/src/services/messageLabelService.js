const { ObjectId } = require("mongodb");
const { getDB } = require("../db");

const collectionName = "messageLabels";
const maximumLabels = 10;
const labelsCollection = () => getDB().collection(collectionName);
const labelKey = (ownerId, messageId) => `${ownerId}:${messageId}`;

function parseLabel(value) {
  if (typeof value !== "string") return null;
  const label = value.trim();
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]{0,39}$/u.test(label) ? label : null;
}

async function getLabels(ownerId, messageId) {
  const record = await labelsCollection().findOne({ _id: labelKey(ownerId, messageId) }, { projection: { labels: 1 } });
  return record?.labels || [];
}

async function updateLabels(req, res) {
  res.set("Cache-Control", "private, no-store");
  const label = parseLabel(req.body?.label);
  if (!label) return res.status(400).json({ error: "Enter a label of up to 40 characters using letters, numbers, spaces, dots, hyphens or underscores." });

  const ownerId = new ObjectId(req.user.id);
  const messageId = new ObjectId(req.params.email_id);
  const emailId = req.params.emailId.toLowerCase();
  const emailQuery = { _id: messageId, emailId };
  const emails = getDB().collection("emails");
  if (!(await emails.findOne(emailQuery, { projection: { _id: 1 } }))) return res.status(404).json({ error: "Message not found." });

  const _id = labelKey(ownerId, messageId);
  const collection = labelsCollection();
  const options = { returnDocument: "after", projection: { labels: 1 } };
  if (req.method === "DELETE") {
    const record = await collection.findOneAndUpdate({ _id }, { $pull: { labels: label } }, options);
    await collection.deleteOne({ _id, labels: { $size: 0 } });
    return res.json(record?.labels || []);
  }

  const labels = await addLabel(ownerId, messageId, emailId, label);
  if (!labels) return res.status(404).json({ error: "Message not found." });
  if (!labels.includes(label)) return res.status(409).json({ error: `You can add up to ${maximumLabels} labels to a message.` });
  return res.json(labels);
}

async function addLabel(ownerId, messageId, emailId, label) {
  const _id = labelKey(ownerId, messageId);
  const collection = labelsCollection();
  const current = { $ifNull: ["$labels", []] };
  const record = await collection.findOneAndUpdate({ _id }, [{ $set: {
    ownerId, emailId: { $literal: emailId }, messageId,
    labels: { $cond: [{ $lt: [{ $size: current }, maximumLabels] }, { $setUnion: [current, { $literal: [label] }] }, current] },
  } }], { returnDocument: "after", projection: { labels: 1 }, upsert: true });
  const exists = await getDB().collection("emails").findOne({ _id: messageId, emailId }, { projection: { _id: 1 } });
  if (!exists) {
    await collection.deleteOne({ _id });
    return null;
  }
  return record.labels;
}

async function filterMessages({ ownerId, emailId, label, query, projection, sort, skip, limit }) {
  const [page] = await labelsCollection().aggregate([
    { $match: { ownerId: new ObjectId(ownerId), emailId, labels: label } },
    { $lookup: {
      from: "emails", localField: "messageId", foreignField: "_id", as: "message",
      pipeline: [{ $match: query }, { $project: projection }],
    } },
    { $unwind: "$message" },
    { $replaceWith: "$message" },
    { $facet: {
      rows: [{ $sort: sort }, { $skip: skip }, { $limit: limit }],
      count: [{ $count: "total" }],
    } },
  ]).toArray();
  return { emails: page?.rows || [], totalCount: page?.count[0]?.total || 0 };
}

async function removeOrphanedInboxLabels(emailId) {
  const collection = labelsCollection();
  const orphans = collection.aggregate([
    { $match: { emailId } },
    { $lookup: {
      from: "emails", localField: "messageId", foreignField: "_id", as: "message",
      pipeline: [{ $project: { _id: 1 } }],
    } },
    { $match: { "message.0": { $exists: false } } },
    { $project: { _id: 1 } },
  ]);
  for await (const { _id } of orphans) await collection.deleteOne({ _id });
}

module.exports = { collectionName, parseLabel, getLabels, updateLabels, addLabel, filterMessages, removeOrphanedInboxLabels };
