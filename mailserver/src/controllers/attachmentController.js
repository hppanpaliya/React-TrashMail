const path = require("path");
const mime = require("mime-types");
const { attachmentsRoot } = require("../config/paths");

const { ObjectId } = require("mongodb");
const { getDB } = require("../db");
const { isPrivateMailbox, mailboxRole } = require("../services/privateMailboxService");

const { retainedMail } = require("../services/mailRetention");

const attachmentController = {
  getAttachment: async (req, res) => {
    const { directory, filename } = req.params;

    // Authorize the same message directory that will be read from disk.
    if (!/^[0-9a-f]{24}$/.test(directory) || !filename || filename === "." || filename === ".." || /[\\/]/.test(filename)) {
      return res.status(403).json({ error: "Access denied" });
    }
    const filePath = path.join(attachmentsRoot, directory, filename);
    const email = await getDB().collection("emails").findOne({ _id: new ObjectId(directory), ...(await retainedMail()) }, { projection: { emailId: 1 } });
    if (!email || (isPrivateMailbox(email.emailId) && !await mailboxRole(email.emailId, req.user))) {
      return res.status(404).json({ error: "File not found" });
    }

    res.set("Cache-Control", "private, no-store");
    res.attachment(filename);
    res.setHeader("Content-Type", mime.lookup(filename) || "application/octet-stream");

    res.sendFile(filePath, (err) => {
      if (err) {
        console.error("Error sending file:", err);
        if (!res.headersSent) {
          res.status(404).json({ error: "File not found" });
        }
      }
    });
  },
};

module.exports = attachmentController;
