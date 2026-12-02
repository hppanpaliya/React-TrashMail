const express = require("express");
const { randomBytes } = require("node:crypto");
const { ObjectId } = require("mongodb");
const validator = require("validator");
const { getDB } = require("../db");
const config = require("../config");
const { credentialStatus, createCredential, revokeCredential } = require("../services/imapAccessService");
const { authMiddleware } = require("../middleware/authMiddleware");
const { emailAccessLimit, canAccessEmailDomain } = require("../middleware/validationMiddleware");
const { isRecipientAllowed } = require("../services/smtpService");
const { isPrivateMailbox, mailboxes, activeMailbox, canOwnMailbox, requireMailboxAccess } = require("../services/privateMailboxService");

const { outboundRelay } = require("../services/outboundMailService");
const { requestCode, confirmForwarding } = require("../services/mailboxForwarding");
const auditService = require("../services/auditService");

const router = express.Router();
const DAY = 86_400_000;
const MAX_READERS = 20;
const accountId = (req) => new ObjectId(req.user.id);
const summary = (mailbox, viewer) => ({
  address: mailbox._id,
  role: mailbox.ownerId.equals(viewer) ? "owner" : "reader",
  expiresAt: mailbox.expiresAt,
});

router.use(
  (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  },
  authMiddleware,
  emailAccessLimit
);

router.get("/", async (req, res) => {
  const viewer = accountId(req);
  const rows = await mailboxes()
    .find(
      {
        $and: [{ $or: [{ ownerId: viewer }, { readerIds: viewer }] }, activeMailbox()],
      },
      { projection: { ownerId: 1, expiresAt: 1 } }
    )
    .toArray();
  const owners = await getDB()
    .collection("users")
    .find({ _id: { $in: rows.map((row) => row.ownerId) } }, { projection: { disabled: 1, allowedDomains: 1 } })
    .toArray();
  const ownerById = new Map(owners.map((owner) => [String(owner._id), owner]));
  res.json(
    rows
      .filter((row) => canAccessEmailDomain(row._id, req.user) && canOwnMailbox(row._id, ownerById.get(String(row.ownerId))))
      .map((row) => summary(row, viewer))
  );
});

router.post("/", async (req, res) => {
  const { domain, expiresInDays = null } = req.body ?? {};
  if (typeof domain !== "string" || domain.includes("@")) {
    return res.status(400).json({ message: "Choose an available domain." });
  }
  if (expiresInDays !== null && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) {
    return res.status(400).json({ message: "Expiration must be between 1 and 365 days." });
  }
  const address = `private-${randomBytes(16).toString("hex")}@${domain.trim().toLowerCase()}`;
  if (!validator.isEmail(address) || !isRecipientAllowed(address) || !canAccessEmailDomain(address, req.user)) {
    return res.status(400).json({ message: "Choose an available domain." });
  }

  if (
    await getDB()
      .collection("emails")
      .findOne({ emailId: address }, { projection: { _id: 1 } })
  ) {
    return res.status(409).json({ message: "Could not allocate this address. Try again." });
  }
  const ownerId = accountId(req);
  const mailbox = { _id: address, ownerId, readerIds: [], expiresAt: expiresInDays === null ? null : new Date(Date.now() + expiresInDays * DAY) };
  try {
    await mailboxes().insertOne(mailbox);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: "Could not allocate this address. Try again." });
    throw error;
  }
  return res.status(201).json(summary(mailbox, ownerId));
});

router.use(
  "/:emailId",
  (req, res, next) => {
    const emailId = req.params.emailId.toLowerCase();
    if (!isPrivateMailbox(emailId) || !validator.isEmail(emailId)) return res.sendStatus(404);
    req.mailbox = emailId;
    next();
  },
  requireMailboxAccess()
);

const ownedMailbox = (req) => ({ _id: req.mailbox, ownerId: accountId(req), ...activeMailbox() });

router.get("/:emailId", async (req, res) => {
  const viewer = accountId(req);
  const mailbox = await mailboxes().findOne({
    _id: req.mailbox,
    $and: [activeMailbox(), { $or: [{ ownerId: viewer }, { readerIds: viewer }] }],
  });
  if (!mailbox) return res.sendStatus(404);
  const result = summary(mailbox, viewer);
  if (result.role === "owner") {
    const users = await getDB()
      .collection("users")
      .find({ _id: { $in: mailbox.readerIds } }, { projection: { username: 1 } })
      .toArray();
    const names = new Map(users.map((user) => [String(user._id), user.username]));
    result.readers = mailbox.readerIds.map((id) => ({ id, username: names.get(String(id)) ?? "Deleted account" }));
  }
  return res.json(result);
});

