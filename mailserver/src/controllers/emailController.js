const { getDB } = require("../db");
const { ObjectId } = require("mongodb");
const fs = require("node:fs/promises");
const path = require("path");
const { finished } = require("node:stream/promises");
const auditService = require("../services/auditService");
const { escapeRegex } = require("../utils/regex");
const { rawBytes } = require("../utils/rawMessage");
const { attachmentsRoot } = require("../config/paths");
const { renderEmailHTML } = require("../utils/sanitizer");
const { isPrivateMailbox, mailboxRole, publicMail } = require("../services/privateMailboxService");
const { getReplyRecipient, replyToMessage } = require("../services/mailboxReply");
const { expirationConditions, retainedMail } = require("../services/mailRetention");
const messageLabels = require("../services/messageLabelService");

const clampPage = (value) => Math.max(parseInt(value) || 1, 1);
const clampLimit = (value) => Math.min(Math.max(parseInt(value) || 50, 1), 100);
const EXPORT_MAX_MESSAGES = 25;
const EXPORT_MAX_BYTES = 10 * 1024 * 1024;
let activeExports = 0;

function mboxRecord(id, raw) {
  const [weekday, day, month, year, time] = id.getTimestamp().toUTCString().replace(",", "").split(" ");
  const separator = `From MAILER-DAEMON ${weekday} ${month} ${String(Number(day)).padStart(2, " ")} ${time} ${year}\n`;
  // Latin-1 round-trips the raw MIME bytes while adding mboxrd quoting.
  const body = raw.toString("latin1").replace(/\r\n/g, "\n").replace(/(^|\n)(>*From )/g, "$1>$2");
  return Buffer.from(`${separator}${body}${body.endsWith("\n") ? "\n" : "\n\n"}`, "latin1");
}

// Build the MongoDB query fragment for the shared search/filter params.
// search: case-insensitive substring match on subject, from.text and text body.
// filter: all | read | unread
const buildSearchFilterQuery = (baseQuery, { search, filter }) => {
  const query = { ...baseQuery };

  if (filter === "read") {
    query.readStatus = true;
  } else if (filter === "unread") {
    query.readStatus = { $ne: true };
  }

  if (search) {
    // Cap length so a multi-KB search term cannot force expensive regex scans.
    const term = String(search).slice(0, 256);
    const regex = { $regex: escapeRegex(term), $options: "i" };
    query.$and = [{ $or: [{ subject: regex }, { "from.text": regex }, { text: regex }] }];
  }

  return query;
};

// sortBy: date | subject | from; sortOrder: asc | desc (default date desc)
const buildSort = ({ sortBy, sortOrder }) => {
  const sortFieldMap = {
    date: "date",
    subject: "subject",
    from: "from.text",
  };
  const field = sortFieldMap[sortBy] || "date";
  const direction = sortOrder === "asc" ? 1 : -1;
  const sort = { [field]: direction };
  if (field !== "date") {
    sort.date = -1; // stable secondary sort
  }
  return sort;
};

function attachmentFolderPath(email_id) {
  // Attachment folders are named after the email document's _id hex string.
  const folderName = email_id instanceof ObjectId ? email_id.toHexString() : String(email_id);
  return path.join(attachmentsRoot, folderName);
}

async function deleteEmailAndAttachments(emailID, email_id) {
  const db = getDB();
  const collection = db.collection("emails");
  email_id = new ObjectId(email_id);

  // Verify the mailbox before removing its attachment folder.
  const query = { _id: email_id, emailId: emailID };
  if (!await collection.findOne(query, { projection: { _id: 1 } })) return 0;
  await fs.rm(attachmentFolderPath(email_id), { recursive: true, force: true });
  const deleteResult = await collection.deleteOne(query);

  if (deleteResult.deletedCount) {
    await db.collection(messageLabels.collectionName).deleteMany({ emailId: emailID, messageId: email_id })
      .catch((error) => console.error("Could not remove deleted message labels:", error.message));
  }

  return deleteResult.deletedCount;
}

async function getOldEmails(days) {
  try {
    const db = getDB();
    const oldEmails = await db
      .collection("emails")
      .find(
        {
          $or: expirationConditions(days),
        },
        { projection: { _id: 1, emailId: 1 } }
      )
      .toArray();

    // Map to expected format { emailID: userEmail, emailId: objectId }
    return oldEmails.map((email) => ({
      emailID: email.emailId,
      emailId: email._id,
    }));
  } catch (error) {
    console.error("Error retrieving old emails:", error);
    throw error;
  }
}

