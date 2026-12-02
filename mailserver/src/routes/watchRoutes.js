const express = require("express");
const rateLimit = require("express-rate-limit");
const { ObjectId } = require("mongodb");
const sanitizeHtml = require("sanitize-html");
const validator = require("validator");
const { getDB } = require("../db");
const { authMiddleware } = require("../middleware/authMiddleware");
const { canAccessEmailDomain, emailAccessLimit } = require("../middleware/validationMiddleware");
const { createGrant, listGrants, revokeGrant, findGrant, exchangePairingCode } = require("../services/inboxAccessService");
const { requireMailboxAccess } = require("../services/privateMailboxService");
const own = requireMailboxAccess("owner");
const read = requireMailboxAccess();
const { getEffectiveRetentionDays } = require("../services/settingsService");

const watchRouter = express.Router();
const inboxAccessRouter = express.Router();
const WATCH_COOKIE = "trashmail_watch";
const WATCH_PAGE_SIZE = 10;
const CODE_DIGITS = /(?<!\d)(?<!\d[.,-])\d{4,8}(?!\d|[.,-]\d)/g;
const watchPath = (emailId) => `/watch/${encodeURIComponent(emailId)}`;
const escape = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const xml = (value) => escape(String(value).replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, ""));
const subject = (message) => message.subject || "No subject";
const sender = (message) => message.from?.text || "Unknown sender";
const messageDate = (message) => (Number.isFinite(new Date(message.date).getTime()) && message.date ? new Date(message.date) : null);
const listProjection = { subject: 1, "from.text": 1, date: 1, readStatus: 1 };

function privateResponse(req, res, next) {
  res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" });
  next();
}

function sameOriginForm(req, res, next) {
  const origin = req.get("origin");
  const fetchSite = req.get("sec-fetch-site");
  // Browsers can send Origin: null for same-origin POSTs under no-referrer.
  const sameOrigin = origin === `${req.protocol}://${req.get("host")}` || (origin === "null" && fetchSite === "same-origin");
  if ((fetchSite && fetchSite !== "same-origin") || (origin && !sameOrigin)) {
    return page(res, "Pair a watch", "<p>Open the pairing form on this site and try again.</p>", 403);
  }
  next();
}

function page(res, title, content, status = 200) {
  return res.status(status).type("html").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} · TrashMail</title><style>
