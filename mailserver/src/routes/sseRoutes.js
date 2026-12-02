const express = require("express");
const rateLimit = require("express-rate-limit");
const sseService = require("../services/sseService");
const { validateEmailId, handleValidationErrors } = require("../middleware/validationMiddleware");
const { getDB } = require("../db");
const { ObjectId } = require("mongodb");
const { hasCurrentCredential } = require("../services/accountSessionService");
const { authMiddleware } = require("../middleware/authMiddleware");

const { isPrivateMailbox, mailboxRole, requireMailboxAccess } = require("../services/privateMailboxService");

const router = express.Router();

// The global /api limiter skips /sse/, so throttle connection establishment
// here instead (streams themselves are long-lived).
const sseLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 30,
  message: { message: "Too many SSE connection attempts, try again later." },
  standardHeaders: true,
  legacyHeaders: false,
});

// validateEmailId enforces the same per-user domain authorization used by the
// REST email routes (user.allowedDomains or the global config.allowedDomains),
// so users can only subscribe to inboxes on domains they may view.
router.get("/sse/:emailId", sseLimiter, authMiddleware, validateEmailId, handleValidationErrors, requireMailboxAccess(), (req, res) => {
  const { emailId } = req.params;
  const userId = req.user.id;
  const tokenExpiry = req.sessionClaims.exp;
  const canReceive = isPrivateMailbox(emailId) ? async () => {
    if (tokenExpiry && tokenExpiry <= Date.now() / 1000) return false;
    const user = await getDB().collection("users").findOne(
      { _id: new ObjectId(userId) }, { projection: { disabled: 1, allowedDomains: 1, "passkeys._id": 1, "ssoIdentity.id": 1, "ssoIdentity.issuer": 1, "ssoIdentity.clientId": 1 } }
    );
    return Boolean(user && hasCurrentCredential(req.sessionClaims, user) && await mailboxRole(emailId, user));
  } : undefined;
  if (!sseService.addClient(emailId, res, { ip: req.ip, userId, canReceive })) {
    return res.status(429).json({ message: "Too many concurrent connections" });
  }
});

// SSE endpoint for all emails (admin only)
router.get("/sse-all", sseLimiter, authMiddleware, (req, res) => {
  if (req.user.role !== "admin") {
    return res.status(403).json({ message: "Forbidden: Insufficient permissions" });
  }
  if (!sseService.addAllEmailsClient(res, { ip: req.ip, userId: req.user.id })) {
    return res.status(429).json({ message: "Too many concurrent connections" });
  }
});

module.exports = router;
