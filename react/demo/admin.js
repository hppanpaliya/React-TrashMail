import sample from "./admin-fixtures.json";
import { isPrivateMailbox } from "../src/utils/routes";

export const adminInboxes = sample.inboxes;

const day = 86_400_000;
const hour = day / 24;
const seededAt = Date.now();
const adminId = "demo-admin";
const iso = (time = Date.now()) => new Date(time).toISOString();
const daysAgo = (days) => iso(Date.now() - days * day);
const settings = { ...sample.settings };
export const demoConfig = () => ({ retentionDays: settings.emailRetentionDays, domains: Object.keys(sample.domains) });
const users = new Map(sample.users.map((user) => [user._id, { ...user }]));
const listeners = new Set();

let nextId = 0;
const makeId = (kind) => `demo-${kind}-${++nextId}`;

const logs = sample.logs.map(({ hoursAgo, userId, action, details }) => ({
  _id: makeId("log"),
  timestamp: iso(seededAt - hoursAgo * hour),
  role: users.get(userId)?.role ?? "user",
  userId,
  action,
  details: { username: users.get(userId)?.username, ...details },
}));

const invites = new Map(
  sample.invites.map(({ createdHoursAgo, expiresInHours, usedBy, ...invite }) => {
    const _id = makeId("invite");
    return [
      _id,
      {
        ...invite,
        _id,
        createdAt: iso(seededAt - createdHoursAgo * hour),
        createdBy: adminId,
        expiresAt: expiresInHours == null ? null : iso(seededAt + expiresInHours * hour),
        usedBy,
        used: Boolean(usedBy),
      },
    ];
  })
);

const challenges = new Map(
  Object.entries(sample.domains).map(([domain, { challenge }]) => [
    domain,
    challenge
      ? {
          host: `_jsmails-verify.${domain}`,
          value: challenge.value,
          verifiedAt: challenge.verifiedHoursAgo == null ? null : iso(seededAt - challenge.verifiedHoursAgo * hour),
        }
      : null,
  ])
);

const bytes = ({ attachments = [] }) => attachments.reduce((size, attachment) => size + (attachment.size ?? 0), 0);
const emailFields = ({ emailId, from, subject }) => [emailId, from?.text, subject];
const systemAddress = /^(admin|spam|abuse|help|support|webmaster|postmaster|hostmaster)@/i;
const response = (data) => ({ data, headers: {} });

function fail(message, status = 400) {
  const error = new Error(message);
  error.response = { status, data: { message }, headers: {} };
  throw error;
}

function list(key, rows, params, selectFields, defaultSort) {
  const { search = "", sortBy = defaultSort, sortOrder = "desc" } = params;
  const query = search.trim().toLowerCase();
  const page = Math.max(1, Number.parseInt(params.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(params.limit, 10) || 10));
  const filtered = rows.filter(
    (row) =>
      !query ||
      selectFields(row).some((value) =>
        String(value ?? "")
          .toLowerCase()
          .includes(query)
      )
  );
  const value = (row) => (sortBy === "from" ? row.from?.text : row[sortBy]) ?? "";
  const direction = sortOrder === "asc" ? 1 : -1;

  filtered.sort((a, b) => {
    const left = value(a);
    const right = value(b);
    const result = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right));
    return result * direction;
  });
  return response({
    [key]: filtered.slice((page - 1) * limit, page * limit),
    total: filtered.length,
    page,
    totalPages: Math.ceil(filtered.length / limit),
  });
}

function addLog(action, details) {
  const log = { _id: makeId("log"), action, details, timestamp: iso(), userId: adminId, role: "admin" };
  logs.unshift(log);
  for (const listener of listeners) listener({ type: "NEW_LOG", data: log });
}

