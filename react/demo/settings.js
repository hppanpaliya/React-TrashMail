import fixtures from "./settings-fixtures.json" with { type: "json" };
import { mailboxRole } from "./mail";
import { isPrivateMailbox } from "../src/utils/routes";

const day = 86_400_000;
const timeFromNow = (days = 0) => new Date(Date.now() + days * day).toISOString();
const response = (data, status = 200) => ({ data: structuredClone(data), headers: {}, status });
const fail = (error, status = 400) => {
  throw Object.assign(new Error(error), { response: { status, data: { error } } });
};
const id = () => crypto.randomUUID();
let grants = fixtures.grants.map(grant => ({ ...grant, expiresAt: timeFromNow(30) }));
let passkeys = fixtures.passkeys.map(key => ({ ...key, createdAt: timeFromNow(-3) }));
let sso = { linked: true, linkedAt: timeFromNow(-5), stale: false };
let rules = fixtures.rules;
let application = null;
const testMessages = new Map([[fixtures.testMessage.id, { ...fixtures.testMessage, date: timeFromNow(-1), expiresAt: timeFromNow(6) }]]);
const imap = new Map();
const push = new Map();
const lastAttemptAt = timeFromNow(-0.25);
const webhooks = new Map([["studio@demo.example", {
  ...fixtures.webhook,
  lastAttemptAt,
  deliveryHistory: [{ at: lastAttemptAt, kind: "email", status: "failed", attempts: 3, eventId: "demo-event", replayAvailable: true }],
}]]);

function rulesRequest(method, key, action, body, mailboxes) {
  if (method === "get") return response(key === "application" ? application?.summary ?? null : rules);
  if (key === "application") {
    if (application?.summary.batchId !== action) fail("That bulk change is unavailable.", 404);
    const { summary, addedIds } = application;
    application = null;
    if (method !== "delete") return response(null, 204);
    let removed = 0;
    for (const message of mailboxes.get(summary.emailId) || []) {
      if (addedIds.has(message._id) && message.labels?.includes(summary.label)) {
        message.labels = message.labels.filter(label => label !== summary.label);
        removed += 1;
      }
    }
    return response({ removed });
  }
  if (method === "patch" || method === "delete") {
    rules = method === "patch"
      ? rules.map(rule => rule._id === key ? { ...rule, enabled: Boolean(body.enabled) } : rule)
      : rules.filter(rule => rule._id !== key);
    return response(rules);
  }
  if (method !== "post") return undefined;
  const draft = action === "apply" ? rules.find(rule => rule._id === key) : {
    emailId: body.emailId.trim().toLowerCase(), label: body.label.trim(), sender: body.sender.trim(), subject: body.subject.trim(),
  };
  if (!draft) fail("That rule is unavailable.", 404);
  const { emailId, label, sender, subject } = draft;
  if (!label || (!sender && !subject)) fail("Enter a label and either sender or subject text.");
  if (!mailboxRole(emailId)) fail("Choose a sample inbox address shown in the demo.");
  if (!key) {
    rules = [{ ...draft, _id: id(), enabled: true }, ...rules];
    return response(rules, 201);
  }
  const recent = (mailboxes.get(emailId) || []).slice(0, 100);
  const matches = recent.filter(message =>
    (message.from?.text ?? "").toLowerCase().includes(sender.toLowerCase()) &&
    (message.subject ?? "").toLowerCase().includes(subject.toLowerCase())
  );
  if (key === "preview") return response({
    scanned: recent.length, matched: matches.length,
    samples: matches.slice(0, 5).map(message => ({ id: message._id, sender: message.from?.text, subject: message.subject })),
  });
  if (application) fail("Undo or keep the previous bulk changes first.", 409);
  const addedIds = new Set();
  for (const message of matches) {
    if (message.labels?.length >= 10 || message.labels?.some(existing => existing.toLowerCase() === label.toLowerCase())) continue;
    message.labels = [...(message.labels || []), label];
    addedIds.add(message._id);
  }
  if (addedIds.size) application = { summary: { batchId: id(), emailId, label }, addedIds };
  return response({ added: addedIds.size, application: application?.summary ?? null });
}

function readHeaders(source) {
  const blankLine = source.indexOf("\n\n");
  const headerText = blankLine < 0 ? source : source.slice(0, blankLine);
  const headers = new Map();
  for (const line of headerText.replace(/\n[ \t]+/g, " ").split("\n")) {
    const match = line.match(/^([\w-]+):\s*(.*)$/);
    if (match) headers.set(match[1].toLowerCase(), match[2]);
  }
  return { headers, content: blankLine < 0 ? "" : source.slice(blankLine + 2) };
}

