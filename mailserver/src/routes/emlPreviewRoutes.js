const express = require("express");
const rateLimit = require("express-rate-limit");
const { simpleParser } = require("mailparser");
const { authMiddleware } = require("../middleware/authMiddleware");
const { sanitizeEmailHTML } = require("../utils/sanitizer");

const router = express.Router();
const upload = express.raw({ type: "message/rfc822", limit: "1mb", inflate: false });
const limitPreviews = rateLimit({ windowMs: 60_000, limit: 10 });

router.post("/", authMiddleware, limitPreviews, (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (!req.is("message/rfc822")) return res.status(415).json({ error: "Upload an .eml file." });
  upload(req, res, (error) => {
    if (!error) return next();
    const status = error.status === 413 || error.status === 415 ? error.status : 400;
    return res.status(status).json({ error: status === 413 ? "Choose an .eml file up to 1 MB." : "Could not read the .eml upload." });
  });
}, async (req, res) => {
  if (!req.body?.length) return res.status(400).json({ error: "Choose a non-empty .eml file." });
  try {
    const message = await simpleParser(req.body, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
    const { subject, from, to, date, html, text, attachments } = message;
    if (!subject && !from && !to && !html && !text && !attachments.length) {
      return res.status(422).json({ error: "The .eml file did not contain a message." });
    }
    return res.json({
      subject: subject?.slice(0, 500),
      from: from?.text?.slice(0, 1000),
      to: (Array.isArray(to) ? to.map((entry) => entry.text).join(", ") : to?.text)?.slice(0, 1000),
      date,
      html: sanitizeEmailHTML(html),
      text,
      attachmentCount: attachments.length,
    });
  } catch {
    return res.status(422).json({ error: "Could not parse this .eml file." });
  }
});

module.exports = router;