const emailController = {
  getEmailsList: async (req, res) => {
    try {
      let { emailId } = req.params;
      const page = clampPage(req.query.page);
      const limit = clampLimit(req.query.limit);
      const skip = (page - 1) * limit;
      const { search, filter = "all", sortBy = "date", sortOrder = "desc" } = req.query;
      const label = messageLabels.parseLabel(req.query.label);
      if (req.query.label !== undefined && !label) return res.status(400).json({ error: "Invalid message label." });

      emailId = emailId.toLowerCase();
      const db = getDB();
      const collection = db.collection("emails");

      // Log Activity
      if (req.user) {
        await auditService.logActivity(new ObjectId(req.user.id), "VIEW_INBOX", { emailId }, req.user.role);
      }

      const query = buildSearchFilterQuery({ emailId, ...(await retainedMail()) }, { search, filter });
      const sort = buildSort({ sortBy, sortOrder });

      const projection = { "from.text": 1, subject: 1, date: 1, readStatus: 1 };
      const { emails, totalCount } = label
        ? await messageLabels.filterMessages({ ownerId: req.user.id, emailId, label, query, projection, sort, skip, limit })
        : {
            totalCount: await collection.countDocuments(query),
            emails: await collection.find(query, { projection }).sort(sort).skip(skip).limit(limit).toArray(),
          };
      if (label) res.set("Cache-Control", "private, no-store");

      emails.forEach((email) => {
        if (!email["readStatus"]) {
          email["readStatus"] = false;
        }
      });

      // Set pagination headers
      res.setHeader("X-Total-Count", totalCount);
      res.setHeader("X-Total-Pages", Math.ceil(totalCount / limit));
      res.setHeader("X-Current-Page", page);

      // An empty inbox is not an error: return 200 with an empty array.
      return res.json(emails);
    } catch (error) {
      console.error("Error retrieving emails:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },

  getUnreadCount: async (req, res) => {
    try {
      let { emailId } = req.params;
      emailId = emailId.toLowerCase();

      const db = getDB();
      const unreadCount = await db.collection("emails").countDocuments({
        emailId: emailId,
        readStatus: { $ne: true },
        ...(await retainedMail()),
      });

      return res.json({ unreadCount });
    } catch (error) {
      console.error("Error retrieving unread count:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },

  getAllEmails: async (req, res) => {
    try {
      const page = clampPage(req.query.page);
      const limit = clampLimit(req.query.limit);
      const skip = (page - 1) * limit;
      const { search, filter = "all", sortBy = "date", sortOrder = "desc" } = req.query;

      const db = getDB();
      const collection = db.collection("emails");

      const query = buildSearchFilterQuery({ ...publicMail(), ...(await retainedMail()) }, { search, filter });
      const sort = buildSort({ sortBy, sortOrder });

      // Get total count for pagination (reflects search/filter)
      const totalCount = await collection.countDocuments(query);

      const allEmails = await collection
        .find(query, {
          projection: {
            "from.text": 1,
            subject: 1,
            "to.value.address": 1,
            "from.value.address": 1,
            emailId: 1,
            date: 1,
            readStatus: 1,
          },
        })
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .toArray();

      // Set pagination headers
      res.setHeader("X-Total-Count", totalCount);
      res.setHeader("X-Total-Pages", Math.ceil(totalCount / limit));
      res.setHeader("X-Current-Page", page);

      return res.json(allEmails);
    } catch (error) {
      console.error("Error retrieving emails:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },

  getEmail: async (req, res) => {
    try {
      let { email_id, emailId } = req.params; // Changed emailID to emailId to match route param

      // Fallback if emailId is undefined (might be passed as emailID)
      if (!emailId && req.params.emailID) {
        emailId = req.params.emailID;
      }

      if (!emailId) {
        return res.status(400).json({ message: "Email ID is required" });
      }

      emailId = emailId.toLowerCase();
      const db = getDB();
      const collection = db.collection("emails");

      try {
        email_id = new ObjectId(email_id);
      } catch (err) {
        return res.status(400).json({ message: "Invalid email_id format" });
      }

      // Ensure we only fetch the email if it belongs to the user (emailId).
      // The raw RFC822 source is excluded (it has its own download endpoint).
      const emails = await collection.find({ _id: email_id, emailId, ...(await retainedMail()) }, { projection: { raw: 0 } }).toArray();

      if (emails.length === 0) {
        return res.status(404).json({ message: "No emails found for the provided email ID" });
      }

      // Log Activity
      if (req.user) {
        await auditService.logActivity(new ObjectId(req.user.id), "READ_EMAIL", { emailId: emailId, messageId: email_id }, req.user.role);
      }

      if (!emails[0]["readStatus"] && req.mailboxRole !== "reader") {
        await collection.updateOne({ _id: email_id, emailId: emailId }, { $set: { readStatus: true } });
      }

      // Rebuild the display HTML for messages saved with an older sanitizer.
      const email = emails[0];
      Object.assign(email, renderEmailHTML(email.htmlOriginal || email.html));
      email.labels = await messageLabels.getLabels(req.user.id, email_id);
      if (req.mailboxRole === "owner") {
        email.replyRecipient = await getReplyRecipient(emailId, email);
        email.replyStatus = email.replyAttempt?.status ?? null;
      }
      delete email.replyAttempt;
      delete email.smtpEnvelopeSender;
      delete email.authenticatedOriginalSender;
      delete email.outboundSuppressed;

      return res.set("Cache-Control", "private, no-store").json(emails);
    } catch (error) {
      console.error("Error retrieving emails:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },

  sendReply: async (req, res) => {
    if (req.mailboxRole !== "owner") return res.sendStatus(404);
    const { emailId, email_id } = req.params;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text || text.length > 4000 || text.includes("\0") || Object.keys(req.body).some((key) => key !== "text")) {
      return res.status(400).json({ message: "Enter a plain-text reply of up to 4,000 characters." });
    }
    const result = await replyToMessage(emailId, new ObjectId(req.user.id), email_id, text);
    if (result === "accepted") return res.sendStatus(204);
    const errors = {
      unconfigured: [503, "Replies are unavailable on this domain."],
      unavailable: [404, "Message unavailable."],
      ineligible: [400, "The original sender must match your verified forwarding address."],
      attempted: [409, "A reply has already been attempted for this message."],
      limited: [429, "Reply limit reached. Try again later."],
      failed: [502, "The relay did not confirm the reply."],
    };
    const [status, message] = errors[result];
    return res.status(status).json({ message });
  },

  getRawEmail: async (req, res) => {
    try {
      let { email_id, emailId } = req.params;

      if (!emailId) {
        return res.status(400).json({ message: "Email ID is required" });
      }

      emailId = emailId.toLowerCase();

      try {
        email_id = new ObjectId(email_id);
      } catch (err) {
        return res.status(400).json({ message: "Invalid email_id format" });
      }

      const db = getDB();
      const email = await db.collection("emails").findOne({ _id: email_id, emailId, ...(await retainedMail()) }, { projection: { raw: 1, subject: 1 } });

      if (!email) {
        return res.status(404).json({ message: "No emails found for the provided email ID" });
      }

      const rawBuffer = rawBytes(email.raw);
      if (!rawBuffer) {
        return res.status(404).json({ message: "Raw source not available" });
      }

      // Build a safe download filename from the subject (fall back to the id).
      let baseName = typeof email.subject === "string" ? email.subject : "";
      baseName = baseName
        .replace(/[\r\n"\\/:*?<>|\x00-\x1f\x7f]/g, "")
        .trim()
        .slice(0, 100);
      if (!baseName) {
        baseName = email_id.toHexString();
      }

      if (req.user) {
        await auditService.logActivity(new ObjectId(req.user.id), "DOWNLOAD_RAW_EMAIL", { emailId: emailId, messageId: email_id }, req.user.role);
      }

      res.setHeader("Content-Type", "message/rfc822");
      res.setHeader("Content-Disposition", `attachment; filename="${baseName}.eml"`);
      return res.send(rawBuffer);
    } catch (error) {
      console.error("Error retrieving raw email:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },

  exportInbox: async (req, res) => {
    const { emailId } = req.params;
    res.set("Cache-Control", "private, no-store");
    let selectedIds;
    if (req.method === "POST") {
      const ids = req.body?.ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > EXPORT_MAX_MESSAGES ||
          Object.keys(req.body).some((key) => key !== "ids") ||
          !ids.every((id) => typeof id === "string" && ObjectId.isValid(id)) ||
          new Set(ids.map((id) => id.toLowerCase())).size !== ids.length) {
        return res.status(400).json({ message: "Select between 1 and 25 distinct message IDs." });
      }
      selectedIds = ids.map((id) => new ObjectId(id));
    }
    if (activeExports >= 4) return res.set("Retry-After", "1").status(429).json({ message: "Too many active exports." });
    activeExports++;
    try {
      const cursor = getDB()
        .collection("emails")
        .find({ emailId, ...(await retainedMail()), ...(selectedIds ? { _id: { $in: selectedIds } } : {}) }, { projection: { raw: 1 }, maxTimeMS: 2000 })
        .sort({ _id: -1 })
        .limit(EXPORT_MAX_MESSAGES)
        .batchSize(1);
      const records = [];
      let skipped = 0;
      let sizeLimited = 0;
      let bytes = 0;
      let found = 0;
      for await (const row of cursor) {
        if (res.destroyed) return;
        found++;
        const raw = rawBytes(row.raw);
        if (!raw?.length) {
          skipped++;
          continue;
        }
        const record = raw.length <= EXPORT_MAX_BYTES ? mboxRecord(row._id, raw) : null;
        if (!record || bytes + record.length > EXPORT_MAX_BYTES) {
          skipped++;
          sizeLimited++;
          continue;
        }
        records.push(record);
        bytes += record.length;
      }
      if (selectedIds && found !== selectedIds.length) {
        return res.status(404).json({ message: "A selected message is unavailable in this mailbox." });
      }
      if (!records.length) {
        if (sizeLimited) return res.status(413).json({ message: "Available messages exceed the 10 MiB export limit." });
        return res.status(404).json({
          message: selectedIds ? "Raw source is unavailable for the selected messages." : "No raw messages are available among the latest 25 emails.",
        });
      }

      if (isPrivateMailbox(emailId) && !await mailboxRole(emailId, req.user)) {
        return res.status(404).json({ message: "Mailbox unavailable" });
      }
      await auditService.logActivity(new ObjectId(req.user.id), "DOWNLOAD_MAILBOX", { emailId, count: records.length, skipped }, req.user.role);
      res.append("Access-Control-Expose-Headers", "X-Exported-Messages, X-Skipped-Messages");
      res.set({
        "Content-Type": "application/mbox",
        "Content-Disposition": 'attachment; filename="inbox.mbox"',
        "X-Exported-Messages": String(records.length),
        "X-Skipped-Messages": String(skipped),
      });
      res.send(Buffer.concat(records, bytes));
      await finished(res, { cleanup: true });
    } catch (error) {
      if (res.destroyed) return;
      console.error("Error exporting inbox:", error);
      if (!res.headersSent) res.status(500).json({ message: "Could not export inbox." });
    } finally {
      activeExports--;
    }
  },

  deleteEmail: async (req, res) => {
    try {
      let { email_id, emailId } = req.params; // Changed emailID to emailId to match route param

      // Fallback if emailId is undefined (might be passed as emailID)
      if (!emailId && req.params.emailID) {
        emailId = req.params.emailID;
      }

      if (!emailId) {
        return res.status(400).json({ message: "Email ID is required" });
      }

      emailId = emailId.toLowerCase();

      const deletedCount = await deleteEmailAndAttachments(emailId, email_id);

      if (deletedCount === 0) {
        return res.status(404).json({ message: "No email found for the provided email ID" });
      }

      // Log Activity
      if (req.user) {
        await auditService.logActivity(new ObjectId(req.user.id), "DELETE_EMAIL", { emailId: emailId, messageId: email_id }, req.user.role);
      }

      return res.json({ message: "Email deleted successfully" });
    } catch (error) {
      console.error("Error deleting email:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },

  deleteAllEmails: async (req, res) => {
    try {
      let { emailId } = req.params;

      if (!emailId) {
        return res.status(400).json({ message: "Email ID is required" });
      }

      emailId = emailId.toLowerCase();

      const db = getDB();
      const collection = db.collection("emails");

      // Match each message and folder together so concurrent deliveries stay intact.
      const cursor = collection.find({ emailId }, { projection: { _id: 1 }, batchSize: 500 });
      let deletedCount = 0;
      for await (const email of cursor) {
        deletedCount += await deleteEmailAndAttachments(emailId, email._id);
      }
      if (deletedCount) {
        await messageLabels.removeOrphanedInboxLabels(emailId)
          .catch((error) => console.error("Could not remove deleted inbox labels:", error.message));
      }

      // Log Activity
      if (req.user) {
        await auditService.logActivity(
          new ObjectId(req.user.id),
          "DELETE_INBOX",
          { emailId: emailId, deletedCount },
          req.user.role
        );
      }

      return res.json({ deletedCount });
    } catch (error) {
      console.error("Error deleting inbox:", error);
      return res.status(500).json({ message: "Internal server error" });
    }
  },
};

module.exports = { emailController, deleteEmailAndAttachments, getOldEmails };
