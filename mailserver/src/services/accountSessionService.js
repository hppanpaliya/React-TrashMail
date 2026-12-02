const jwt = require("jsonwebtoken");
const config = require("../config");

function issueAccountToken(user, credential = {}) {
  return jwt.sign({
    user: { id: user._id, username: user.username, role: user.role || "user" },
    ...credential,
  }, config.jwtSecret, { expiresIn: config.jwtExpiry });
}

function hasCurrentCredential(claims, user) {
  return !claims.passkey || (Boolean(config.passkeyOrigin) &&
    user.passkeys?.some(({ _id }) => _id.toString() === claims.passkey));
}

module.exports = { issueAccountToken, hasCurrentCredential };