:root{color-scheme:dark;font:15px system-ui,sans-serif;background:#11151b;color:#eff3f8}
body{margin:0 auto;padding:0 10px 14px;max-width:30rem;overflow-wrap:anywhere}
h1{font-size:1.15rem;margin:.6em 0}p{margin:.6em 0}small,time{color:#b4bdca}
a{color:#9ccaff}a,button,input{font:inherit}a:focus-visible,button:focus-visible,input:focus-visible{outline:2px solid #9ccaff}
nav{display:flex;justify-content:space-between;gap:8px;border-bottom:1px solid #39414d}
nav a,.row{display:flex;align-items:center;min-height:44px}.row{border-bottom:1px solid #39414d;display:block;padding:5px 0}
.row span,.row small{display:block}.read span{font-weight:normal}.new span{font-weight:bold}
input,button{box-sizing:border-box;min-height:44px;width:100%;margin:4px 0;border-radius:6px;padding:6px}
.body{white-space:pre-wrap}.code{display:inline-block;font:bold 1.55rem monospace;letter-spacing:.12em;color:#9ccaff}
</style></head><body><main>${content}</main></body></html>`);
}

function pairingPage(res, notice = "", status = 200, pairedMailbox) {
  return page(res, "Watch inbox", `<h1>TrashMail Watch</h1>
${pairedMailbox ? `<a class="row" href="${watchPath(pairedMailbox)}">${escape(pairedMailbox)}</a>` : ""}
${notice ? `<p role="alert">${escape(notice)}</p>` : ""}
<p>On your phone, open the inbox and choose Watch &amp; RSS to get a pairing code.</p>
<form method="post" action="/watch/pair"><label for="code">Pairing code</label>
<input id="code" name="code" type="text" autocapitalize="none" autocomplete="off" spellcheck="false" maxlength="16" required>
<button type="submit">Pair watch</button></form>`, status);
}

function likelyCode(text) {
  if (typeof text !== "string") return "";
  for (const match of text.matchAll(CODE_DIGITS)) {
    if (nearCodeKeyword(text, match.index, match[0].length)) return match[0];
  }
  return "";
}

function nearCodeKeyword(text, index, length) {
  const nearby = text.slice(Math.max(0, index - 48), index + length + 24);
  return /\b(?:code|otp|pin|passcode|password|verification|verify|2fa|token|confirm)\b/i.test(nearby);
}

const watchToken = (req) => req.get("cookie")?.match(/(?:^|;\s*)trashmail_watch=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1];

async function retainedMailbox(emailId) {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - await getEffectiveRetentionDays());
  return { emailId, date: { $not: { $lt: cutoff } } };
}

async function latestEmails(emailId, limit, skip = 0) {
  return getDB().collection("emails").find(await retainedMailbox(emailId), { projection: listProjection }).sort({ date: -1, _id: -1 }).skip(skip).limit(limit).toArray();
}

async function findWatchMessage(emailId, id) {
  if (!ObjectId.isValid(id)) return null;
  return getDB().collection("emails").findOne(
    { ...await retainedMailbox(emailId), _id: new ObjectId(id) },
    { projection: { ...listProjection, text: 1, html: 1 } }
  );
}

function watchMessageText(message) {
  const text = typeof message.text === "string" ? message.text.trim() : "";
  if (text) return text.slice(0, 12_000);
  if (typeof message.html !== "string") return "";
  const plainText = sanitizeHtml(message.html.slice(0, 48_000), { allowedTags: [], allowedAttributes: {} });
  return validator.unescape(plainText).trim().slice(0, 12_000);
}

watchRouter.use(privateResponse, rateLimit({ windowMs: 60_000, limit: 120 }));
watchRouter.use((req, res, next) => {
  res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  next();
});
watchRouter.get("/", async (req, res) => {
  const grant = await findGrant("watch", watchToken(req));
  return pairingPage(res, "", 200, grant?.emailId);
});

watchRouter.get("/pair/:code", (req, res) => {
  const { code } = req.params;
  if (!/^[A-Za-z0-9_-]{16}$/.test(code)) return pairingPage(res, "This pairing link is invalid.", 400);
  return page(res, "Pair a watch", `<h1>Pair this watch</h1>
<p>Allow this browser to read the inbox that created this link.</p>
<form method="post" action="/watch/pair"><input type="hidden" name="code" value="${code}">
<button type="submit">Pair watch</button></form>`);
});

watchRouter.post("/pair", sameOriginForm, rateLimit({ windowMs: 60_000, limit: 10 }), express.urlencoded({ extended: false, limit: "2kb" }), async (req, res) => {
  const code = req.body?.code;
  const grant = await exchangePairingCode(typeof code === "string" ? code.trim() : null);
  if (!grant) return pairingPage(res, "That pairing code is invalid or expired. Create a new code from the inbox.", 400);
  res.cookie(WATCH_COOKIE, grant.secret, {
    path: "/watch",
    httpOnly: true,
    secure: req.secure || process.env.FORCE_HTTPS === "true",
    sameSite: "strict",
    expires: grant.expiresAt,
  });
  return res.redirect(303, watchPath(grant.emailId));
});

watchRouter.get("/feed/:secret", async (req, res) => {
  const grant = await findGrant("rss", req.params.secret);
  if (!grant) return res.status(404).type("text").send("Feed unavailable");

  const messages = await latestEmails(grant.emailId, 50);
  const title = `TrashMail · ${grant.emailId}`;
  const origin = `${req.secure ? "https" : "http"}://${req.get("host")}`;
  const link = `${origin}${watchPath(grant.emailId)}`;
  const items = messages.map((message) => {
    const date = messageDate(message);
    const title = String(subject(message)).replace(CODE_DIGITS, (digits, index, text) => {
      return nearCodeKeyword(text, index, digits.length) ? "[code hidden]" : digits;
    });
    return `<item><title>${xml(title)}</title><dc:creator>${xml(sender(message))}</dc:creator><guid isPermaLink="false">${message._id}</guid>${date ? `<pubDate>${date.toUTCString()}</pubDate>` : ""}</item>`;
  }).join("\n");
  return res.type("application/rss+xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>${xml(title)}</title><link>${xml(link)}</link><description>Recent mail in this TrashMail inbox</description>${items}</channel></rss>`);
});

watchRouter.get(["/:emailId", "/:emailId/:id"], async (req, res) => {
  const { id } = req.params;
  const emailId = req.params.emailId.toLowerCase();
  const grant = await findGrant("watch", watchToken(req), emailId);
  if (!grant) return pairingPage(res, "Pair this browser to read this inbox.", 401);

  const inboxPath = watchPath(grant.emailId);
  const requestedPage = Number(req.query.page);
  const pageNumber = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 10_000) : 1;
  const pageQuery = (page) => page === 1 ? "" : `?page=${page}`;
  if (id) {
    const nav = `<nav><a href="${inboxPath}${pageQuery(pageNumber)}">Back to inbox</a></nav>`;
    const message = await findWatchMessage(grant.emailId, id);
    if (!message) return page(res, "Message unavailable", `${nav}<p>Message unavailable.</p>`, 404);

    const text = watchMessageText(message);
    const code = likelyCode(subject(message)) || likelyCode(text);
    return page(res, subject(message), `${nav}<h1>${escape(subject(message))}</h1><p><small>${escape(sender(message))}</small></p>
${code ? `<p><small>Likely code</small><br><code class="code">${code}</code></p>` : ""}<p class="body">${escape(text) || "No text content."}</p>`);
  }

  const messages = await latestEmails(grant.emailId, WATCH_PAGE_SIZE + 1, (pageNumber - 1) * WATCH_PAGE_SIZE);
  const rows = messages.slice(0, WATCH_PAGE_SIZE).map((message) => {
    const date = messageDate(message);
    const code = likelyCode(subject(message));
    return `<a class="row ${message.readStatus ? "read" : "new"}" href="${inboxPath}/${message._id}${pageQuery(pageNumber)}">
<span>${escape(subject(message))}</span><small>${escape(sender(message))}${date ? ` · ${date.toUTCString().slice(0, 16)}` : ""}</small>${code ? `<code>${code}</code>` : ""}</a>`;
  }).join("");
  const newer = pageNumber > 1 ? `<a href="${inboxPath}${pageQuery(pageNumber - 1)}">Newer</a>` : "";
  const older = messages.length > WATCH_PAGE_SIZE && pageNumber < 10_000 ? `<a href="${inboxPath}${pageQuery(pageNumber + 1)}">Older</a>` : "";
  return page(res, grant.emailId, `<nav><a href="/watch">Watch home</a><a href="${inboxPath}${pageQuery(pageNumber)}">Refresh</a></nav>
<h1>${escape(grant.emailId)}</h1>${rows || "<p>No emails on this page.</p>"}${newer || older ? `<nav>${newer}${older}</nav>` : ""}`);
});

watchRouter.use((req, res) => page(res, "Not found", '<p>Page unavailable.</p><a href="/watch">Watch home</a>', 404));

const manage = [privateResponse, (req, res, next) => {
  if (req.query.token !== undefined) return res.status(400).json({ error: "Use an authorization header" });
  next();
}, authMiddleware, emailAccessLimit, (req, res, next) => {
  const emailId = req.params.emailId.toLowerCase();
  if (!validator.isEmail(emailId) || !canAccessEmailDomain(emailId, req.user)) {
    return res.status(400).json({ error: "Mailbox is invalid or unavailable" });
  }
  req.mailbox = emailId;
  next();
}];

inboxAccessRouter.get("/inbox-access/:emailId", manage, own, async (req, res) => {
  return res.json(await listGrants(req.user.id, req.mailbox));
});

inboxAccessRouter.post("/inbox-access/:emailId", manage, own, async (req, res) => {
  const kind = req.body?.kind;
  if (kind !== "pairing" && kind !== "rss") return res.status(400).json({ error: "Invalid access type" });

  const { secret, ...grant } = await createGrant(req.user.id, req.mailbox, kind);
  return res.status(201).json(kind === "pairing"
    ? { ...grant, code: secret, pairingPath: `/watch/pair/${secret}` }
    : { ...grant, feedPath: `/watch/feed/${secret}` });
});

inboxAccessRouter.delete("/inbox-access/:emailId/:id", manage, own, async (req, res) => {
  if (!ObjectId.isValid(req.params.id) || !await revokeGrant(req.user.id, req.mailbox, req.params.id)) return res.sendStatus(404);
  return res.sendStatus(204);
});

inboxAccessRouter.get("/inbox-access/:emailId/messages", manage, read, async (req, res) => {
  return res.json(await latestEmails(req.mailbox, WATCH_PAGE_SIZE));
});

inboxAccessRouter.get("/inbox-access/:emailId/messages/:id", manage, read, async (req, res) => {
  const message = await findWatchMessage(req.mailbox, req.params.id);
  if (!message) return res.status(404).json({ error: "Message unavailable" });
  return res.json({ subject: message.subject, from: message.from, date: message.date, text: watchMessageText(message) });
});

module.exports = { watchRouter, inboxAccessRouter };
