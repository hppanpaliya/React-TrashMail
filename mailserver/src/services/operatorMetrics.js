const { getDB } = require("../db");

const HOUR_MS = 3_600_000;
const hour = (now) => Math.floor(now / HOUR_MS) * HOUR_MS;
const collection = () => getDB().collection("operatorMetrics");

async function recordSmtpProcessing(elapsedMs, accepted) {
  const bucket = hour(Date.now());
  await collection().updateOne(
    { _id: `smtp:${bucket}` },
    {
      $setOnInsert: { bucket, expiresAt: new Date(bucket + 48 * HOUR_MS) },
      $inc: { processed: 1, failed: accepted ? 0 : 1, totalMs: elapsedMs },
    },
    { upsert: true }
  );
}

async function recordCleanup(status) {
  const now = new Date();
  await collection().updateOne(
    { _id: "cleanup" },
    {
      $set: { lastRunAt: now, status },
      ...(status === "ok" ? { $max: { lastSucceededAt: now } } : {}),
    },
    { upsert: true }
  );
}

async function operatorOverview(now = new Date()) {
  const metrics = collection();
  const [[smtp], [webhooks], cleanup] = await Promise.all([
    metrics
      .aggregate([
        { $match: { bucket: { $gte: hour(now.getTime()) - 23 * HOUR_MS } } },
        { $group: { _id: null, processed: { $sum: "$processed" }, failed: { $sum: "$failed" }, totalMs: { $sum: "$totalMs" } } },
      ])
      .toArray(),
    getDB()
      .collection("webhooks")
      .aggregate([
        {
          $group: {
            _id: null,
            configured: { $sum: 1 },
            attempted: { $sum: { $cond: [{ $in: ["$lastStatus", ["success", "failed"]] }, 1, 0] } },
            failing: { $sum: { $cond: [{ $eq: ["$lastStatus", "failed"] }, 1, 0] } },
            disabledAfterFailures: {
              $sum: {
                $cond: [
                  { $and: [{ $eq: ["$enabled", false] }, { $eq: ["$disabledReason", "auto-disabled after repeated delivery failures"] }] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray(),
    metrics.findOne({ _id: "cleanup" }),
  ]);

  return {
    smtp: {
      processed: smtp?.processed ?? 0,
      failed: smtp?.failed ?? 0,
      averageMs: smtp?.processed ? Math.round(smtp.totalMs / smtp.processed) : null,
    },
    webhooks: {
      configured: webhooks?.configured ?? 0,
      attempted: webhooks?.attempted ?? 0,
      failing: webhooks?.failing ?? 0,
      disabledAfterFailures: webhooks?.disabledAfterFailures ?? 0,
    },
    cleanup: {
      status: cleanup?.status ?? null,
      lastRunAt: cleanup?.lastRunAt ?? null,
      lastSucceededAt: cleanup?.lastSucceededAt ?? null,
      lagMs: cleanup?.lastSucceededAt ? Math.max(0, now.getTime() - cleanup.lastSucceededAt.getTime()) : null,
    },
  };
}

module.exports = { recordSmtpProcessing, recordCleanup, operatorOverview };
