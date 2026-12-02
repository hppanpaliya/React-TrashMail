const { createHash } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const { once } = require("node:events");
const tls = require("node:tls");
const config = require("../config");
const { getDB } = require("../db");
const { rawBytes } = require("../utils/rawMessage");
const { mailboxes } = require("./privateMailboxService");
const { activeCredential, findCredential } = require("./imapAccessService");

const CAPABILITIES = ["IMAP4rev1"];
const MAILBOX = /^(?:INBOX|"INBOX")$/i;
const HEADER_FIELDS = /^HEADER\.FIELDS(\.NOT)? \(([A-Z0-9-]+(?: +[A-Z0-9-]+)*)\)$/;
const MUTATIONS = new Set(["APPEND", "COPY", "CREATE", "DELETE", "EXPUNGE", "MOVE", "RENAME", "STORE", "SUBSCRIBE", "UNSUBSCRIBE"]);
const MAX_COMMAND_BYTES = 8192;
const MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
const MAX_FETCH_BYTES = 4 * 1024 * 1024;
const MAX_MESSAGES = 100;
const MAX_UID = 0xffffffff;
const MAX_COMMANDS = 250;
const MAIL_QUERY_MS = 3_000;
const { retainedMail } = require("./mailRetention");
const emails = () => getDB().collection("emails");

function port(value, fallback) {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) throw Error("Invalid IMAP port");
  return Number(value);
}

function publicImapSettings() {
  if (!config.imapEnabled) return null;
  return {
    host: process.env.IMAP_PUBLIC_HOST || process.env.IMAP_BIND_HOST || "127.0.0.1",
    port: port(process.env.IMAP_PUBLIC_PORT, port(process.env.IMAP_PORT, 9930)),
  };
}

async function snapshot(mailbox, credentialId, signal) {
  const messages = await emails().aggregate([
    { $match: { emailId: mailbox._id, ...(await retainedMail()) } },
    { $sort: { _id: -1 } },
    { $limit: MAX_MESSAGES },
    { $project: {
      readStatus: 1,
      size: { $cond: [{ $eq: [{ $type: "$raw" }, "binData"] }, { $binarySize: "$raw" }, 0] },
    } },
    { $match: { size: { $gt: 0, $lte: MAX_MESSAGE_BYTES } } },
  ], { maxTimeMS: MAIL_QUERY_MS, signal }).toArray();
  messages.reverse();
  const fingerprint = createHash("sha256").update(messages.map(row => row._id.toHexString()).join(",")).digest("hex");
  let state = mailbox.imapSnapshot;
  if (state?.fingerprint !== fingerprint) {
    const previousVersion = state?.version;
    let uidNext = state?.uidNext ?? 1;
    let validity = state?.validity ?? 1;
    let previous = state?.uids ?? {};
    if (uidNext + messages.length > MAX_UID) {
      validity++;
      previous = {};
      uidNext = 1;
    }
    // Allocate a UID only when a message enters the bounded view. A deleted
    // or evicted UID is never reused, so clients can retain their caches.
    const uids = Object.fromEntries(messages.map(row => {
      const id = row._id.toHexString();
      return [id, previous[id] ?? uidNext++];
    }));
    state = { fingerprint, validity, uids, uidNext, version: (previousVersion ?? 0) + 1 };
    const update = await mailboxes().updateOne(
      { _id: mailbox._id, ...activeCredential(credentialId), "imapSnapshot.version": previousVersion ?? { $exists: false } },
      { $set: { imapSnapshot: state } },
      { signal }
    );
    if (!update.matchedCount) {
      state = (await findCredential(credentialId, signal))?.imapSnapshot;
      if (state?.fingerprint !== fingerprint) return null;
    }
  }
  const live = await findCredential(credentialId, signal);
  if (live?.imapSnapshot?.version !== state.version) return null;
  const indexed = messages.map(row => ({ ...row, uid: state.uids[row._id.toHexString()] }));
  indexed.sort((a, b) => a.uid - b.uid);
  return { ...state, messages: indexed };
}

function sequenceMatches(ranges, index, length) {
  const bound = value => value === "*" ? length : value;
  return ranges.some(({ start, end = start }) => {
    const low = Math.min(bound(start), bound(end));
    const high = Math.max(bound(start), bound(end));
    return index >= low && index <= high;
  });
}

function mailboxStats(view) {
  return {
    MESSAGES: view.messages.length,
    RECENT: 0,
    UIDNEXT: view.uidNext,
    UIDVALIDITY: view.validity,
    UNSEEN: view.messages.filter(row => !row.readStatus).length,
  };
}