function decodeBody(content, encoding, charset) {
  try {
    if (encoding === "base64") return new TextDecoder(charset).decode(Uint8Array.from(atob(content), char => char.charCodeAt(0)));
    if (encoding === "quoted-printable") {
      const bytes = new TextEncoder().encode(content.replace(/=\n/g, ""));
      const decoded = [];
      for (let i = 0; i < bytes.length; i += 1) {
        const hex = String.fromCharCode(bytes[i + 1], bytes[i + 2]);
        if (bytes[i] === 61 && /^[\da-f]{2}$/i.test(hex)) {
          decoded.push(Number.parseInt(hex, 16));
          i += 2;
        } else decoded.push(bytes[i]);
      }
      return new TextDecoder(charset).decode(Uint8Array.from(decoded));
    }
  } catch {
    fail("Could not decode this .eml file.", 422);
  }
  return content;
}

const contentParameter = (header, name) => {
  const parts = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]+)"|([^;\\s]+))`, "i").exec(header);
  return parts?.[1] ?? parts?.[2];
};

function parseEml(raw) {
  const root = readHeaders(raw.replace(/\r\n?/g, "\n"));
  const preview = { attachmentCount: 0, attachmentNames: [] };
  for (const field of ["subject", "from", "to"]) preview[field] = root.headers.get(field)?.slice(0, 1000);
  const date = Date.parse(root.headers.get("date"));
  if (Number.isFinite(date)) preview.date = new Date(date).toISOString();
  // shortcut: common text/HTML MIME previews, use the server parser for full RFC support and inline attachments.
  function readPart({ headers, content }, depth) {
    if (depth > 12) fail("This .eml file has too many nested parts.", 422);
    const type = headers.get("content-type") || "text/plain";
    const disposition = headers.get("content-disposition") || "";
    const format = type.split(";")[0].trim().toLowerCase();
    const filename = contentParameter(disposition, "filename") ?? contentParameter(type, "name");
    if (filename || /^attachment\b/i.test(disposition)) {
      preview.attachmentCount += 1;
      if (filename && preview.attachmentNames.length < 50) preview.attachmentNames.push(filename);
    } else if (format.startsWith("multipart/")) {
      const boundary = contentParameter(type, "boundary");
      if (!boundary) return;
      const marker = `--${boundary}`;
      let part;
      for (const line of content.split("\n")) {
        if (line.trimEnd() === marker || line.trimEnd() === `${marker}--`) {
          if (part) readPart(readHeaders(part.join("\n")), depth + 1);
          if (line.trimEnd() === `${marker}--`) break;
          part = [];
        } else part?.push(line);
      }
    } else if (format === "text/plain" || format === "text/html") {
      const text = decodeBody(content, headers.get("content-transfer-encoding")?.toLowerCase(), contentParameter(type, "charset") || "utf-8");
      if (format === "text/plain") preview.text ??= text;
      else if (!preview.html) {
        const template = document.createElement("template");
        template.innerHTML = text;
        for (const element of template.content.querySelectorAll("script, meta, base, form, iframe, object, embed, svg, math")) element.remove();
        for (const element of template.content.querySelectorAll("[href], [xlink\\:href]")) {
          element.removeAttribute("href");
          element.removeAttribute("xlink:href");
        }
        preview.html = template.innerHTML;
      }
    }
  }
  readPart(root, 0);
  if (!preview.subject && !preview.from && !preview.to && !preview.text && !preview.html && !preview.attachmentCount) {
    fail("The .eml file did not contain a message.", 422);
  }
  return preview;
}

async function emlRequest(method, key, messageId, file, signal) {
  if (method === "post") {
    if (!file?.size || file.size > 1024 * 1024) fail("Choose a non-empty .eml file up to 1 MB.");
    const raw = await file.text();
    signal?.throwIfAborted();
    const preview = parseEml(raw);
    if (!key) return response(preview);
    for (const { original, ...saved } of testMessages.values()) {
      if (original === raw) return response(saved);
    }
    if (testMessages.size >= 10) fail("Your test inbox is full. Delete a saved message first.", 409);
    const saved = { ...preview, id: id(), expiresAt: timeFromNow(7) };
    testMessages.set(saved.id, { ...saved, original: raw });
    return response(saved, 201);
  }
  if (key !== "test-inbox") return undefined;
  if (!messageId) return response(Array.from(testMessages.values(), ({ id, subject, from, expiresAt }) => ({ id, subject, from, expiresAt })).reverse());
  const message = testMessages.get(messageId);
  if (!message) fail("That test message is unavailable.", 404);
  if (method === "delete") {
    testMessages.delete(messageId);
    return response(null, 204);
  }
  const { original, ...saved } = message;
  return response(saved);
}

