const express = require("express");
const { emailController } = require("../controllers/emailController");
const { configController } = require("../controllers/configController");
const {
  validateEmailId,
  validateExactEmailId,
  validateMongoId,
  sanitizeInput,
  emailAccessLimit,
  handleValidationErrors,
} = require("../middleware/validationMiddleware");
const { authMiddleware, checkRole } = require("../middleware/authMiddleware");
const { updateLabels } = require("../services/messageLabelService");

const { requireMailboxAccess } = require("../services/privateMailboxService");
const read = requireMailboxAccess();
const own = requireMailboxAccess("owner");

const router = express.Router();

// Apply sanitization to all routes
router.use(sanitizeInput);

// Protect all email routes
router.use(authMiddleware);

// Client-facing runtime config (retention + effective domains for this user)
router.get("/config", configController.getConfig);

router.get("/emails-list/:emailId", emailAccessLimit, validateEmailId, handleValidationErrors, read, emailController.getEmailsList);

// Unread count for an inbox (used for tab badges)
router.get("/emails-list/:emailId/unread-count", emailAccessLimit, validateEmailId, handleValidationErrors, read, emailController.getUnreadCount);

// Delete ALL emails (and attachment folders) for an inbox
router.delete("/emails/:emailId", emailAccessLimit, validateEmailId, handleValidationErrors, own, emailController.deleteAllEmails);
router.get("/emails/:emailId/export", emailAccessLimit, validateExactEmailId, handleValidationErrors, read, emailController.exportInbox);
router.post("/emails/:emailId/export", emailAccessLimit, validateExactEmailId, handleValidationErrors, read, emailController.exportInbox);

// Admin only: List shared mailbox messages.
router.get("/all-emails", checkRole(["admin"]), emailAccessLimit, emailController.getAllEmails);

// Download the raw RFC822 source of an email (.eml)
router.get("/email/:emailId/:email_id/raw", emailAccessLimit, validateEmailId, validateMongoId, handleValidationErrors, read, emailController.getRawEmail);

router.get("/email/:emailId/:email_id", emailAccessLimit, validateEmailId, validateMongoId, handleValidationErrors, read, emailController.getEmail);

router.post("/email/:emailId/:email_id/reply", emailAccessLimit, validateEmailId, validateMongoId, handleValidationErrors, own, emailController.sendReply);

router.post("/email/:emailId/:email_id/labels", emailAccessLimit, validateEmailId, validateMongoId, handleValidationErrors, read, updateLabels);
router.delete("/email/:emailId/:email_id/labels", emailAccessLimit, validateEmailId, validateMongoId, handleValidationErrors, read, updateLabels);

router.delete("/email/:emailId/:email_id", emailAccessLimit, validateEmailId, validateMongoId, handleValidationErrors, own, emailController.deleteEmail);

module.exports = router;
