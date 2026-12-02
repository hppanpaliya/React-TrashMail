const { ObjectId } = require("mongodb");
const bcrypt = require("bcrypt");
const { getDB } = require("../db");
const config = require("../config");
const auditService = require("../services/auditService");
const { issueAccountToken } = require("../services/accountSessionService");
const { escapeRegex } = require("../utils/regex");

// A real bcrypt hash used to equalize login timing when the username does not
// exist, preventing username enumeration via response-time differences.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-for-timing", config.bcryptSaltRounds);

const themes = new Set(["system", "light", "dark"]);

const authController = {
  signup: async (req, res) => {
    const { username, password, inviteCode } = req.body;

    try {
      const db = getDB();
      const usersCollection = db.collection("users");
      const invitesCollection = db.collection("invites");

      // 1. Fast-path check if user already exists (the unique index on
      // users.username is the real guarantee; see duplicate-key handling below)
      const existingUser = await usersCollection.findOne({ username });
      if (existingUser) {
        return res.status(400).json({ message: "User already exists" });
      }

      // 2. Atomically claim the invite code. findOneAndUpdate ensures two
      // concurrent signups can never both consume the same invite.
      const invite = await invitesCollection.findOneAndUpdate(
        {
          code: inviteCode,
          used: false,
          $or: [{ expiresAt: null }, { expiresAt: { $exists: false } }, { expiresAt: { $gt: new Date() } }],
        },
        { $set: { used: true, usedAt: new Date() } },
        { returnDocument: "after" }
      );
      if (!invite) {
        return res.status(400).json({ message: "Invalid or used invite code" });
      }

      const rollbackInvite = async () => {
        try {
          await invitesCollection.updateOne({ _id: invite._id }, { $set: { used: false }, $unset: { usedAt: "", usedBy: "" } });
        } catch (rollbackErr) {
          console.error("Failed to roll back invite after signup failure:", rollbackErr);
        }
      };

      // 3. Hash Password
      const salt = await bcrypt.genSalt(config.bcryptSaltRounds);
      const hashedPassword = await bcrypt.hash(password, salt);

      // 4. Create User
      const user = {
        username,
        password: hashedPassword,
        role: invite.role || "user",
        allowedDomains: null, // null means use global config
        createdAt: new Date(),
      };

      let userId;
      try {
        const result = await usersCollection.insertOne(user);
        userId = result.insertedId;
      } catch (insertErr) {
        // If user creation fails after invite consumption, roll the invite back.
        await rollbackInvite();
        if (insertErr && insertErr.code === 11000) {
          // Duplicate key on users.username (concurrent signup with same name)
          return res.status(400).json({ message: "User already exists" });
        }
        throw insertErr;
      }

      // 5. Record who used the invite
      await invitesCollection.updateOne({ _id: invite._id }, { $set: { usedBy: userId } });

      // Log Signup
      await auditService.logActivity(userId, "SIGNUP", { username }, user.role);

      return res.json({ token: issueAccountToken({ ...user, _id: userId }) });
    } catch (err) {
      console.error(err.message);
      res.status(500).send("Server error");
    }
  },

  login: async (req, res) => {
    const { username, password } = req.body;

    try {
      const db = getDB();
      const usersCollection = db.collection("users");

      // 1. Check if user exists
      const user = await usersCollection.findOne({ username });
      if (!user) {
        // Burn a bcrypt comparison so this path takes as long as a wrong-password one.
        await bcrypt.compare(password, DUMMY_HASH);
        await auditService.logActivity(null, "LOGIN_FAILED", { username, ip: req.ip, reason: "User not found" }, "unknown");
        return res.status(400).json({ message: "Invalid Credentials" });
      }

      // 2. Check password
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        await auditService.logActivity(user._id, "LOGIN_FAILED", { username, ip: req.ip, reason: "Invalid password" }, user.role || "user");
        return res.status(400).json({ message: "Invalid Credentials" });
      }

      // 3. Reject disabled accounts (only after a valid password so this
      // cannot be used to probe which usernames exist).
      if (user.disabled) {
        await auditService.logActivity(user._id, "LOGIN_FAILED", { username, ip: req.ip, reason: "Account disabled" }, user.role || "user");
        return res.status(403).json({ message: "Account disabled" });
      }

      // Log Login
      await auditService.logActivity(user._id, "LOGIN", { ip: req.ip }, user.role || "user");

      return res.json({ token: issueAccountToken(user) });
    } catch (err) {
      console.error(err.message);
      res.status(500).send("Server error");
    }
  },

  getMe: async (req, res) => {
    try {
      const db = getDB();
      const usersCollection = db.collection("users");
      const user = await usersCollection.findOne(
        { _id: new ObjectId(req.user.id) },
        { projection: { password: 0, passkeys: 0, ssoIdentity: 0, pinnedInboxes: 0, messageRules: 0, messageRuleApplication: 0 } }
      );

      if (!user) {
        return res.status(401).json({ message: "User not found" });
      }

      res.set("Cache-Control", "no-store").json({ ...user, theme: themes.has(user.theme) ? user.theme : "system" });
    } catch (err) {
      console.error(err.message);
      res.status(500).send("Server error");
    }
  },

  updateTheme: async (req, res) => {
    const theme = req.body?.theme;
    if (!themes.has(theme) || Object.keys(req.body).some((name) => name !== "theme")) {
      return res.status(400).json({ message: "Choose system, light, or dark." });
    }
    const updated = await getDB().collection("users").updateOne(
      { _id: new ObjectId(req.user.id), disabled: { $ne: true } },
      { $set: { theme } }
    );
    if (!updated.matchedCount) return res.sendStatus(404);
    return res.set("Cache-Control", "no-store").json({ theme });
  },

  getAllUsers: async (req, res) => {
    try {
      const page = Math.max(parseInt(req.query.page) || 1, 1);
      const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 100);
      const { search, sortBy = "username", sortOrder = "asc" } = req.query;
      const skip = (page - 1) * limit;

      const db = getDB();
      const usersCollection = db.collection("users");

      const filter = {};
      if (search) {
        filter.username = { $regex: escapeRegex(search), $options: "i" };
      }

      const allowedSortFields = ["username", "role", "createdAt"];
      const sortField = allowedSortFields.includes(sortBy) ? sortBy : "username";
      const sort = { [sortField]: sortOrder === "asc" ? 1 : -1 };

      const users = await usersCollection
        .find(filter, { projection: { password: 0, passkeys: 0, ssoIdentity: 0, pinnedInboxes: 0, messageRules: 0, messageRuleApplication: 0 } })
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .toArray();

      const total = await usersCollection.countDocuments(filter);

      res.json({ users, total, page, totalPages: Math.ceil(total / limit) });
    } catch (err) {
      console.error(err.message);
      res.status(500).send("Server error");
    }
  },
};

module.exports = authController;
