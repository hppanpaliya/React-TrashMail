const { ObjectId } = require("mongodb");
const { getDB } = require("../db");
const auditService = require("./auditService");
const { retainedMail } = require("./mailRetention");
const { liveMailbox } = require("./privateMailboxService");
const { domainOf, outboundRelay, externalRecipient, sendOutbound } = require("./outboundMailService");

function replyRelay(emailId) {
  if (process.env.OUTBOUND_REPLIES_ENABLED !== "true") return null;
  const relay = outboundRelay(emailId);
  return relay && domainOf(relay.from) === domainOf(emailId) ? relay : null;
}

function replyRecipient(emailId, message, relay = replyRelay(emailId)) {
  if (!relay || message.outboundSuppressed || message.replyAttempt) return null;
  const from = message.from?.value;
  if (!Array.isArray(from) || from.length !== 1) return null;
  const recipient = externalRecipient(message.smtpEnvelopeSender, relay);
  return recipient && typeof from[0]?.address === "string" && from[0].address.toLowerCase() === recipient.toLowerCase() ? recipient : null;
}

function safeReplySubject(subject) {
  const clean =
    typeof subject === "string"
      ? subject
          .replace(/[\u0000-\u001f\u007f]/g, " ")
          .trim()
          .slice(0, 240)
      : "";
  if (!clean) return "Re: (no subject)";
  return /^Re:/i.test(clean) ? clean : `Re: ${clean}`;
}

async function replyToMessage(emailId, ownerId, messageId, text) {
  const relay = replyRelay(emailId);
  if (!relay) return "unconfigured";
  const emails = getDB().collection("emails");
  const identity = { _id: new ObjectId(messageId), emailId };
  const message = await emails.findOne({ ...identity, ...(await retainedMail()) }, {
    projection: { from: 1, smtpEnvelopeSender: 1, outboundSuppressed: 1, replyAttempt: 1, subject: 1, messageId: 1 },
  });
  if (!message) return "unavailable";
  if (message.replyAttempt) return "attempted";
  const to = replyRecipient(emailId, message, relay);
  if (!to) return "ineligible";

  const reference = message.messageId;
  const threadId =
    typeof reference === "string" && reference.length <= 254 && /^<[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+>$/i.test(reference)
      ? reference
      : undefined;
  const attemptAt = new Date();
  let claimed = false;
  let conflict = false;
  const status = await sendOutbound(
    relay,
    "reply",
    ownerId,
    to,
    {
      from: { address: emailId },
      subject: safeReplySubject(message.subject),
      text,
      ...(threadId ? { inReplyTo: threadId, references: [threadId] } : {}),
    },
    async () => {
      const mailbox = await liveMailbox(emailId);
      if (!mailbox?.ownerId.equals(ownerId)) return false;
      // SMTP may have accepted a send before a network failure. Never retry it.
      const result = await emails.updateOne(
        { ...identity, replyAttempt: { $exists: false }, ...(await retainedMail()) },
        {
          $set: { replyAttempt: { at: attemptAt, status: "sending" } },
        }
      );
      claimed = result.modifiedCount === 1;
      conflict = !claimed;
      return claimed;
    }
  );

  if (claimed) {
    await emails.updateOne({ ...identity, "replyAttempt.at": attemptAt }, { $set: { "replyAttempt.status": status } });
  }
  const outcome = conflict ? "attempted" : status;
  await auditService.logActivity(ownerId, "REPLY_MAIL", { emailId, messageId: identity._id, status: outcome });
  return outcome;
}

module.exports = { replyRecipient, replyToMessage };
