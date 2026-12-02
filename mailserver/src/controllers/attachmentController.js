const path = require("path");
const mime = require("mime-types");
const { attachmentsRoot } = require("../config/paths");

const attachmentController = {
  getAttachment: (req, res) => {
    const { directory, filename } = req.params;

    // Security: Prevent directory traversal
    const safeDirectory = path.normalize(directory).replace(/^(\.\.[\/\\])+/, "");
    const safeFilename = path.normalize(filename).replace(/^(\.\.[\/\\])+/, "");

    const filePath = path.resolve(attachmentsRoot, safeDirectory, safeFilename);

    // Ensure the resolved path is strictly inside the attachments root.
    // Comparing with a trailing separator prevents sibling-directory escapes
    // (e.g. /attachments-evil matching a bare startsWith check).
    if (!filePath.startsWith(attachmentsRoot + path.sep)) {
      return res.status(403).json({ error: "Access denied" });
    }

    res.attachment(path.basename(safeFilename));
    res.setHeader("Content-Type", mime.lookup(safeFilename) || "application/octet-stream");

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
