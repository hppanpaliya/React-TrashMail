const express = require("express");
const { ObjectId } = require("mongodb");
const validator = require("validator");
const { getDB } = require("../db");
const { authMiddleware } = require("../middleware/authMiddleware");
const { mailboxRole } = require("../services/privateMailboxService");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");

const router = express.Router();
const MAX_PINS = 20;
const MAX_NAME_LENGTH = 60;
const pinProjection = { pinnedInboxes: 1 };

router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, authMiddleware);

router.get("/", async (req, res) => {
  const user = await getDB().collection("users").findOne({ _id: new ObjectId(req.user.id) }, { projection: pinProjection });
  return res.json(user?.pinnedInboxes || []);
});

function validateAddress(req, res, next) {
  const address = req.params.emailId.toLowerCase();
  if (address.length > 254 || !validator.isEmail(address)) {
    return res.status(400).json({ error: "Invalid inbox address." });
  }
  req.inboxAddress = address;
  next();
}

router.put("/:emailId", validateAddress, async (req, res) => {
  const address = req.inboxAddress;
  if (!canAccessEmailDomain(address, req.user)) {
    return res.status(403).json({ error: "This inbox domain is unavailable for your account." });
  }

  if (!await mailboxRole(address, req.user)) return res.sendStatus(404);

  const name = req.body?.name;
  if (typeof name !== "string" || name.trim().length > MAX_NAME_LENGTH) {
    return res.status(400).json({ error: `Enter an inbox name of up to ${MAX_NAME_LENGTH} characters.` });
  }

  const pins = { $ifNull: ["$pinnedInboxes", []] };
  const user = await getDB().collection("users").findOneAndUpdate(
    {
      _id: new ObjectId(req.user.id),
      $or: [
        { "pinnedInboxes.address": address },
        { [`pinnedInboxes.${MAX_PINS - 1}`]: { $exists: false } },
      ],
    },
    [{
      $set: {
        pinnedInboxes: {
          $concatArrays: [
            { $literal: [{ address, name: name.trim() }] },
            { $filter: { input: pins, cond: { $ne: ["$$this.address", { $literal: address }] } } },
          ],
        },
      },
    }],
    { returnDocument: "after", projection: pinProjection }
  );

  if (!user) return res.status(409).json({ error: `You can pin up to ${MAX_PINS} inboxes.` });
  return res.json(user.pinnedInboxes);
});

router.delete("/:emailId", validateAddress, async (req, res) => {
  const user = await getDB().collection("users").findOneAndUpdate(
    { _id: new ObjectId(req.user.id) },
    { $pull: { pinnedInboxes: { address: req.inboxAddress } } },
    { returnDocument: "after", projection: pinProjection }
  );
  return res.json(user?.pinnedInboxes || []);
});

module.exports = router;
