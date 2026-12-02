const { getEffectiveRetentionDays } = require("./settingsService");

function retentionCutoff(days, now = new Date()) {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - days);
  return cutoff;
}

function expirationConditions(days, now = new Date()) {
  return [{ date: { $lt: retentionCutoff(days, now) } }, { privateExpiresAt: { $lte: now } }];
}

// MongoDB type-brackets date comparisons, so undated and other legacy rows
// stay readable until the same predicate would make the cleanup job delete them.
async function retainedMail(days) {
  return { $nor: expirationConditions(days ?? (await getEffectiveRetentionDays())) };
}

module.exports = { retentionCutoff, expirationConditions, retainedMail };