const addressParts = (header) => Array.isArray(header?.value) ? header.value.slice(0, 10).flatMap((entry) => {
  const { name, address } = entry ?? {};
  if (typeof address !== "string") return [];
  const separator = address.lastIndexOf("@");
  if (separator < 1) return [];
  return [{ name: quoted(name), adl: null, mailbox: quoted(address.slice(0, separator)), host: quoted(address.slice(separator + 1)) }];
}) : [];
const quoted = (value) => typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 256) : null;

function envelope(row) {
  const from = addressParts(row.from);
  return {
    date: (row.date instanceof Date ? row.date : row._id.getTimestamp()).toUTCString(),
    subject: quoted(row.subject),
    from,
    sender: row.sender ? addressParts(row.sender) : from,
    replyTo: row.replyTo ? addressParts(row.replyTo) : from,
    to: addressParts(row.to), cc: addressParts(row.cc), bcc: addressParts(row.bcc),
    inReplyTo: quoted(row.inReplyTo), messageId: quoted(row.messageId),
  };
}

function bodySection(raw, section) {
  if (!section) return raw;
  const boundary = raw.indexOf("\r\n\r\n");
  const header = boundary < 0 ? raw : raw.subarray(0, boundary + 4);
  if (section === "HEADER") return header;
  if (section === "TEXT") return boundary < 0 ? Buffer.alloc(0) : raw.subarray(boundary + 4);
  const [, exclude, names] = HEADER_FIELDS.exec(section);
  const selected = new Set(names.split(/ +/));
  const lines = header.toString("latin1").split("\r\n");
  const result = [];
  let include = false;
  for (const line of lines) {
    if (!line) break;
    if (!/^[ \t]/.test(line)) {
      const separator = line.indexOf(":");
      include = separator > 0 && selected.has(line.slice(0, separator).toUpperCase()) !== Boolean(exclude);
    }
    if (include) result.push(line + "\r\n");
  }
  return Buffer.from(result.join("") + "\r\n", "latin1");
}

function write(socket, data) {
  return new Promise((resolve, reject) => socket.write(data, (error) => error ? reject(error) : resolve()));
}

