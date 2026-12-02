const express = require("express");
const rateLimit = require("express-rate-limit");
const { ObjectId } = require("mongodb");
const { getDB } = require("../db");
const { authMiddleware } = require("../middleware/authMiddleware");
const { validateEmailId, handleValidationErrors } = require("../middleware/validationMiddleware");
const { vapidDetails, validEndpoint, subscriptionId, deliverPush } = require("../services/pushService");

const { requireMailboxAccess } = require("../services/privateMailboxService");

const router = express.Router();
router.use(authMiddleware);
const testInterval = 60_000;
const testRequests = rateLimit({ windowMs: testInterval, limit: 6, keyGenerator: (req) => req.user.id });
router.post("/:emailId/test", testRequests);
router.post("/:emailId/:action", validateEmailId, handleValidationErrors, requireMailboxAccess(), async (req, res) => {
  res.set("Cache-Control", "no-store");
  const { emailId, action } = req.params;
  const { endpoint, keys } = req.body || {};
  const vapid = vapidDetails();
  const subscriptions = getDB().collection("push_subscriptions");
  if (endpoint != null && !validEndpoint(endpoint)) return res.status(400).json({ message: "Unsupported push endpoint" });
  const _id = subscriptionId(req.user.id, emailId, endpoint);
  if (action === "status") {
    return res.json({ publicKey: vapid?.publicKey || null, subscribed: !!endpoint && !!await subscriptions.findOne({ _id }, { projection: { _id: 1 } }) });
  }
  if (!endpoint) return res.status(400).json({ message: "A browser subscription is required" });
  if (action === "disable") {
    await subscriptions.deleteOne({ _id });
    return res.sendStatus(204);
  }
  if (action === "test") {
    if (!vapid) return res.status(503).json({ message: "Push is unavailable" });
    const scope = { _id, userId: new ObjectId(req.user.id), inbox: emailId, "subscription.endpoint": endpoint };
    const now = new Date();
    const sub = await subscriptions.findOneAndUpdate(
      { ...scope, $or: [{ lastTestAt: { $exists: false } }, { lastTestAt: { $lte: new Date(now.getTime() - testInterval) } }] },
      { $set: { lastTestAt: now } },
      { projection: { subscription: 1 } }
    );
    if (!sub) {
      if (!await subscriptions.findOne(scope, { projection: { _id: 1 } })) {
        return res.status(404).json({ message: "This device is not subscribed to this inbox" });
      }
      return res.set("Retry-After", "60").status(429).json({ message: "Wait a minute before testing again" });
    }
    try {
      return await deliverPush(sub, { type: "device-test" }, vapid)
        ? res.sendStatus(204)
        : res.status(410).json({ message: "This device subscription has expired" });
    } catch {
      return res.status(502).json({ message: "The push service could not accept the test" });
    }
  }
  if (action !== "enable") return res.sendStatus(404);
  if (!vapid) return res.status(503).json({ message: "Push is unavailable" });
  if (typeof keys?.auth !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(keys.auth) ||
      typeof keys?.p256dh !== "string" || !/^[A-Za-z0-9_-]{87}$/.test(keys.p256dh)) {
    return res.status(400).json({ message: "Invalid browser subscription keys" });
  }
  await subscriptions.updateOne({ _id }, { $set: {
    userId: new ObjectId(req.user.id), inbox: emailId, subscription: { endpoint, keys: { auth: keys.auth, p256dh: keys.p256dh } }
  } }, { upsert: true });
  return res.sendStatus(204);
});
module.exports = router;
