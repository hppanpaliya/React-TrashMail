import fixtures from "./fixtures.json";
import { adminInboxes } from "./admin";
import { isPrivateMailbox } from "../src/utils/routes";
import sampleFeed from "./sample-feed.xml?url&no-inline";
import sampleImage from "./workshop-swatches.png?inline";

const now = Date.now();
const day = 86_400_000;
export const mailboxes = new Map();
const attachments = new Map();
const privateMailboxes = new Map();
const pins = new Map([[fixtures.inboxes[0].address, { address: fixtures.inboxes[0].address, name: "Studio" }]]);
const access = new Map();
const demoReaders = ["samdemo", "alexdemo"];
const demoCode = "DEMO12345678901234567890";
const domains = ["demo.example", "team.demo.example"];
const sampleImageBase64 = sampleImage.split(",")[1];
const sampleImageBytes = Uint8Array.from(atob(sampleImageBase64), char => char.charCodeAt(0));

for (const { address, messages = [], role, expiresInDays } of [...fixtures.inboxes, ...adminInboxes]) {
  if (role) {
    privateMailboxes.set(address, {
      address, role, expiresAt: expiresInDays ? new Date(now + expiresInDays * day).toISOString() : null,
      readers: [],
      forwarding: role === "owner" ? { address: "mira@paperstreet.example", lastStatus: "Demo verified" } : null,
    });
  }
  mailboxes.set(address, messages.map((message) => {
    const { sender, senderAddress, receivedHoursAgo, html, visibleTo = [address], attachments: files = [], ...mail } = message;
    const date = new Date(now - receivedHoursAgo * 3_600_000).toISOString();
    const from = { text: `${sender} <${senderAddress}>`, value: [{ name: sender, address: senderAddress }] };
    const to = visibleTo.length ? { text: visibleTo.join(", "), value: visibleTo.map(address => ({ address })) } : undefined;
    const template = document.createElement("template");
    template.innerHTML = html || "";
    // Keep sample markup navigationally inert in the reader.
    template.content.querySelectorAll("[href], meta").forEach((element) => {
      if (element.localName === "meta") element.remove();
      else element.removeAttribute("href");
    });
    const remote = template.content.querySelector('img[src="https://images.paperstreet.example/workshop-swatches.png"]');
    remote?.removeAttribute("src");
    for (const image of template.content.querySelectorAll('img[src^="cid:"]')) {
      if (image.getAttribute("src") === "cid:workshop-swatches@paperstreet.example") image.src = sampleImage;
      else image.removeAttribute("src");
    }
    const displayHtml = template.innerHTML;
    if (remote) remote.src = sampleImage;
    return {
      ...mail,
      emailId: address,
      date,
      from,
      to,
      html: displayHtml,
      demoImageHtml: remote ? template.innerHTML : undefined,
      htmlOriginal: html,
      headerLines: [
        { line: "From: " + from.text },
        ...(to ? [{ line: "To: " + to.text }] : []),
        { line: "Subject: " + message.subject },
        { line: "Date: " + new Date(date).toUTCString() },
      ],
      attachments: files.map(({ content, demoSampleImage, ...file }) => {
        const directory = address + ":" + message._id;
        const blob = new Blob([demoSampleImage ? sampleImageBytes : content], { type: file.contentType });
        const mimeBody = demoSampleImage ? sampleImageBase64.match(/.{1,76}/g).join("\r\n") : content;
        const encoding = demoSampleImage ? "base64" : "8bit";
        attachments.set(`/api/attachment/${encodeURIComponent(directory)}/${encodeURIComponent(file.filename)}`, { blob, mimeBody, encoding, address, id: message._id });
        return { ...file, directory, size: blob.size };
      }),
    };
  }));
}