function attachSession(imap) {
  const {
    ImapSession, parseCommand, parseFetchItems, parseSequenceSet, handleLogin,
    formatBye, formatCapability, formatFetchResponse, formatListResponse, formatSearchResponse,
    formatSelectResponse, formatStatusResponse, formatTagged, formatUntagged,
  } = imap;

  async function fetchMail(socket, tag, args, view, mailbox, credentialId, uid, signal) {
    const split = args.indexOf(" ");
    if (split < 0) return write(socket, formatTagged(tag, "BAD", "FETCH requires a sequence and data items"));

    let ranges, items;
    try {
      ranges = parseSequenceSet(args.slice(0, split));
      items = parseFetchItems(args.slice(split + 1));
    } catch {
      return write(socket, formatTagged(tag, "BAD", "Unsupported FETCH syntax"));
    }
    const bodyItems = items.filter(item => typeof item === "object");
    if (!items.length || bodyItems.length > 1 || items.some(item => item === "BODY" || item === "BODYSTRUCTURE") ||
        bodyItems.some(item => {
          const section = item.section.toUpperCase();
          return !["", "HEADER", "TEXT"].includes(section) && !HEADER_FIELDS.test(section);
        })) {
      return write(socket, formatTagged(tag, "BAD", "Unsupported FETCH items"));
    }
    const highest = uid ? view.messages.at(-1)?.uid ?? 0 : view.messages.length;
    const selected = view.messages.flatMap((message, index) =>
      sequenceMatches(ranges, uid ? message.uid : index + 1, highest) ? [{ ...message, sequence: index + 1 }] : []
    );
    if (bodyItems.length && selected.reduce((total, item) => total + item.size, 0) > MAX_FETCH_BYTES) {
      return write(socket, formatTagged(tag, "NO", "[LIMIT] Request fewer messages"));
    }
    if (!selected.length) return write(socket, formatTagged(tag, "OK", "FETCH completed"));

    const rows = await emails().find(
      { emailId: mailbox._id, _id: { $in: selected.map(item => item._id) }, ...(await retainedMail()) },
      { maxTimeMS: MAIL_QUERY_MS, signal, projection: {
        readStatus: 1, date: 1, from: 1, sender: 1, replyTo: 1, to: 1, cc: 1, bcc: 1, subject: 1, inReplyTo: 1, messageId: 1,
        ...(bodyItems.length ? { raw: 1 } : {}),
      } }
    ).toArray();
    const live = await findCredential(credentialId, signal);
    if (!live || live.imapSnapshot?.version !== view.version) return false;

    const byId = new Map(rows.map(row => [String(row._id), row]));
    for (const item of selected) {
      const row = byId.get(String(item._id));
      if (!row) continue;
      const fields = {
        flags: items.includes("FLAGS") ? row.readStatus ? ["\\Seen"] : [] : undefined,
        internalDate: items.includes("INTERNALDATE") ? row._id.getTimestamp() : undefined,
        rfc822Size: items.includes("RFC822.SIZE") ? item.size : undefined,
        envelope: items.includes("ENVELOPE") ? envelope(row) : undefined,
        uid: uid || items.includes("UID") ? item.uid : undefined,
      };
      const response = formatFetchResponse(item.sequence, fields);
      const [body] = bodyItems;
      if (!body) {
        await write(socket, response);
        continue;
      }
      const raw = rawBytes(row.raw);
      if (!raw || raw.length !== item.size) return false;
      const section = body.section.toUpperCase();
      const bytes = bodySection(raw, section);
      const { offset = 0, count = bytes.length } = body.partial ?? {};
      const literal = bytes.subarray(offset, offset + count);
      const prefix = response.slice(0, -3);
      const separator = prefix.endsWith("(") ? "" : " ";
      await write(socket, Buffer.concat([
        Buffer.from(`${prefix}${separator}BODY[${section}]${body.partial ? `<${offset}>` : ""} {${literal.length}}\r\n`),
        literal,
        Buffer.from(")\r\n"),
      ]));
    }
    await write(socket, formatTagged(tag, "OK", "FETCH completed"));
  }

  async function serve(socket) {
    const session = new ImapSession();
    const socketLife = setTimeout(() => socket.destroy(), 15 * 60_000);
    socket.setTimeout(5 * 60_000, () => socket.destroy());
    const loginDeadline = setTimeout(() => socket.destroy(), 15_000);
    const abortOnClose = new AbortController();
    socket.once("close", () => {
      clearTimeout(loginDeadline);
      clearTimeout(socketLife);
      abortOnClose.abort();
    });
    let credentialId, selected;

    async function run({ tag, command, args }, signal) {
      if (command === "CAPABILITY") {
        return write(socket, formatCapability(CAPABILITIES) + formatTagged(tag, "OK", "CAPABILITY completed"));
      }
      if (command === "LOGOUT") {
        await write(socket, formatBye("Logout") + formatTagged(tag, "OK", "LOGOUT completed"));
        return false;
      }
      if (command === "LOGIN") {
        const result = await handleLogin(tag, args, session, {
          async verifyAppPassword(id, password) {
            if (!(await findCredential(id, signal, password))) return false;
            credentialId = id;
            clearTimeout(loginDeadline);
            return true;
          },
        });
        await write(socket, result.responses.join(""));
        return !result.disconnect;
      }
      if (!credentialId) return write(socket, formatTagged(tag, "NO", "Authenticate first"));

      const mailbox = await findCredential(credentialId, signal);
      if (!mailbox || (selected && mailbox.imapSnapshot?.version !== selected.version)) {
        await write(socket, formatBye("Mailbox access expired or view changed"));
        return false;
      }
      let isUidCommand = false;
      if (command === "UID") {
        const separator = args.indexOf(" ");
        command = args.slice(0, separator < 0 ? args.length : separator).toUpperCase();
        args = separator < 0 ? "" : args.slice(separator + 1);
        isUidCommand = true;
        if (!["FETCH", "SEARCH", ...MUTATIONS].includes(command)) return write(socket, formatTagged(tag, "BAD", "Unsupported UID command"));
      }
      if (MUTATIONS.has(command)) return write(socket, formatTagged(tag, "NO", "[READ-ONLY] Mailbox is read-only"));
      if (command === "LIST" || command === "LSUB") {
        const matches = /^"" (?:"(?:\*|%|INBOX)"|\*|%|INBOX)$/i.test(args);
        const listed = matches ? formatListResponse(["\\HasNoChildren"], "/", "INBOX").replace(/^\* LIST/, "* " + command) : "";
        return write(socket, listed + formatTagged(tag, "OK", command + " completed"));
      }
      if (command === "SELECT" || command === "EXAMINE") {
        selected = undefined;
        if (!MAILBOX.test(args.trim())) return write(socket, formatTagged(tag, "NO", "Mailbox unavailable"));
        selected = await snapshot(mailbox, credentialId, signal);
        if (!selected) return false;
        const stats = mailboxStats(selected);
        const unseenIndex = selected.messages.findIndex(message => !message.readStatus);
        return write(socket, formatSelectResponse({
          exists: stats.MESSAGES, recent: 0, flags: ["\\Seen"], permanentFlags: [],
          uidValidity: stats.UIDVALIDITY, uidNext: stats.UIDNEXT, unseen: unseenIndex < 0 ? null : unseenIndex + 1, readWrite: false,
        }).join("") + formatTagged(tag, "OK", "[READ-ONLY] " + command + " completed"));
      }
      if (command === "STATUS") {
        const requested = /^(?:"INBOX"|INBOX) \(([A-Z ]+)\)$/i.exec(args);
        if (!requested) return write(socket, formatTagged(tag, "NO", "Mailbox unavailable"));
        const view = await snapshot(mailbox, credentialId, signal);
        if (!view) return false;
        const stats = mailboxStats(view);
        const fields = requested[1].toUpperCase().split(/ +/);
        if (fields.some(field => !Object.hasOwn(stats, field))) return write(socket, formatTagged(tag, "BAD", "Unsupported STATUS items"));
        return write(socket, formatStatusResponse("INBOX", Object.fromEntries(fields.map(field => [field, stats[field]]))) +
          formatTagged(tag, "OK", "STATUS completed"));
      }
      if (command === "CLOSE" || command === "UNSELECT") {
        selected = undefined;
        return write(socket, formatTagged(tag, "OK", command + " completed"));
      }
      if (command === "NOOP") {
        if (selected && (await snapshot(mailbox, credentialId, signal))?.version !== selected.version) {
          await write(socket, formatBye("Mailbox changed. Reconnect to refresh."));
          return false;
        }
        return write(socket, formatTagged(tag, "OK", "NOOP completed"));
      }
      if ((command === "FETCH" || command === "SEARCH") && !selected) return write(socket, formatTagged(tag, "NO", "Select INBOX first"));
      if (command === "FETCH") return fetchMail(socket, tag, args, selected, mailbox, credentialId, isUidCommand, signal);
      if (command === "SEARCH" && /^ALL$/i.test(args.trim())) {
        const retained = await emails().countDocuments(
          { emailId: mailbox._id, _id: { $in: selected.messages.map((message) => message._id) }, ...(await retainedMail()) },
          { maxTimeMS: MAIL_QUERY_MS, signal }
        );
        if (retained !== selected.messages.length) {
          await write(socket, formatBye("Mailbox changed. Reconnect to refresh."));
          return false;
        }
        return write(socket, formatSearchResponse(selected.messages.map((row, index) => isUidCommand ? row.uid : index + 1)) + formatTagged(tag, "OK", "SEARCH completed"));
      }
      return write(socket, formatTagged(tag, "BAD", "Unsupported command"));
    }

    await write(socket, "* OK [CAPABILITY IMAP4rev1] React Trash Mail ready\r\n");
    let pending = Buffer.alloc(0);
    let commands = 0;
    for await (const chunk of socket) {
      pending = Buffer.concat([pending, chunk]);
      let end;
      while ((end = pending.indexOf("\r\n")) >= 0) {
        if (end > MAX_COMMAND_BYTES || ++commands > MAX_COMMANDS) return;
        const line = pending.subarray(0, end).toString("utf8");
        pending = pending.subarray(end + 2);
        let parsed;
        try {
          if (!/^[\x20-\x7e]+$/.test(line)) return;
          parsed = parseCommand(line);
        } catch {
          return;
        }
        const signal = AbortSignal.any([abortOnClose.signal, AbortSignal.timeout(MAIL_QUERY_MS)]);
        if (await run(parsed, signal) === false) return;
      }
      if (pending.length > MAX_COMMAND_BYTES) return;
    }
  }

  return socket => {
    serve(socket).catch(() => {}).finally(() => socket.end());
  };
}

