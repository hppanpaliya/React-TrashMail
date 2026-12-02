const express = require("express");
const rateLimit = require("express-rate-limit");
const { ObjectId } = require("mongodb");
const { simpleParser } = require("mailparser");
const { authMiddleware } = require("../middleware/authMiddleware");
const { renderEmailHTML } = require("../utils/sanitizer");
const { sanitizeAttachmentFilename } = require("../utils/filename");
const { saveTestMessage, listTestMessages, getTestMessage, deleteTestMessage } = require("../services/testInboxService");

const router = express.Router();
const upload = express.raw({ type: "message/rfc822", limit: "1mb", inflate: false });
const limitPreviews = rateLimit({ windowMs: 60_000, limit: 10 });
const owner = (req) => new ObjectId(req.user.id);

function readUpload(req, res, next) {
  if (!req.is("message/rfc822")) return res.status(415).json({ error: "Upload an .eml file." });
  upload(req, res, (error) => {
    if (!error) return next();
    const status = error.status === 413 || error.status === 415 ? error.status : 400;
    return res.status(status).json({ error: status === 413 ? "Choose an .eml file up to 1 MB." : "Could not read the .eml upload." });
  });
}

async function parseUpload(req, res, next) {
  if (!req.body?.length) return res.status(400).json({ error: "Choose a non-empty .eml file." });
  try {
    const message = await simpleParser(req.body, {
      skipHtmlToText: true, skipTextToHtml: true,
      // A saved test copy retains attachment metadata; temporary previews can render inline image bytes.
      skipImageLinks: req.route.path === "/test-inbox",
      maxInlinedImagesSize: 1024 * 1024,
    });
    const { subject, from, to, date, html, text, attachments } = message;
    if (!subject && !from && !to && !html && !text && !attachments.length) {
      return res.status(422).json({ error: "The .eml file did not contain a message." });
    }
    res.locals.preview = {
      subject: subject?.slice(0, 500),
      from: from?.text?.slice(0, 1000),
      to: (Array.isArray(to) ? to.map((entry) => entry.text).join(", ") : to?.text)?.slice(0, 1000),
      date,
      ...renderEmailHTML(html),
      text,
      attachmentCount: attachments.length,
      attachmentNames: attachments.slice(0, 50).map(({ filename }) => sanitizeAttachmentFilename(filename)),
    };
    next();
  } catch {
    return res.status(422).json({ error: "Could not parse this .eml file." });
  }
}

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
}, authMiddleware);

router.post("/", limitPreviews, readUpload, parseUpload, (_req, res) => res.json(res.locals.preview));

router.get("/test-inbox", async (req, res) => res.json(await listTestMessages(owner(req))));

router.post("/test-inbox", limitPreviews, readUpload, parseUpload, async (req, res) => {
  const { status, message } = await saveTestMessage(owner(req), req.body, res.locals.preview);
  if (status === "size") return res.status(413).json({ error: "The rendered preview is too large to save." });
  if (status === "full") return res.status(409).json({ error: "Your test inbox is full. Delete a saved message first." });
  return res.status(status === "created" ? 201 : 200).json(message);
});

router.param("id", (_req, res, next, id) => {
  if (!ObjectId.isValid(id)) return res.sendStatus(404);
  res.locals.messageId = new ObjectId(id);
  next();
});

router.get("/test-inbox/:id", async (req, res) => {
  const message = await getTestMessage(owner(req), res.locals.messageId);
  return message ? res.json(message) : res.sendStatus(404);
});

router.delete("/test-inbox/:id", async (req, res) => res.sendStatus((await deleteTestMessage(owner(req), res.locals.messageId)) ? 204 : 404));

module.exports = router;
