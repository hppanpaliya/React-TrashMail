const jwt = require("jsonwebtoken");
const config = require("../config");

function issueAccountToken(user, credential = {}) {
  return jwt.sign({
    user: { id: user._id, username: user.username, role: user.role || "user" },
    ...credential,
  }, config.jwtSecret, { expiresIn: config.jwtExpiry });
}

function hasCurrentCredential(claims, user) {
  if (claims.passkey) {
    return Boolean(config.passkeyIndexesReady && config.passkeyOrigin) && user.passkeys?.some(({ _id }) => _id.toString() === claims.passkey);
  }
  if (claims.sso) {
    const identity = user.ssoIdentity;
    return Boolean(config.oidcIndexesReady && config.oidcOrigin && config.oidcClientSecret && identity?.id?.toString() === claims.sso &&
      identity.issuer === config.oidcIssuer && identity.clientId === config.oidcClientId);
  }
  return true;
}

module.exports = { issueAccountToken, hasCurrentCredential };