function list(messages, params) {
  const { page = 1, limit = 50, search = "", filter, label, sortBy, sortOrder } = params;
  const query = search.toLowerCase();
  const rows = messages.filter(message =>
    (filter !== "read" || message.readStatus === true) &&
    (filter !== "unread" || message.readStatus !== true) &&
    (!label || message.labels?.some(item => item.toLowerCase() === label.toLowerCase())) &&
    [message.from.text, message.subject, message.text, message.emailId, message.to?.text]
      .some(value => value?.toLowerCase().includes(query))
  );
  const sortValue = message => sortBy === "from" ? message.from.text : message[sortBy] || message.date;
  const direction = sortOrder === "asc" ? 1 : -1;
  rows.sort((a, b) => direction * sortValue(a).localeCompare(sortValue(b)) || b.date.localeCompare(a.date));
  return {
    data: rows.slice((page - 1) * limit, page * limit),
    headers: { "x-total-count": rows.length, "x-total-pages": Math.ceil(rows.length / limit) },
  };
}

const response = (data = null, headers = {}) => ({ data, headers });
const fail = (status, message) => {
  throw Object.assign(new Error(message), { response: { status, data: { message, error: message } } });
};

export function mailboxRole(address) {
  if (isPrivateMailbox(address)) {
    const mailbox = privateMailboxes.get(address);
    return mailbox && (!mailbox.expiresAt || Date.parse(mailbox.expiresAt) > Date.now()) ? mailbox.role : undefined;
  }
  if (address && (mailboxes.has(address) || /^[^\s@]+@(?:team\.)?demo\.example$/.test(address))) return "owner";
}

function requireMailbox(address, ownerOnly = false) {
  const role = mailboxRole(address);
  if (!role || (ownerOnly && role !== "owner")) fail(404, "Mailbox unavailable.");
  return role;
}

function rawMessage(message) {
  const headers = [...message.headerLines.map(({ line }) => line), "MIME-Version: 1.0"];
  const textPart = (type, text) => [`Content-Type: text/${type}; charset=UTF-8`, "Content-Transfer-Encoding: 8bit", "", text];
  let body = textPart("plain", message.text || "");
  if (message.htmlOriginal) {
    const alt = `demo-alt-${message._id}`;
    body = [
      `Content-Type: multipart/alternative; boundary="${alt}"`, "",
      `--${alt}`, ...body, `--${alt}`, ...textPart("html", message.htmlOriginal), `--${alt}--`,
    ];
  }
  if (!message.attachments.length) return [...headers, ...body].join("\r\n");

  const boundary = `demo-${message._id}`;
  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);
  const parts = [`--${boundary}`, ...body];
  for (const file of message.attachments) {
    const { mimeBody, encoding } = attachments.get(`/api/attachment/${encodeURIComponent(file.directory)}/${encodeURIComponent(file.filename)}`);
    parts.push(`--${boundary}`, `Content-Type: ${file.contentType}`, `Content-Disposition: attachment; filename="${file.filename}"`, `Content-Transfer-Encoding: ${encoding}`, "", mimeBody);
  }
  return [...headers, "", ...parts, `--${boundary}--`].join("\r\n");
}

