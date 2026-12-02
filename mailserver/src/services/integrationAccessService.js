const { createHash, createHmac, randomBytes } = require("node:crypto");
const { ObjectId } = require("mongodb");
const validator = require("validator");
const { getDB } = require("../db");
const config = require("../config");
const { canAccessEmailDomain } = require("../middleware/validationMiddleware");
const errors = require("@modelcontextprotocol/sdk/server/auth/errors.js");
const auditService = require("./auditService");

const SCOPE = "inbox:read";
const DAY = 24 * 60 * 60 * 1000;
const ACCESS_SECONDS = 3600;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const freshSecret = () => randomBytes(32).toString("base64url");
const hash = (secret) => createHash("sha256").update(secret).digest("hex");
const after = (milliseconds) => new Date(Date.now() + milliseconds);
const grants = () => getDB().collection("integrationGrants");
const clients = () => getDB().collection("integrationClients");
const active = () => ({ $gt: new Date() });

function parseInbox(input) {
  if (typeof input !== "string") return null;
  const emailId = input.trim().toLowerCase();
  return emailId.length <= 254 && emailId.indexOf("@") === emailId.lastIndexOf("@") && validator.isEmail(emailId) ? emailId : null;
}

async function hasInboxAccess(grant, signal) {
  const user = await getDB()
    .collection("users")
    .findOne({ _id: grant.ownerId }, { projection: { disabled: 1, allowedDomains: 1 }, signal });
  return Boolean(user && !user.disabled && canAccessEmailDomain(grant.emailId, user));
}

const publicGrant = ({ _id, kind, emailId, name, expiresAt }) => ({
  id: _id.toHexString(),
  kind: kind === "rest" ? kind : "oauth",
  emailId,
  name,
  expiresAt,
});

async function listGrants(ownerId) {
  const rows = await grants()
    .find({ ownerId, kind: { $in: ["rest", "code", "oauth"] }, expiresAt: active() })
    .sort({ _id: -1 })
    .toArray();
  return rows.map(publicGrant);
}

async function deleteGrant(query, role) {
  const grant = await grants().findOneAndDelete(query);
  if (!grant) return false;
  await auditService.logActivity(grant.ownerId, "REVOKE_INTEGRATION", { grantId: grant._id }, role);
  return true;
}

function revokeGrant(ownerId, id, role) {
  return deleteGrant({ _id: id, ownerId }, role);
}

async function createRestGrant(ownerId, emailId, name, resource) {
  const token = freshSecret();
  const grant = { _id: new ObjectId(), kind: "rest", ownerId, emailId, name, resource, secretHash: hash(token), expiresAt: after(30 * DAY) };
  await grants().insertOne(grant);
  return { ...publicGrant(grant), token };
}

async function findAccess(kind, token, resource, signal) {
  if (typeof token !== "string" || !SECRET.test(token)) return null;
  const grant = await grants().findOne(
    {
      kind,
      resource,
      secretHash: hash(token),
      expiresAt: active(),
      ...(kind === "oauth" ? { accessExpiresAt: active() } : {}),
    },
    { signal }
  );
  return grant && (await hasInboxAccess(grant, signal)) ? grant : null;
}

