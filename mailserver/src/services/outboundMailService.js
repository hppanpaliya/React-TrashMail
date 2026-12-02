const { createHash } = require("node:crypto");
const nodemailer = require("nodemailer");
const validator = require("validator");
const config = require("../config");
const { getDB } = require("../db");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const domainOf = (address) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();
let activeSends = 0;

function parseAddress(value) {
  if (typeof value !== "string" || value.length > 254) return null;
  const address = value.trim();
  return /^[\x21-\x7e]+$/.test(address) &&
    !/[<>,"\\]/.test(address) &&
    address.indexOf("@") === address.lastIndexOf("@") &&
    validator.isEmail(address)
    ? address
    : null;
}

function outboundRelay(emailId) {
  const from = parseAddress(process.env.OUTBOUND_SMTP_FROM);
  if (!from || !config.allowedDomainsConfigured || !config.allowedDomains.some((domain) => domain.toLowerCase() === domainOf(emailId))) {
    return null;
  }
  try {
    const url = new URL(process.env.OUTBOUND_SMTP_URL);
    if (!["smtp:", "smtps:"].includes(url.protocol) || !url.hostname || !["", "/"].includes(url.pathname) || url.search || url.hash) return null;
    const secure = url.protocol === "smtps:";
    return {
      from,
      options: {
        host: url.hostname,
        port: Number(url.port) || (secure ? 465 : 587),
        secure,
        requireTLS: !secure,
        ...(url.username ? { auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) } } : {}),
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10_000,
        dnsTimeout: 5000,
        disableFileAccess: true,
        disableUrlAccess: true,
      },
    };
  } catch {
    return null;
  }
}

function externalRecipient(address, relay) {
  const to = parseAddress(address);
  if (!to || to.toLowerCase() === relay.from.toLowerCase()) return null;
  return config.allowedDomains.some((domain) => domain.toLowerCase() === domainOf(to)) ? null : to;
}

function suppressOutbound(headers) {
  const automatic = String(headers?.get("auto-submitted") ?? "")
    .toLowerCase()
    .split(";")[0]
    .trim();
  return Boolean(
    (automatic && automatic !== "no") ||
    headers?.has("x-trashmail-outbound") ||
    headers?.has("list-id") ||
    /^(?:bulk|junk|list)$/i.test(String(headers?.get("precedence") ?? "").trim()) ||
    String(headers?.get("content-type")?.value ?? "").toLowerCase() === "multipart/report"
  );
}

async function reserve(key, windowMs, limit) {
  const bucket = Math.floor(Date.now() / windowMs);
  const quotas = getDB().collection("outboundMailQuotas");
  const filter = { _id: `${key}:${bucket}` };
  // Match only the unique key so concurrent first use cannot masquerade as
  // quota exhaustion. A saturated bucket stays unchanged.
  const update = [
    {
      $set: {
        count: { $min: [limit, { $add: [{ $ifNull: ["$count", 0] }, 1] }] },
        expiresAt: new Date((bucket + 1) * windowMs),
      },
    },
  ];
  try {
    const result = await quotas.updateOne(filter, update, { upsert: true });
    return Boolean(result.upsertedCount || result.modifiedCount);
  } catch (error) {
    if (error.code !== 11000) throw error;
    return Boolean((await quotas.updateOne(filter, update)).modifiedCount);
  }
}

async function sendOutbound(relay, kind, ownerId, to, message, authorize) {
  if (activeSends >= 4) return "limited";
  activeSends++;
  try {
    const isVerification = kind === "verify";
    const ownerLimit = isVerification ? 3 : kind === "reply" ? 20 : 50;
    const recipientLimit = isVerification ? 2 : kind === "reply" ? 5 : 100;
    if (
      !(await reserve(`${kind}:owner:${ownerId}`, isVerification ? HOUR : DAY, ownerLimit)) ||
      !(await reserve(`${kind}:recipient:${digest(to.toLowerCase())}`, isVerification ? HOUR : DAY, recipientLimit)) ||
      !(await reserve("global", DAY, 500))
    )
      return "limited";
    if (!(await authorize())) return "unavailable";
    const transport = nodemailer.createTransport(relay.options);
    const info = await transport.sendMail({
      ...message,
      from: message.from ?? { address: relay.from },
      to: { address: to },
      envelope: { from: relay.from, to: [to] },
      headers: { "Auto-Submitted": kind === "reply" ? "no" : "auto-generated", "X-TrashMail-Outbound": kind },
    });
    return info.accepted?.length === 1 ? "accepted" : "failed";
  } catch {
    return "failed";
  } finally {
    activeSends--;
  }
}

module.exports = { digest, domainOf, parseAddress, outboundRelay, externalRecipient, suppressOutbound, sendOutbound };