export function subscribeAdmin(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getConflicts() {
  const cutoff = daysAgo(settings.emailRetentionDays);
  const groups = new Map();
  for (const {
    action,
    details: { emailId },
    timestamp,
    userId,
  } of logs) {
    const user = users.get(userId);
    if (action !== "VIEW_INBOX" || timestamp < cutoff || !user || user.disabled) continue;
    const group = groups.get(emailId) ?? { emailId, users: new Set(), accessCount: 0, lastAccess: timestamp };
    group.users.add(user.username);
    group.accessCount++;
    if (group.lastAccess < timestamp) group.lastAccess = timestamp;
    groups.set(emailId, group);
  }
  return [...groups.values()].filter(({ users }) => users.size > 1).map((row) => ({ ...row, users: [...row.users] }));
}

function getInvites() {
  const now = iso();
  return [...invites.values()].map((invite) => ({
    ...invite,
    expired: !invite.used && invite.expiresAt != null && invite.expiresAt <= now,
    createdByUsername: users.get(invite.createdBy)?.username,
    usedByUsername: users.get(invite.usedBy)?.username,
  }));
}

function getTopInboxes(emails) {
  const groups = new Map();
  for (const { emailId, date } of emails) {
    const group = groups.get(emailId) ?? { _id: emailId, count: 0, lastEmailDate: date };
    group.count++;
    if (group.lastEmailDate < date) group.lastEmailDate = date;
    groups.set(emailId, group);
  }
  return [...groups.values()];
}

function getReceivedEmails(emails) {
  const readers = new Map();
  for (const {
    action,
    details: { messageId },
    userId,
  } of logs) {
    const username = users.get(userId)?.username;
    if (action !== "READ_EMAIL" || !username) continue;
    const names = readers.get(messageId) ?? new Set();
    names.add(username);
    readers.set(messageId, names);
  }
  return emails.map((mail) => ({ ...mail, accessedBy: [...(readers.get(mail._id) ?? [])] }));
}

function updateUser(method, id, action, body) {
  const user = users.get(id);
  if (!user) fail("User not found", 404);
  if (id === adminId && action !== "domains") fail("You cannot change your own account here");

  if (method === "DELETE" && !action) {
    users.delete(id);
    addLog("DELETE_USER", { username: user.username, targetUserId: id });
    return response({ message: "User deleted successfully" });
  }
  if (method === "PUT") {
    const allowed = {
      domains: ["allowedDomains", (value) => value == null || value === "*" || Array.isArray(value)],
      role: ["role", (value) => value === "user" || value === "admin"],
      status: ["disabled", (value) => typeof value === "boolean"],
    };
    if (Object.hasOwn(allowed, action)) {
      const [field, validate] = allowed[action];
      if (!validate(body[field])) fail(`Invalid ${field}`);
      users.set(id, { ...user, [field]: body[field] });
      addLog(`UPDATE_USER_${action.toUpperCase()}`, { username: user.username, targetUserId: id, [field]: body[field] });
      return response({ message: "User updated successfully" });
    }
  }
  fail("Unsupported demo user action", 404);
}

function domainRequest(method, domain, resource, action) {
  if (!Object.hasOwn(sample.domains, domain)) fail("This domain is not configured in ALLOWED_DOMAINS.", 404);
  const { status, records, txtMatches } = sample.domains[domain];
  const challenge = challenges.get(domain);
  if (method === "GET" && resource === "mx") return response({ status, records });
  if (method === "GET" && resource === "verification") return response({ challenge });
  if (method === "POST" && resource === "verification") {
    if (action === "challenge") {
      const newChallenge = {
        host: `_jsmails-verify.${domain}`,
        value: `jsmails-verification=${makeId("txt")}`,
        verifiedAt: null,
      };
      challenges.set(domain, newChallenge);
      return response({ challenge: newChallenge });
    }
    if (action === "check") {
      if (!challenge) fail("Generate a TXT challenge first.", 409);
      const updated = txtMatches ? { ...challenge, verifiedAt: iso() } : challenge;
      challenges.set(domain, updated);
      return response({ challenge: updated, matched: txtMatches });
    }
  }
  fail("Unsupported demo domain action", 404);
}

export async function adminRequest(method, path, body = {}, { params = {}, mailboxes, signal } = {}) {
  method = method.toUpperCase();
  if (method === "GET" && path === "/api/auth/users") {
    signal?.throwIfAborted();
    return list("users", [...users.values()], params, ({ username }) => [username], "username");
  }
  if (!path.startsWith("/api/admin/")) return undefined;

  signal?.throwIfAborted();
  const [, , , resource, id, action, step, substep, ...rest] = path.split("/");
  if (rest.length) fail("Demo admin endpoint unavailable", 404);

  switch (resource) {
    case "users":
      return updateUser(method, id, action, body);
    case "settings": {
      if (id === "domains" && action) return domainRequest(method, decodeURIComponent(action), step, substep);
      if (method === "GET" && id === "domains") return response({ domains: Object.keys(sample.domains), smtpPort: 25 });
      if (method === "GET" && !id) return response({ ...settings });
      if (method === "PUT" && !id) {
        const days = Number(body.emailRetentionDays);
        if (!Number.isInteger(days) || days < 1 || days > 3650) fail("Retention must be between 1 and 3650 days");
        Object.assign(settings, { source: "db", emailRetentionDays: days });
        addLog("UPDATE_SETTINGS", { emailRetentionDays: days });
        return response({ ...settings, message: "Settings updated" });
      }
      break;
    }
    case "logs": {
      if (method === "GET" && !id) {
        return list("logs", logs, params, ({ action, details }) => [action, ...Object.values(details)], "timestamp");
      }
      if (method === "DELETE" && !id) {
        const { retentionDays, confirmDeleteAll } = body;
        const days = Number(retentionDays);
        if (retentionDays == null ? confirmDeleteAll !== true : !Number.isInteger(days) || days <= 0) fail("Select a retention period");
        const cutoff = retentionDays == null ? null : daysAgo(days);
        const retained = cutoff ? logs.filter(({ timestamp }) => timestamp >= cutoff) : [];
        const deletedCount = logs.length - retained.length;
        logs.splice(0, logs.length, ...retained);
        addLog("CLEAR_LOGS", { retentionDays: retentionDays ?? "ALL", deletedCount });
        return response({ message: `Successfully deleted ${deletedCount} log entries`, deletedCount });
      }
      break;
    }
    case "conflicts":
      if (method === "GET" && !id) {
        return list("conflicts", getConflicts(), params, ({ emailId, users }) => [emailId, ...users], "lastAccess");
      }
      break;
    case "invites": {
      if (method === "GET" && !id) {
        const { status = "all" } = params;
        const rows = getInvites().filter(
          ({ used, expired }) =>
            ({
              used,
              unused: !used && !expired,
              expired,
              all: true,
            })[status]
        );
        return list("invites", rows, params, ({ code }) => [code], "createdAt");
      }
      if (method === "POST" && !id) {
        const { role = "user", expiresInDays } = body;
        if (!["admin", "user"].includes(role)) fail("Invalid role");
        const days = Number(expiresInDays);
        if (expiresInDays != null && (!Number.isInteger(days) || days < 1 || days > 365)) fail("Expiry must be between 1 and 365 days");
        const _id = makeId("invite");
        const code = `DEMO-INVITE-${nextId.toString(36).toUpperCase().padStart(4, "0")}`;
        const expiresAt = expiresInDays == null ? null : iso(Date.now() + days * day);
        invites.set(_id, { _id, code, role, expiresAt, used: false, createdBy: adminId, createdAt: iso() });
        addLog("GENERATE_INVITE", { code, role, expiresAt });
        return response({ code, role, expiresAt });
      }
      if (method === "DELETE" && id && !action) {
        const invite = invites.get(id);
        if (!invite) fail("Invite not found", 404);
        if (invite.used) fail("Cannot revoke a used invite");
        invites.delete(id);
        addLog("REVOKE_INVITE", { code: invite.code });
        return response({ message: "Invite revoked" });
      }
      break;
    }
    default: {
      if (method !== "GET" || id) break;
      const cutoff = daysAgo(settings.emailRetentionDays);
      const emails = [...(mailboxes?.values() ?? [])].flat().filter(({ date, emailId }) => date >= cutoff && !isPrivateMailbox(emailId));
      if (resource === "received-emails") return list("emails", getReceivedEmails(emails), params, emailFields, "date");
      if (resource === "system-emails")
        return list(
          "emails",
          emails.filter(({ emailId }) => systemAddress.test(emailId)),
          params,
          emailFields,
          "date"
        );
      if (resource === "emails-with-attachments") {
        const rows = emails
          .filter(({ attachments }) => attachments?.length)
          .map((mail) => ({
            ...mail,
            attachmentCount: mail.attachments.length,
            totalAttachmentSize: bytes(mail),
          }));
        return list("emails", rows, params, emailFields, "date");
      }
      if (resource === "top-emails") return list("emails", getTopInboxes(emails), params, ({ _id }) => [_id], "count");
      if (resource === "stats") {
        const inviteRows = getInvites();
        const today = iso().slice(0, 10);
        return response({
          totalUsers: users.size,
          disabledUsers: [...users.values()].filter(({ disabled }) => disabled).length,
          activeInvites: inviteRows.filter(({ used, expired }) => !used && !expired).length,
          usedInvites: inviteRows.filter(({ used }) => used).length,
          totalEmails: emails.length,
          emailsToday: emails.filter(({ date }) => date.startsWith(today)).length,
          attachmentStorageBytes: emails.reduce((size, mail) => size + bytes(mail), 0),
          emailRetentionDays: settings.emailRetentionDays,
          observability: sample.observability,
        });
      }
    }
  }
  fail("Demo admin endpoint unavailable", 404);
}
