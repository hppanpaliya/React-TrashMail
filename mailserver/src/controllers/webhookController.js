const { ObjectId } = require("mongodb");
const webhookService = require("../services/webhookService");
const auditService = require("../services/auditService");

// Public response shape. The secret itself is NEVER returned, only whether
// one is configured.
const toResponse = (doc) => ({
  url: doc.url,
  enabled: doc.enabled,
  hasSecret: Boolean(doc.secret),
  lastStatus: doc.lastStatus || null,
  lastError: doc.lastStatus === "failed" ? "Webhook delivery failed" : null,
  lastDeliveredAt: doc.lastDeliveredAt || null,
  lastAttemptAt: doc.lastAttemptAt || (doc.lastStatus === "success" ? doc.lastDeliveredAt : null) || null,
  lastAttempts: doc.lastAttempts || null,
  lastDeliveryKind: doc.lastDeliveryKind || null,
  deliveryHistory: (doc.deliveryHistory || []).slice(0, 10).map(({ status, kind, attempts, at, eventId, replayUntil, replayedAt }) => ({
    status, kind, attempts, at,
    ...(eventId ? { eventId, replayAvailable: doc.enabled && Boolean(!replayedAt && replayUntil > new Date()) } : {}),
  })),
});

const webhookQuery = (req, emailId) => ({
  emailId,
  ...(req.mailboxRole === "owner" ? { privateOwnerId: new ObjectId(req.user.id) } : {}),
});

const webhookController = {
  getWebhook: async (req, res) => {
    try {
      const emailId = req.params.emailId.toLowerCase();
      const webhook = await webhookService.getWebhooksCollection().findOne(webhookQuery(req, emailId));
      if (!webhook) {
        return res.status(404).json({ message: "No webhook configured" });
      }
      res.set("Cache-Control", "private, no-store").status(200).json(toResponse(webhook));
    } catch (error) {
      console.error("Error fetching webhook:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  },

  upsertWebhook: async (req, res) => {
    try {
      const emailId = req.params.emailId.toLowerCase();
      const { url, secret, enabled } = req.body;

      const collection = webhookService.getWebhooksCollection();
      const existing = await collection.findOne(webhookQuery(req, emailId));

      const set = {
        url,
        enabled: enabled === undefined ? (existing ? existing.enabled : true) : enabled === true || enabled === "true",
        updatedAt: new Date(),
      };
      const unset = {};
      if (!existing || existing.url !== url || typeof secret === "string") {
        set.configurationId = new ObjectId();
        Object.assign(unset, {
          lastStatus: "", lastError: "", lastDeliveredAt: "", lastAttemptAt: "", lastAttempts: "",
          lastDeliveryKind: "", consecutiveFailures: "", disabledReason: "", deliveryHistory: "",
        });
      }
      if (secret === "") unset.secret = "";
      else if (typeof secret === "string") set.secret = secret;

      let saved;
      if (existing) {
        const update = { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) };
        saved = await collection.findOneAndUpdate(
          { ...webhookQuery(req, emailId), ...webhookService.configurationQuery(existing) },
          update, { returnDocument: "after" },
        );
        if (!saved) return res.status(409).json({ message: "Webhook configuration changed. Reload and try again." });
      } else {
        saved = { ...webhookQuery(req, emailId), ...set, createdBy: new ObjectId(req.user.id), createdAt: new Date() };
        await collection.insertOne(saved);
      }

      await auditService.logActivity(new ObjectId(req.user.id), "WEBHOOK_CONFIGURED", { emailId }, req.user.role);

      res.status(200).json(toResponse(saved));
    } catch (error) {
      if (error.code === 11000) return res.status(409).json({ message: "Webhook configuration changed. Reload and try again." });
      console.error("Error saving webhook:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  },

  deleteWebhook: async (req, res) => {
    try {
      const emailId = req.params.emailId.toLowerCase();
      const result = await webhookService.getWebhooksCollection().deleteOne(webhookQuery(req, emailId));
      if (result.deletedCount === 0) {
        return res.status(404).json({ message: "No webhook configured" });
      }

      await auditService.logActivity(new ObjectId(req.user.id), "WEBHOOK_DELETED", { emailId }, req.user.role);

      res.status(200).json({ message: "Webhook deleted successfully" });
    } catch (error) {
      console.error("Error deleting webhook:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  },

  replayWebhook: async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const { emailId, eventId } = req.params;
    const webhook = await webhookService.getWebhooksCollection().findOne(webhookQuery(req, emailId));
    const outcome = webhook && await webhookService.replayFailedEvent(webhook, eventId);
    if (!outcome) return res.status(404).json({ message: "This webhook delivery is unavailable for replay." });
    await auditService.logActivity(
      new ObjectId(req.user.id), "WEBHOOK_REPLAY", { emailId, eventId, ok: outcome.ok }, req.user.role,
    );
    return res.json({ ok: outcome.ok });
  },

  testWebhook: async (req, res) => {
    try {
      const emailId = req.params.emailId.toLowerCase();
      const webhook = await webhookService.getWebhooksCollection().findOne(webhookQuery(req, emailId));
      if (!webhook) {
        return res.status(404).json({ message: "No webhook configured" });
      }

      // Single attempt, no retries; uses the exact same delivery path
      // (signature, headers, SSRF checks) as real email deliveries.
      const outcome = await webhookService.sendTestDelivery(webhook);

      // Detailed status/error stays server-side (logs + audit) only: echoing
      // it to the caller would turn this endpoint into an SSRF status oracle
      // (port scan, internal-IP disclosure) since the URL is user-chosen.
      if (!outcome.ok) {
        console.error(`Webhook test failed for ${emailId}: ${outcome.error}`);
      }
      await auditService.logActivity(
        new ObjectId(req.user.id),
        "WEBHOOK_TEST",
        { emailId, ok: outcome.ok, status: outcome.status ?? null, error: outcome.ok ? null : outcome.error },
        req.user.role
      );

      if (outcome.ok) {
        return res.status(200).json({ ok: true });
      }
      res.status(200).json({ ok: false, error: "Webhook test delivery failed" });
    } catch (error) {
      console.error("Error testing webhook:", error);
      res.status(500).json({ message: "Internal server error" });
    }
  },
};

module.exports = { webhookController };