function createOAuthProvider(resource, renderConsent) {
  function clientInfo(client) {
    if (!client || !client.client_secret_expires_at) return client;
    // SDK client authentication needs the original secret. Derive it without storing it.
    const client_secret = createHmac("sha256", config.jwtSecret).update(`mcp-client:${client.client_id}`).digest("hex");
    return { ...client, client_secret };
  }

  function validateRequest(target, scopes = []) {
    if (target && target.href !== resource) throw new errors.InvalidTargetError("Use the advertised MCP resource URL.");
    if (scopes.some((scope) => scope !== SCOPE)) throw new errors.InvalidScopeError("Only inbox:read is available.");
  }

  function issueTokens() {
    const access_token = freshSecret();
    const refresh_token = freshSecret();
    return {
      result: { access_token, refresh_token, token_type: "Bearer", expires_in: ACCESS_SECONDS, scope: SCOPE },
      update: { secretHash: hash(access_token), refreshHash: hash(refresh_token), accessExpiresAt: after(ACCESS_SECONDS * 1000) },
    };
  }

  function codeQuery(client, code) {
    if (!SECRET.test(code)) throw new errors.InvalidGrantError("Authorization code is invalid or expired.");
    return { kind: "code", clientId: client.client_id, resource, secretHash: hash(code), expiresAt: active() };
  }

  return {
    clientsStore: {
      async getClient(id) {
        if (!/^[a-f0-9-]{36}$/.test(id)) return undefined;
        const row = await clients().findOne({ _id: id });
        return clientInfo(row?.metadata);
      },

      async registerClient(client) {
        const authMethod = client.token_endpoint_auth_method || "client_secret_post";
        if (!["none", "client_secret_post"].includes(authMethod)) {
          throw new errors.InvalidClientMetadataError("Use none or client_secret_post token endpoint authentication.");
        }
        if (!client.redirect_uris.length || client.redirect_uris.length > 10 || !client.redirect_uris.every(validRedirect)) {
          throw new errors.CustomOAuthError("invalid_redirect_uri", "Register an HTTPS or HTTP loopback callback without credentials or fragments.");
        }
        if (
          client.grant_types?.some((grant) => !["authorization_code", "refresh_token"].includes(grant)) ||
          client.response_types?.some((type) => type !== "code")
        ) {
          throw new errors.InvalidClientMetadataError("Use authorization code flow.");
        }
        const metadata = {
          client_id: client.client_id,
          client_id_issued_at: client.client_id_issued_at,
          client_name: client.client_name?.trim().slice(0, 80) || "MCP client",
          redirect_uris: client.redirect_uris,
          token_endpoint_auth_method: authMethod,
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          ...(client.client_secret_expires_at ? { client_secret_expires_at: client.client_secret_expires_at } : {}),
        };
        await clients().insertOne({ _id: metadata.client_id, metadata });
        return clientInfo(metadata);
      },
    },

    async authorize(client, params, res) {
      validateRequest(params.resource, params.scopes);
      if (!validRedirect(params.redirectUri) || !SECRET.test(params.codeChallenge)) {
        throw new errors.InvalidRequestError("Invalid callback or S256 code challenge.");
      }
      const consent = freshSecret();
      await grants().insertOne({
        kind: "pending",
        secretHash: hash(consent),
        clientId: client.client_id,
        name: client.client_name,
        redirectUri: params.redirectUri,
        codeChallenge: params.codeChallenge,
        state: params.state ?? null,
        resource,
        expiresAt: after(10 * 60 * 1000),
      });
      renderConsent(res, consent, client.client_name, new URL(params.redirectUri).origin);
    },

    async challengeForAuthorizationCode(client, code) {
      const grant = await grants().findOne(codeQuery(client, code));
      if (!grant || !(await hasInboxAccess(grant))) throw new errors.InvalidGrantError("Authorization code is invalid or expired.");
      return grant.codeChallenge;
    },

    async exchangeAuthorizationCode(client, code, _verifier, redirectUri, target) {
      validateRequest(target);
      if (!redirectUri) throw new errors.InvalidGrantError("Use the original redirect URI.");
      const { result, update } = issueTokens();
      const grant = await grants().findOneAndUpdate(
        { ...codeQuery(client, code), redirectUri },
        { $set: { ...update, kind: "oauth", expiresAt: after(30 * DAY) }, $unset: { redirectUri: "", codeChallenge: "" } }
      );
      if (!grant) throw new errors.InvalidGrantError("Authorization code is invalid or expired.");
      return result;
    },

    async exchangeRefreshToken(client, token, scopes, target) {
      validateRequest(target, scopes);
      if (!SECRET.test(token)) throw new errors.InvalidGrantError("Refresh token is invalid or expired.");
      const query = { kind: "oauth", clientId: client.client_id, resource, refreshHash: hash(token), expiresAt: active() };
      const grant = await grants().findOne(query);
      if (!grant || !(await hasInboxAccess(grant))) throw new errors.InvalidGrantError("Refresh token is invalid or expired.");
      const { result, update } = issueTokens();
      update.accessExpiresAt = new Date(Math.min(grant.expiresAt.getTime(), update.accessExpiresAt.getTime()));
      const updated = await grants().updateOne({ ...query, _id: grant._id }, { $set: update });
      if (!updated.modifiedCount) throw new errors.InvalidGrantError("Refresh token is invalid or expired.");
      result.expires_in = Math.ceil((update.accessExpiresAt.getTime() - Date.now()) / 1000);
      return result;
    },

    async verifyAccessToken(token) {
      const grant = await findAccess("oauth", token, resource);
      if (!grant) throw new errors.InvalidTokenError("Invalid or expired inbox access token");
      return {
        token,
        clientId: grant.clientId,
        scopes: [SCOPE],
        resource: new URL(resource),
        expiresAt: grant.accessExpiresAt.getTime() / 1000,
        extra: { emailId: grant.emailId },
      };
    },

    async revokeToken(client, { token }) {
      if (!SECRET.test(token)) return;
      const tokenHash = hash(token);
      await deleteGrant({
        kind: "oauth",
        clientId: client.client_id,
        resource,
        $or: [{ secretHash: tokenHash }, { refreshHash: tokenHash }],
      });
    },
  };
}

function validRedirect(value) {
  if (typeof value !== "string" || value.length > 2048 || !URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    !value.includes("#") &&
    !["code", "state", "error", "error_description", "error_uri"].some((key) => url.searchParams.has(key)) &&
    (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  );
}

async function finishConsent({ consent, ownerId, emailId, resource }) {
  if (typeof consent !== "string" || !SECRET.test(consent)) return null;
  const query = { kind: "pending", resource, secretHash: hash(consent), expiresAt: active() };
  const code = emailId ? freshSecret() : null;
  const grant = code
    ? await grants().findOneAndUpdate(query, {
        $set: { secretHash: hash(code), kind: "code", ownerId, emailId, expiresAt: after(5 * 60 * 1000) },
        $unset: { state: "" },
      })
    : await grants().findOneAndDelete(query);
  if (!grant) return null;
  const redirect = new URL(grant.redirectUri);
  if (code) redirect.searchParams.set("code", code);
  else redirect.searchParams.set("error", "access_denied");
  if (grant.state !== null) redirect.searchParams.set("state", grant.state);
  return redirect.href;
}

module.exports = { SCOPE, parseInbox, listGrants, revokeGrant, createRestGrant, findAccess, createOAuthProvider, finishConsent, validRedirect };
