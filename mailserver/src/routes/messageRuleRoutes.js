const express = require("express");
const { ObjectId } = require("mongodb");
const validator = require("validator");
const { getDB } = require("../db");
const { authMiddleware } = require("../middleware/authMiddleware");
const { emailAccessLimit, validateMongoId, handleValidationErrors } = require("../middleware/validationMiddleware");
const { addLabel, parseLabel, finishBulkLabels } = require("../services/messageLabelService");
const { canUseInbox, matchesRule } = require("../services/messageRuleService");

const router = express.Router();
const { retainedMail } = require("../services/mailRetention");
const users = () => getDB().collection("users");
const maximumRules = 20;
const maximumConditionLength = 120;
const messageLimit = 100;
const applicationWindow = 60_000;
const applicationLease = 300_000;
const previewSamples = 10;
const projection = { messageRules: 1 };
const sampleText = (value) => typeof value === "string" ? value.slice(0, 300) : "";

router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, authMiddleware);

const accountQuery = (req) => ({ _id: new ObjectId(req.user.id), disabled: { $ne: true } });

const unavailable = (res) => res.status(403).json({ error: "This inbox is unavailable for your account." });
const missing = (res) => res.status(404).json({ error: "Rule not found." });
const inProgress = (res) => res.status(409).json({ error: "A label change is in progress. Try again shortly." });
const idleApplication = () => ({ "messageRuleApplication.busyUntil": { $not: { $gt: new Date() } } });
const applicationProjection = { messageRuleApplication: 1 };
const recentMessages = async (emailId) => getDB().collection("emails").find({ emailId, ...(await retainedMail()) }, {
  projection: { subject: 1, "from.text": 1 },
}).sort({ _id: -1 }).limit(messageLimit).batchSize(previewSamples);

async function validateRule(req, res, next) {
  const { emailId, label, sender = "", subject = "" } = req.body || {};
  const address = typeof emailId === "string" ? emailId.trim().toLowerCase() : "";
  if (address.length > 254 || !validator.isEmail(address)) {
    return res.status(400).json({ error: "Enter a valid inbox address." });
  }
  const parsedLabel = parseLabel(label);
  if (!parsedLabel) return res.status(400).json({ error: "Enter a valid label of up to 40 characters." });
  const conditions = [sender, subject];
  if (conditions.some((value) => typeof value !== "string" || value.trim().length > maximumConditionLength) ||
      !conditions.some((value) => value.trim())) {
    return res.status(400).json({ error: `Enter sender or subject text of up to ${maximumConditionLength} characters per field.` });
  }
  if (!(await canUseInbox(address, req.user))) return unavailable(res);
  req.rule = { emailId: address, label: parsedLabel, sender: sender.trim(), subject: subject.trim() };
  next();
}

router.get("/", async (req, res) => {
  const user = await users().findOne(accountQuery(req), { projection });
  return res.json(user?.messageRules || []);
});

router.post("/preview", emailAccessLimit, validateRule, async (req, res) => {
  let scanned = 0;
  let matched = 0;
  const samples = [];
  for await (const message of await recentMessages(req.rule.emailId)) {
    scanned++;
    if (!matchesRule(req.rule, message)) continue;
    matched++;
    if (samples.length < previewSamples) {
      samples.push({
        id: message._id,
        sender: sampleText(message.from?.text),
        subject: sampleText(message.subject),
      });
    }
  }
  return res.json({ scanned, matched, samples });
});

router.post("/", emailAccessLimit, validateRule, async (req, res) => {
  const rule = { _id: new ObjectId(), ...req.rule, enabled: true };
  const user = await users().findOneAndUpdate(
    { ...accountQuery(req), [`messageRules.${maximumRules - 1}`]: { $exists: false } },
    { $push: { messageRules: rule } },
    { projection, returnDocument: "after" },
  );
  if (!user) return res.status(409).json({ error: `You can save up to ${maximumRules} rules.` });
  return res.status(201).json(user.messageRules);
});

router.patch("/:email_id", emailAccessLimit, validateMongoId, handleValidationErrors, async (req, res) => {
  const { enabled } = req.body || {};
  if (typeof enabled !== "boolean") return res.status(400).json({ error: "Specify whether to enable the rule." });
  const ruleId = new ObjectId(req.params.email_id);
  const query = { ...accountQuery(req), "messageRules._id": ruleId };
  if (enabled) {
    const owner = await users().findOne(query, { projection: { messageRules: { $elemMatch: { _id: ruleId } } } });
    if (!owner) return missing(res);
    if (!(await canUseInbox(owner.messageRules[0].emailId, req.user))) return unavailable(res);
  }
  const user = await users().findOneAndUpdate(query, { $set: { "messageRules.$.enabled": enabled } }, {
    projection, returnDocument: "after",
  });
  return user ? res.json(user.messageRules) : missing(res);
});

