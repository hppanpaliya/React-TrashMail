const crypto = require("node:crypto");
const webpush = require("web-push");
const { getDB } = require("../db");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");

function vapidDetails() {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = process.env;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

// Browser-issued endpoints only. Push registration must never become an arbitrary HTTP relay.
function validEndpoint(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      !url.hash && url.pathname.length > 1 && (
        url.hostname === "fcm.googleapis.com" || url.hostname === "web.push.apple.com" ||
        url.hostname.endsWith(".push.apple.com") || url.hostname === "updates.push.services.mozilla.com" ||
        url.hostname.endsWith(".push.services.mozilla.com") || url.hostname.endsWith(".notify.windows.com")
      );
  } catch { return false; }
}

function subscriptionId(userId, inbox, endpoint) {
  return crypto.createHash("sha256").update(JSON.stringify([userId, inbox, endpoint])).digest("hex");
}

async function notifyInbox(inbox, messageId) {
  const vapid = vapidDetails();
  if (!vapid) return;
  const db = getDB();
  const subscriptions = db.collection("push_subscriptions");
  for await (const sub of subscriptions.find({ inbox })) {
    const owner = await db.collection("users").findOne({ _id: sub.userId }, { projection: { disabled: 1, allowedDomains: 1 } });
    if (!owner || owner.disabled || !canAccessEmailDomain(inbox, owner)) {
      await subscriptions.deleteOne({ _id: sub._id });
      continue;
    }
    try {
      await webpush.sendNotification(sub.subscription, JSON.stringify({ inbox, messageId }), {
        vapidDetails: vapid, TTL: 300, timeout: 5000
      });
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) await subscriptions.deleteOne({ _id: sub._id });
      else console.warn("Push delivery failed", err.statusCode || "network error");
    }
  }
}

module.exports = { vapidDetails, validEndpoint, subscriptionId, notifyInbox };