router.put("/:emailId/readers", requireMailboxAccess("owner"), async (req, res) => {
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  if (!/^[a-z0-9]{3,30}$/i.test(username)) return res.status(400).json({ message: "Enter a valid username." });
  const reader = await getDB()
    .collection("users")
    .findOne({ username, disabled: { $ne: true } }, { projection: { allowedDomains: 1 } });
  if (!reader || reader._id.equals(req.user.id) || !canAccessEmailDomain(req.mailbox, reader)) {
    return res.status(404).json({ message: "That account cannot access this mailbox." });
  }
  const result = await mailboxes().updateOne(
    {
      $and: [ownedMailbox(req), { $or: [{ readerIds: reader._id }, { [`readerIds.${MAX_READERS - 1}`]: { $exists: false } }] }],
    },
    { $addToSet: { readerIds: reader._id } }
  );
  if (!result.matchedCount)
    return res.status(409).json({ message: `Could not add reader. An active mailbox supports up to ${MAX_READERS} readers.` });
  return res.sendStatus(204);
});

router.delete("/:emailId/readers/:id", requireMailboxAccess("owner"), async (req, res) => {
  if (!ObjectId.isValid(req.params.id)) return res.sendStatus(404);
  const result = await mailboxes().updateOne(ownedMailbox(req), { $pull: { readerIds: new ObjectId(req.params.id) } });
  return res.sendStatus(result.matchedCount ? 204 : 404);
});

router.use("/:emailId/forwarding", requireMailboxAccess("owner"));

router.get("/:emailId/forwarding", async (req, res) => {
  const mailbox = await mailboxes().findOne(ownedMailbox(req));
  if (!mailbox) return res.sendStatus(404);
  const pending = mailbox.forwardingPending;
  return res.json({
    configured: Boolean(outboundRelay(req.mailbox)),
    forwarding: mailbox.forwarding ?? null,
    pending: pending?.expiresAt > new Date() ? { address: pending.address, expiresAt: pending.expiresAt } : null,
  });
});

function forwardingResult(res, status) {
  if (status === "accepted") return res.sendStatus(204);
  const errors = {
    unconfigured: [503, "Forwarding is unavailable."],
    unavailable: [404, "Mailbox unavailable."],
    limited: [429, "Forwarding confirmation limit reached. Try again later."],
    invalid: [400, "Enter a valid external address or a current confirmation code."],
    failed: [502, "The relay could not send the confirmation."],
  };
  const [code, message] = errors[status];
  return res.status(code).json({ message });
}

router.post("/:emailId/forwarding/request", async (req, res) => {
  return forwardingResult(res, await requestCode(req.mailbox, accountId(req), req.body?.address));
});

router.post("/:emailId/forwarding/confirm", async (req, res) => {
  return forwardingResult(res, await confirmForwarding(req.mailbox, accountId(req), req.body?.code));
});

router.delete("/:emailId/forwarding", async (req, res) => {
  const result = await mailboxes().updateOne(ownedMailbox(req), { $unset: { forwarding: "", forwardingPending: "" } });
  if (!result.matchedCount) return res.sendStatus(404);
  await auditService.logActivity(accountId(req), "FORWARDING_REVOKED", { emailId: req.mailbox });
  return res.sendStatus(204);
});


function requireImapOwner(req, res, next) {
  if (!config.imapEnabled || req.mailboxRole !== "owner") return res.sendStatus(404);
  next();
}

router.get("/:emailId/imap", requireImapOwner, async (req, res) => {
  res.json(await credentialStatus(req.mailbox, req.user.id));
});

router.put("/:emailId/imap", requireImapOwner, async (req, res) => {
  const credential = await createCredential(req.mailbox, req.user.id);
  if (!credential) return res.sendStatus(404);
  return res.status(201).json(credential);
});

router.delete("/:emailId/imap", requireImapOwner, async (req, res) => {
  res.sendStatus(await revokeCredential(req.mailbox, req.user.id) ? 204 : 404);
});

module.exports = router;