router.delete("/:email_id", emailAccessLimit, validateMongoId, handleValidationErrors, async (req, res) => {
  const ruleId = new ObjectId(req.params.email_id);
  const user = await users().findOneAndUpdate(
    { ...accountQuery(req), "messageRules._id": ruleId },
    { $pull: { messageRules: { _id: ruleId } } },
    { projection, returnDocument: "after" },
  );
  return user ? res.json(user.messageRules) : missing(res);
});

router.get("/application", async (req, res) => {
  const user = await users().findOne(accountQuery(req), { projection: applicationProjection });
  return res.json(user?.messageRuleApplication || null);
});

router.post("/:email_id/apply", emailAccessLimit, validateMongoId, handleValidationErrors, async (req, res) => {
  const owner = accountQuery(req);
  const ruleId = new ObjectId(req.params.email_id);
  const ruleQuery = { ...owner, "messageRules._id": ruleId };
  const ruleOwner = await users().findOne(ruleQuery, { projection: { messageRules: { $elemMatch: { _id: ruleId } } } });
  if (!ruleOwner) return missing(res);
  const rule = ruleOwner.messageRules[0];
  const { emailId, label } = rule;
  if (!(await canUseInbox(emailId, req.user))) return unavailable(res);

  const batchId = new ObjectId();
  // Save the undo target before any write, including runs interrupted by a restart.
  const application = { batchId, emailId, label };
  const lock = { ...application, busyUntil: new Date(Date.now() + applicationLease) };
  const claimed = await users().updateOne(
    { ...ruleQuery, messageRuleApplication: { $exists: false } }, { $set: { messageRuleApplication: lock } },
  );
  if (!claimed.matchedCount) {
    return res.status(409).json({ error: "Undo or keep your previous batch before applying another rule." });
  }

  const deadline = lock.busyUntil.getTime() - applicationLease + applicationWindow;
  let added = 0;
  let completed = false;
  try {
    for await (const message of await recentMessages(emailId)) {
      if (Date.now() >= deadline) throw new Error("Message rule application timed out");
      if (!matchesRule(rule, message)) continue;
      const record = await addLabel(owner._id, message._id, emailId, label, { batchId });
      if (record?.bulkAdds?.some((entry) => entry.batchId.equals(batchId))) added++;
    }
    completed = true;
  } finally {
    await users().updateOne(
      { ...owner, "messageRuleApplication.batchId": batchId, "messageRuleApplication.busyUntil": lock.busyUntil },
      { $unset: completed && !added ? { messageRuleApplication: "" } : { "messageRuleApplication.busyUntil": "" } },
    );
  }
  return res.json({ added, application: added ? application : null });
});

async function finishApplication(req, res) {
  const owner = accountQuery(req);
  const query = { ...owner, "messageRuleApplication.batchId": new ObjectId(req.params.email_id) };
  const busyUntil = new Date(Date.now() + applicationLease);
  const locked = await users().findOneAndUpdate(
    { ...query, ...idleApplication() },
    { $set: { "messageRuleApplication.busyUntil": busyUntil } },
    { projection: applicationProjection, returnDocument: "after" },
  );
  if (!locked) {
    if (await users().findOne(query, { projection: { _id: 1 } })) return inProgress(res);
    return res.status(404).json({ error: "Label application not found." });
  }
  const lockQuery = { ...query, "messageRuleApplication.busyUntil": busyUntil };
  let removed;
  try {
    removed = await finishBulkLabels(owner._id, locked.messageRuleApplication, req.method === "DELETE");
  } finally {
    await users().updateOne(lockQuery, {
      $unset: removed === undefined ? { "messageRuleApplication.busyUntil": "" } : { messageRuleApplication: "" },
    });
  }
  return res.json({ removed });
}

router.delete("/application/:email_id", emailAccessLimit, validateMongoId, handleValidationErrors, finishApplication);
router.post("/application/:email_id/keep", emailAccessLimit, validateMongoId, handleValidationErrors, finishApplication);

module.exports = router;