function webhookRequest(method, key, action, eventId, body) {
  if (mailboxRole(key) !== "owner") fail("Mailbox unavailable.", 404);
  const existing = webhooks.get(key);
  if (method === "put") {
    const next = { ...existing, url: body.url, enabled: body.enabled, hasSecret: Boolean(body.secret) || (existing?.hasSecret ?? false) };
    webhooks.set(key, next);
    return response(next);
  }
  if (!existing) fail("Webhook unavailable.", 404);
  if (method === "get") return response(existing);
  if (method === "delete") {
    webhooks.delete(key);
    return response(null, 204);
  }
  if (action === "replay" && !existing.deliveryHistory?.some(entry => entry.eventId === eventId && entry.replayAvailable)) {
    fail("The delivery is unavailable.", 404);
  }
  const at = timeFromNow();
  webhooks.set(key, { ...existing, lastAttemptAt: at, lastStatus: "success", lastDeliveryKind: action, lastAttempts: 1,
    deliveryHistory: [{ at, kind: action, status: "success", attempts: 1 }, ...(existing.deliveryHistory || [])].slice(0, 10),
  });
  return response({ ok: true });
}

export async function settingsRequest(method, path, body, options = {}, mailboxes) {
  options.signal?.throwIfAborted();
  const [, prefix, resource, rawKey, action, item] = path.split("/");
  if (prefix !== "api") return undefined;
  const key = rawKey ? decodeURIComponent(rawKey) : undefined;
  if (resource === "integrations") {
    if (key === "config" && method === "get") return response(fixtures.integrationConfig);
    if (key === "grants") {
      if (method === "get") return response(grants);
      if (method === "post") {
        const emailId = body.emailId.trim().toLowerCase();
        if (!mailboxRole(emailId)) fail("Choose a sample inbox address shown in the demo.");
        const grant = { id: id(), kind: "rest", name: body.name?.trim() || "Demo API key", emailId, expiresAt: timeFromNow(30) };
        grants = [grant, ...grants];
        return response({ ...grant, token: `demo-key-${grant.id}` }, 201);
      }
      grants = grants.filter(grant => grant.id !== action);
      return response(null, 204);
    }
  }
  if (resource === "auth" && ["passkeys", "sso"].includes(key) && action === "config") return response({ enabled: true });
  if (resource === "auth" && key === "passkeys") {
    if (method === "get") return response(passkeys);
    if (method === "post" && action === "enroll" && item === "verify") {
      passkeys = [{ id: id(), name: body.name.trim() || "Demo passkey", createdAt: timeFromNow() }, ...passkeys];
      return response(passkeys, 201);
    }
    if (method === "delete") {
      passkeys = passkeys.filter(passkey => passkey.id !== action);
      return response(passkeys);
    }
  }
  if (resource === "auth" && key === "sso" && action === "link") {
    if (method === "post" && item === "start") sso = { linked: true, linkedAt: timeFromNow(), stale: false };
    if (method === "delete") sso = { linked: false, stale: false };
    return response(sso);
  }
  if (resource === "private-mailboxes" && action === "imap") {
    if (!isPrivateMailbox(key) || mailboxRole(key) !== "owner") fail("Mailbox unavailable.", 404);
    if (method === "get") return response(imap.get(key) ?? null);
    if (method === "put") {
      const credential = { username: `demo-imap-${id()}`, expiresAt: timeFromNow(30) };
      imap.set(key, credential);
      return response({ ...credential, password: `demo-imap-${id()}` }, 201);
    }
    imap.delete(key);
    return response(null, 204);
  }
  if (resource === "message-rules") return rulesRequest(method, key, action, body, mailboxes);
  if (resource === "eml-preview") return emlRequest(method, key, action, body, options.signal);
  if (resource === "webhooks") return webhookRequest(method, key, action, item, body);
  if (resource === "push" && method === "post") {
    if (mailboxRole(key) !== "owner") fail("Mailbox unavailable.", 404);
    if (action === "enable" || action === "disable") push.set(key, action === "enable");
    if (action === "test" && !push.get(key)) fail("Turn on notifications to test this device.", 404);
    return response({ publicKey: "demo-push", subscribed: push.get(key) ?? false });
  }
  return undefined;
}
