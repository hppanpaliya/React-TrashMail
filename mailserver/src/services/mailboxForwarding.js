const { randomBytes } = require("node:crypto");
const auditService = require("./auditService");
const { mailboxes, activeMailbox, liveMailbox } = require("./privateMailboxService");
const { digest, outboundRelay, externalRecipient, parseAddress, suppressOutbound, sendOutbound } = require("./outboundMailService");

const CODE_LIFETIME_MS = 10 * 60 * 1000;
const FORWARD_MAX_BYTES = 10 * 1024 * 1024;

async function requestCode(emailId, ownerId, requestedAddress) {
  const relay = outboundRelay(emailId);
  if (!relay) return "unconfigured";
  const address = externalRecipient(requestedAddress, relay);
  if (!address) return "invalid";
  const code = randomBytes(18).toString("base64url");
  const pending = { address, hash: digest(code), expiresAt: new Date(Date.now() + CODE_LIFETIME_MS) };
  const owned = { _id: emailId, ownerId, ...activeMailbox() };

  const status = await sendOutbound(
    relay,
    "verify",
    ownerId,
    address,
    {
      subject: "Confirm React Trash Mail forwarding",
      text: `A React Trash Mail mailbox owner requested to forward mail to this address. To approve, share this code with the owner to enter in React Trash Mail: ${code}\n\nThe code expires in 10 minutes. Ignore this message if you did not expect it.`,
    },
    async () => {
      const mailbox = await liveMailbox(emailId);
      if (!mailbox?.ownerId.equals(ownerId)) return false;
      const result = await mailboxes().updateOne(owned, { $set: { forwardingPending: pending } });
      return result.matchedCount === 1;
    }
  );

  if (status !== "accepted") {
    await mailboxes().updateOne({ ...owned, "forwardingPending.hash": pending.hash }, { $unset: { forwardingPending: "" } });
  }
  await auditService.logActivity(ownerId, "FORWARDING_CONFIRMATION", { emailId, status });
  return status;
}

async function confirmForwarding(emailId, ownerId, code) {
  const relay = outboundRelay(emailId);
  if (!relay) return "unconfigured";
  if (typeof code !== "string" || !/^[A-Za-z0-9_-]{24}$/.test(code.trim())) return "invalid";
  const mailbox = await liveMailbox(emailId);
  if (!mailbox?.ownerId.equals(ownerId)) return "unavailable";
  const pending = mailbox.forwardingPending;
  if (!pending || pending.hash !== digest(code.trim()) || !externalRecipient(pending.address, relay)) return "invalid";
  const result = await mailboxes().updateOne(
    {
      _id: emailId,
      ownerId,
      ...activeMailbox(),
      "forwardingPending.hash": pending.hash,
      "forwardingPending.expiresAt": { $gt: new Date() },
    },
    { $set: { forwarding: { address: pending.address, verifiedAt: new Date() } }, $unset: { forwardingPending: "" } }
  );
  if (!result.modifiedCount) return "invalid";
  await auditService.logActivity(ownerId, "FORWARDING_VERIFIED", { emailId });
  return "accepted";
}

async function forwardMessage(emailId, parsedEmail, raw, envelopeSender) {
  const relay = outboundRelay(emailId);
  const sender = parseAddress(envelopeSender);
  if (
    !relay ||
    !sender ||
    sender.toLowerCase() === relay.from.toLowerCase() ||
    !raw?.length ||
    raw.length > FORWARD_MAX_BYTES ||
    suppressOutbound(parsedEmail.headers)
  )
    return;
  const mailbox = await liveMailbox(emailId);
  const forwarding = mailbox?.forwarding;
  const to = externalRecipient(forwarding?.address, relay);
  if (!to || to.toLowerCase() === sender.toLowerCase() || parsedEmail.from?.value?.some(({ address }) => address?.toLowerCase() === to.toLowerCase()))
    return;
  const status = await sendOutbound(
    relay,
    "forward",
    mailbox.ownerId,
    to,
    {
      subject: "Mail from your React Trash Mail inbox",
      text: "The original email is attached.",
      attachments: [{ filename: "original.eml", contentType: "message/rfc822", content: raw }],
    },
    async () => {
      const current = await liveMailbox(emailId);
      return (
        current?.ownerId.equals(mailbox.ownerId) &&
        current.forwarding?.address === to &&
        current.forwarding.verifiedAt.getTime() === forwarding.verifiedAt.getTime()
      );
    }
  );
  await mailboxes().updateOne(
    { _id: emailId, "forwarding.address": to, "forwarding.verifiedAt": forwarding.verifiedAt },
    {
      $set: { "forwarding.lastStatus": status, "forwarding.lastAttemptAt": new Date() },
    }
  );
  await auditService.logActivity(mailbox.ownerId, "FORWARD_MAIL", { emailId, status });
}

module.exports = { requestCode, confirmForwarding, forwardMessage };
