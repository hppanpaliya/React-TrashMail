const express = require("express");
const { ObjectId } = require("mongodb");
const validator = require("validator");
const { getDB } = require("../db");
const { authMiddleware } = require("../middleware/authMiddleware");
const { emailAccessLimit, validateMongoId, handleValidationErrors } = require("../middleware/validationMiddleware");
const { parseLabel } = require("../services/messageLabelService");
const { canUseInbox, matchesRule } = require("../services/messageRuleService");

const router = express.Router();
const users = () => getDB().collection("users");
const maximumRules = 20;
const maximumConditionLength = 120;
const previewLimit = 100;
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
  const rows = getDB().collection("emails").find({ emailId: req.rule.emailId }, {
    projection: { subject: 1, "from.text": 1 },
  }).sort({ _id: -1 }).limit(previewLimit).batchSize(previewSamples);
  let scanned = 0;
  let matched = 0;
  const samples = [];
  for await (const message of rows) {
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

module.exports = router;