function editPrivateMailbox(method, address, action, id, body) {
  if (!address) {
    if (method === "get") {
      return response([...privateMailboxes.values()].filter(mailbox => mailboxRole(mailbox.address))
        .map(({ address, role, expiresAt }) => ({ address, role, expiresAt })));
    }
    if (method === "post") {
      const { domain, expiresInDays = null } = body;
      if (!domains.includes(domain)) fail(400, "Choose an available domain.");
      if (expiresInDays !== null && (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)) {
        fail(400, "Expiration must be between 1 and 365 days.");
      }
      const address = `private-${crypto.randomUUID().replaceAll("-", "")}@${domain}`;
      const expiresAt = expiresInDays ? new Date(Date.now() + expiresInDays * day).toISOString() : null;
      privateMailboxes.set(address, { address, role: "owner", expiresAt, readers: [], forwarding: null });
      mailboxes.set(address, []);
      return response({ address, role: "owner", expiresAt });
    }
  }
  requireMailbox(address, Boolean(action));
  const mailbox = privateMailboxes.get(address);
  if (!mailbox) fail(404, "Mailbox unavailable.");
  const { role, expiresAt, readers, forwarding = null, pending = null } = mailbox;
  if (!action && method === "get") return response({ address, role, expiresAt, readers: role === "owner" ? readers : undefined });
  if (action === "readers") {
    if (method === "put") {
      const username = body.username?.trim().toLowerCase();
      if (!demoReaders.includes(username)) fail(404, "Try the sample reader samdemo or alexdemo.");
      if (!readers.some(reader => reader.id === username)) mailbox.readers = [...readers, { id: username, username }];
      return response();
    }
    if (method === "delete") {
      mailbox.readers = readers.filter(reader => reader.id !== id);
      return response();
    }
  }
  if (action === "forwarding") {
    if (method === "get") return response({ configured: true, forwarding, pending });
    if (method === "delete") {
      mailbox.forwarding = null;
      mailbox.pending = null;
      return response();
    }
    if (id === "request" && method === "post") {
      if (!/^[^\s@]+@[^\s@]+\.example$/.test(body.address) || domains.some(domain => body.address.endsWith("@" + domain))) {
        fail(400, "Use a fictional external address ending in .example.");
      }
      mailbox.pending = { address: body.address, expiresAt: new Date(Date.now() + 600_000).toISOString(), demoCode };
      return response();
    }
    if (id === "confirm" && method === "post") {
      if (!pending || Date.parse(pending.expiresAt) <= Date.now() || body.code !== demoCode) fail(400, "Enter the current sample code.");
      mailbox.forwarding = { address: pending.address, lastStatus: "Demo verified" };
      mailbox.pending = null;
      return response();
    }
  }
}

function inboxAccess(method, address, action, id, body) {
  requireMailbox(address, action !== "messages");
  if (action === "messages" && method === "get") {
    const messages = mailboxes.get(address) || [];
    if (!id) return response(list(messages, { limit: 25 }).data);
    const message = messages.find(message => message._id === id);
    if (!message) fail(404, "Message unavailable.");
    return response(message);
  }
  const grants = (access.get(address) || []).filter(grant => Date.parse(grant.expiresAt) > Date.now());
  if (method === "get") return response(grants.map(({ id, kind, expiresAt }) => ({ id, kind, expiresAt })));
  if (method === "delete") {
    access.set(address, grants.filter(grant => grant.id !== action));
    return response();
  }
  if (method === "post" && ["pairing", "rss"].includes(body.kind)) {
    const id = crypto.randomUUID();
    const kind = body.kind;
    const expiresAt = new Date(Date.now() + (kind === "pairing" ? 600_000 : 30 * day)).toISOString();
    // shortcut: RSS uses a fixed sample file, generate grant-scoped feeds if the demo adds an RSS reader.
    const grant = kind === "pairing"
      ? { id, kind, expiresAt, code: id, pairingPath: `/watch/pair/${id}` }
      : { id, kind, expiresAt, feedPath: sampleFeed };
    access.set(address, [grant, ...grants]);
    return response(grant);
  }
}