async function startIMAPServer(options = {}) {
  if (!config.imapEnabled) return null;
  const host = options.host ?? process.env.IMAP_BIND_HOST ?? "127.0.0.1";
  const listenPort = options.port ?? port(process.env.IMAP_PORT, 9930);
  publicImapSettings();
  const { IMAP_TLS_CERT_FILE: certFile, IMAP_TLS_KEY_FILE: keyFile } = process.env;
  if ((!options.certificate && !certFile) || (!options.key && !keyFile)) {
    throw new Error("IMAP requires IMAP_TLS_CERT_FILE and IMAP_TLS_KEY_FILE");
  }
  const certificate = options.certificate ?? await readFile(certFile);
  const key = options.key ?? await readFile(keyFile);
  const imap = await import("@rafters/mail-imap");
  const server = tls.createServer({ cert: certificate, key, minVersion: "TLSv1.2", handshakeTimeout: 5_000 }, attachSession(imap));
  const sockets = new Set();
  server.maxConnections = 12;
  server.on("connection", socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.once("close", () => sockets.clear());
  server.closeSessions = () => { for (const socket of sockets) socket.destroy(); };
  server.listen(listenPort, host);
  await once(server, "listening");
  return server;
}

module.exports = { startIMAPServer, publicImapSettings };
