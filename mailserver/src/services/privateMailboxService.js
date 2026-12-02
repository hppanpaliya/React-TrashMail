const { ObjectId } = require("mongodb");
const { getDB } = require("../db");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");

const { PRIVATE_ADDRESS, isPrivateMailbox } = require("../utils/mailboxes");

const publicMail = () => ({ emailId: { $not: PRIVATE_ADDRESS } });
const mailboxes = () => getDB().collection("privateMailboxes");
const activeMailbox = () => ({ $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });

const canOwnMailbox = (emailId, owner) => Boolean(owner && !owner.disabled && canAccessEmailDomain(emailId, owner));

async function liveMailbox(emailId, signal) {
  const mailbox = await mailboxes().findOne({ _id: emailId.toLowerCase(), ...activeMailbox() }, { signal });
  if (!mailbox) return null;
  const owner = await getDB()
    .collection("users")
    .findOne({ _id: mailbox.ownerId }, { projection: { disabled: 1, allowedDomains: 1 }, signal });
  return canOwnMailbox(mailbox._id, owner) ? mailbox : null;
}

async function mailboxRole(emailId, user, signal) {
  if (!user || user.disabled || !canAccessEmailDomain(emailId.toLowerCase(), user)) return null;
  if (!isPrivateMailbox(emailId)) return "legacy";
  return privateMailboxRole(await liveMailbox(emailId, signal), user);
}

function privateMailboxRole(mailbox, user) {
  if (!mailbox) return null;
  const id = user.id ?? user._id;
  if (mailbox.ownerId.equals(id)) return "owner";
  if (mailbox.readerIds.some((reader) => reader.equals(id))) return "reader";
  return null;
}

async function canManageMailbox(emailId, user, signal) {
  const role = await mailboxRole(emailId, user, signal);
  return role === "legacy" || role === "owner";
}

function requireMailboxAccess(required = "reader") {
  return async (req, res, next) => {
    const emailId = req.mailbox ?? req.params.emailId;
    const role = await mailboxRole(emailId, req.user);
    if (isPrivateMailbox(emailId)) {
      res.set("Cache-Control", "private, no-store");
      if (role) {
        res.set("X-Mailbox-Role", role);
      }
    }
    if (!role || (required === "owner" && role === "reader")) {
      return res.status(404).json({ message: "Mailbox unavailable" });
    }
    req.mailboxRole = role;
    next();
  };
}

module.exports = {
  isPrivateMailbox,
  publicMail,
  mailboxes,
  activeMailbox,
  canOwnMailbox,
  liveMailbox,
  privateMailboxRole,
  mailboxRole,
  canManageMailbox,
  requireMailboxAccess,
};