export async function mailRequest(method, path, body = {}, { params = {}, signal } = {}) {
  signal?.throwIfAborted();
  const [, , endpoint, key, id, action] = path.split("/");
  const address = key && decodeURIComponent(key).toLowerCase();

  if (endpoint === "demo-watch-pair" && ["get", "post"].includes(method)) {
    for (const [address, grants] of access) {
      const pairing = grants.find(grant => grant.code === key && Date.parse(grant.expiresAt) > Date.now());
      if (!pairing) continue;
      requireMailbox(address, true);
      if (method === "post") {
        access.set(address, grants.map(grant => grant.id === pairing.id
          ? { id: grant.id, kind: "watch", expiresAt: new Date(Date.now() + 30 * day).toISOString() }
          : grant));
      }
      return response({ address });
    }
    fail(404, "Sample pairing code unavailable.");
  }
  if (endpoint === "private-mailboxes" && id !== "imap") return editPrivateMailbox(method, address, id, action, body);
  if (endpoint === "inbox-access") return inboxAccess(method, address, id, action, body);
  if (endpoint === "pinned-inboxes") {
    if (address && method === "put") {
      requireMailbox(address);
      pins.set(address, { address, name: body.name?.trim().slice(0, 60) || "" });
    }
    if (address && method === "delete") pins.delete(address);
    return response([...pins.values()]);
  }
  if (endpoint === "all-emails" && method === "get") {
    return list([...mailboxes.entries()].filter(([address]) => mailboxRole(address))
      .flatMap(([address, messages]) => messages.map(message => ({ ...message, mailboxRole: mailboxRole(address) }))), params);
  }
  if (endpoint === "attachment" && method === "get") {
    const file = attachments.get(path);
    if (!file) fail(404, "Attachment unavailable.");
    requireMailbox(file.address);
    if (!mailboxes.get(file.address)?.some(message => message._id === file.id)) fail(404, "Attachment unavailable.");
    return response(file.blob);
  }
  if (!["emails-list", "emails", "email"].includes(endpoint)) return;
  const role = requireMailbox(address, (method === "delete" && action !== "labels") || action === "reply");
  const headers = { "x-mailbox-role": isPrivateMailbox(address) ? role : "" };
  const messages = mailboxes.get(address) || [];
  if (endpoint === "emails-list" && method === "get") {
    if (id === "unread-count") return response({ count: messages.filter(message => !message.readStatus).length }, headers);
    const result = list(messages, params);
    return response(result.data, { ...headers, ...result.headers });
  }
  if (endpoint === "emails") {
    if (id === "export" && ["get", "post"].includes(method)) {
      if (method === "post" && (!Array.isArray(body.ids) || body.ids.length > 25)) fail(400, "Select up to 25 sample messages.");
      const rows = list(method === "post" ? messages.filter(message => body.ids.includes(message._id)) : messages, { limit: 25 }).data;
      if (!rows.length) fail(404, "No sample emails available for export.");
      const records = rows.map(message => {
        const [weekday, date, month, year, time] = new Date(message.date).toUTCString().replace(",", "").split(" ");
        return `From MAILER-DAEMON ${weekday} ${month} ${String(Number(date)).padStart(2, " ")} ${time} ${year}\n${rawMessage(message)
          .replaceAll("\r\n", "\n").replace(/(^|\n)(>*From )/g, "$1>$2")}\n\n`;
      });
      return response(new Blob(records, { type: "application/mbox" }), {
        "content-disposition": 'attachment; filename="sample-inbox.mbox"',
        "x-exported-messages": rows.length,
        "x-skipped-messages": 0,
      });
    }
    if (!id && method === "delete") {
      mailboxes.set(address, []);
      return response({ deletedCount: messages.length });
    }
  }
  if (endpoint !== "email" || !id) return;
  const message = messages.find(message => message._id === id);
  if (!action && method === "get") {
    if (!message) return response([], headers);
    message.readStatus = true;
    const forwarding = privateMailboxes.get(address)?.forwarding?.address;
    const replyRecipient = role === "owner" && !message.replyStatus && message.replyEligible &&
      message.from.value[0].address === forwarding ? forwarding : undefined;
    return response([{ ...message, replyRecipient }], headers);
  }
  if (!message) fail(404, "Message unavailable.");
  if (!action && method === "delete") {
    mailboxes.set(address, messages.filter(item => item._id !== id));
    return response();
  }
  if (action === "raw" && method === "get") return response(new Blob([rawMessage(message)], { type: "message/rfc822" }));
  if (action === "labels" && ["post", "delete"].includes(method)) {
    const label = body.label?.trim();
    if (!label || label.length > 40) fail(400, "Enter a label with 1–40 characters.");
    const labels = message.labels || [];
    const same = existing => existing.toLowerCase() === label.toLowerCase();
    if (method === "delete") message.labels = labels.filter(name => !same(name));
    else if (!labels.some(same)) {
      if (labels.length >= 10) fail(400, "A message supports up to 10 labels.");
      message.labels = [...labels, label];
    }
    return response(message.labels || labels);
  }
  if (action === "reply" && method === "post") {
    const recipient = privateMailboxes.get(address)?.forwarding?.address;
    if (!body.text?.trim() || body.text.length > 4000 || !message.replyEligible || recipient !== message.from.value[0].address) {
      fail(400, "This sample reply is unavailable.");
    }
    if (message.replyStatus) fail(409, "A sample reply was already recorded.");
    message.replyStatus = "accepted";
    return response();
  }
}
