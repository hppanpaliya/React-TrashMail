const { EventEmitter } = require("events");
const config = require("../config");
const { ObjectId } = require("mongodb");
const { getDB } = require("../db");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");
const { hasCurrentCredential } = require("./accountSessionService");
const { isPrivateMailbox, liveMailbox, privateMailboxRole } = require("./privateMailboxService");

const userProjection = {
  disabled: 1, role: 1, allowedDomains: 1, "passkeys._id": 1,
  "ssoIdentity.id": 1, "ssoIdentity.issuer": 1, "ssoIdentity.clientId": 1,
};

class SSEService extends EventEmitter {
  constructor() {
    super();
    this.sessions = new WeakMap();
    this.clients = new Map();
    this.adminClients = new Set();
    this.allEmailsClients = new Set();
    // Admission-control accounting so one client cannot exhaust sockets/timers.
    this.ipCounts = new Map();
    this.userCounts = new Map();
    this.totalCount = 0;
    this.caps = {
      perIp: config.sseMaxConnectionsPerIp || 5,
      perUser: config.sseMaxConnectionsPerUser || 5,
      global: config.sseMaxConnectionsGlobal || 500,
    };
  }

  _tryReserve(ip, userId) {
    if (this.totalCount >= this.caps.global) return false;
    if (ip && (this.ipCounts.get(ip) || 0) >= this.caps.perIp) return false;
    if (userId && (this.userCounts.get(userId) || 0) >= this.caps.perUser) return false;
    this.totalCount++;
    if (ip) this.ipCounts.set(ip, (this.ipCounts.get(ip) || 0) + 1);
    if (userId) this.userCounts.set(userId, (this.userCounts.get(userId) || 0) + 1);
    return true;
  }

  _release(ip, userId) {
    this.totalCount = Math.max(0, this.totalCount - 1);
    if (ip) {
      const i = (this.ipCounts.get(ip) || 1) - 1;
      if (i > 0) this.ipCounts.set(ip, i);
      else this.ipCounts.delete(ip);
    }
    if (userId) {
      const u = (this.userCounts.get(userId) || 1) - 1;
      if (u > 0) this.userCounts.set(userId, u);
      else this.userCounts.delete(userId);
    }
  }

  // Returns false (and writes nothing) when the connection is not admitted.
  addClient(emailId, res, { ip, userId, claims } = {}) {
    if (!claims || !ObjectId.isValid(userId) || !this._tryReserve(ip, userId)) return false;
    if (!this.clients.has(emailId)) {
      this.clients.set(emailId, new Set());
    }
    this.clients.get(emailId).add(res);

    this.setupConnection(res, userId, claims, () => {
      const set = this.clients.get(emailId);
      if (set) {
        set.delete(res);
        if (set.size === 0) this.clients.delete(emailId);
      }
      this._release(ip, userId);
    });
    return true;
  }

  addAdminClient(res, { ip, userId, claims } = {}) {
    if (!claims || !ObjectId.isValid(userId) || !this._tryReserve(ip, userId)) return false;
    this.adminClients.add(res);
    this.setupConnection(res, userId, claims, () => {
      this.adminClients.delete(res);
      this._release(ip, userId);
    });
    return true;
  }

  addAllEmailsClient(res, { ip, userId, claims } = {}) {
    if (!claims || !ObjectId.isValid(userId) || !this._tryReserve(ip, userId)) return false;
    this.allEmailsClients.add(res);
    this.setupConnection(res, userId, claims, () => {
      this.allEmailsClients.delete(res);
      this._release(ip, userId);
    });
    return true;
  }

  setupConnection(res, userId, claims, onClose) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": res.getHeader?.("Cache-Control") || "no-cache",
      Connection: "keep-alive",
    });

    this._safeWrite(res, ": connected\n\n");
    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      this.sessions.delete(res);
      try {
        onClose();
      } catch (_) {
        /* registry cleanup must never throw */
      }
      try {
        res.end();
      } catch (_) {
        /* socket may already be gone */
      }
    };

    const heartbeat = setInterval(() => {
      if (!this._isWritable(res)) return cleanup();
      this._safeWrite(res, ":\n\n");
    }, 30000);

    this.sessions.set(res, { userId, claims, close: cleanup });
    res.on("close", cleanup);
    res.on("error", cleanup);
  }

  _isWritable(res) {
    return !res.writableEnded && res.writable !== false;
  }

  // Returns false only when the connection is dead (ended or write threw) —
  // a backpressure `false` from res.write is NOT treated as fatal.
  _safeWrite(res, payload) {
    if (!this._isWritable(res)) return false;
    try {
      res.write(payload);
      return true;
    } catch (_) {
      return false;
    }
  }

  async _broadcast(set, payload, { emailId, admin = false } = {}) {
    const clients = [...set];
    if (clients.length === 0) return;
    const sessions = clients.map(client => this.sessions.get(client));
    const ids = [...new Set(sessions.filter(Boolean).map(session => session.userId))];
    if (ids.length === 0) return;

    try {
      // Read each account once per delivery. A positive check is never cached
      // across events, and idle heartbeats do not require database traffic.
      const signal = AbortSignal.timeout(3000);
      const privateInbox = isPrivateMailbox(emailId);
      const [users, mailbox] = await Promise.all([
        getDB().collection("users").find(
          { _id: { $in: ids.map(id => new ObjectId(id)) } },
          { projection: userProjection, signal },
        ).toArray(),
        privateInbox ? liveMailbox(emailId, signal) : null,
      ]);
      const accounts = new Map(users.map(user => [user._id.toString(), user]));
      for (const client of clients) {
        const session = this.sessions.get(client);
        if (!session) continue;
        const user = accounts.get(session.userId);
        const allowed = user && !user.disabled &&
          (session.claims.exp === undefined || session.claims.exp > Date.now() / 1000) &&
          hasCurrentCredential(session.claims, user) &&
          (!admin || user.role === "admin") &&
          (!emailId || canAccessEmailDomain(emailId, user)) &&
          (!privateInbox || privateMailboxRole(mailbox, user));
        if (!allowed || !this._safeWrite(client, payload)) session.close();
      }
    } catch {
      // If the current account cannot be verified, close the stream before
      // emitting content. Clients can reconnect through normal authentication.
      for (const session of sessions) session?.close();
    }
  }

  sendUpdate(emailId, data) {
    const set = this.clients.get(emailId);
    if (!set) return;
    return this._broadcast(set, `data: ${JSON.stringify(data)}\n\n`, { emailId });
  }

  sendAdminUpdate(type, data) {
    return this._broadcast(this.adminClients, `data: ${JSON.stringify({ type, data })}\n\n`, { admin: true });
  }

  sendAllEmailsUpdate(data) {
    return this._broadcast(this.allEmailsClients, `data: ${JSON.stringify(data)}\n\n`, { admin: true });
  }

  getClientCount() {
    let total = 0;
    this.clients.forEach((clientSet) => {
      total += clientSet.size;
    });
    return total;
  }
}

module.exports = new SSEService();
