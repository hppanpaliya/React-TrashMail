const { getDB } = require("../db");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");
const { addLabel } = require("./messageLabelService");

function canUseInbox(emailId, user) {
  return !user.disabled && canAccessEmailDomain(emailId, user);
}

const lower = (value) => typeof value === "string" ? value.toLowerCase() : "";

function matchesRule({ sender, subject }, message) {
  return (!sender || lower(message.from?.text).includes(lower(sender))) &&
    (!subject || lower(message.subject).includes(lower(subject)));
}

async function applyIncomingRules(message) {
  const { emailId, _id: messageId } = message;
  const accounts = getDB().collection("users").find(
    { messageRules: { $elemMatch: { emailId, enabled: true } }, disabled: { $ne: true } },
    { projection: { messageRules: 1, allowedDomains: 1, disabled: 1 } },
  );

  for await (const account of accounts) {
    if (!(await canUseInbox(emailId, account))) continue;
    const labels = new Set(account.messageRules
      .filter((rule) => rule.enabled && rule.emailId === emailId && matchesRule(rule, message))
      .map((rule) => rule.label));
    for (const label of labels) await addLabel(account._id, messageId, emailId, label);
  }
}

module.exports = { canUseInbox, matchesRule, applyIncomingRules };
