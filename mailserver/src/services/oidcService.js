const oidc = require("openid-client");
const config = require("../config");
const { publicOrigin } = require("./accountIdentityOrigin");

let cachedClient;

function oidcSettings() {
  const { oidcIssuer, oidcClientId, oidcClientSecret, oidcIndexesReady } = config;
  const origin = publicOrigin(config.oidcOrigin);
  if (!oidcIndexesReady || !origin || !oidcIssuer || !oidcClientId || !oidcClientSecret) return null;
  let issuer;
  try {
    issuer = new URL(oidcIssuer);
  } catch {
    return null;
  }
  const localTest = process.env.NODE_ENV === "test" && issuer.hostname === "localhost" && issuer.protocol === "http:";
  if ((issuer.protocol !== "https:" && !localTest) || issuer.search || issuer.hash || issuer.username || issuer.password) return null;
  return {
    origin, issuer, oidcIssuer, oidcClientId, oidcClientSecret, localTest,
    redirectUri: new URL("/api/auth/sso/callback", origin).href,
  };
}

function discoverClient(settings) {
  const { issuer, oidcIssuer, oidcClientId, oidcClientSecret, localTest } = settings;
  const key = JSON.stringify([oidcIssuer, oidcClientId, oidcClientSecret]);
  if (cachedClient?.key === key) return cachedClient.client;
  const execute = [oidc.enableNonRepudiationChecks];
  if (localTest) execute.push(oidc.allowInsecureRequests);
  const client = oidc.discovery(issuer, oidcClientId, undefined,
    oidc.ClientSecretBasic(oidcClientSecret), { timeout: 8, execute }).then((instance) => {
    const metadata = instance.serverMetadata();
    if (metadata.issuer !== oidcIssuer) throw new Error("Unexpected OIDC issuer");
    const endpoints = [metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri];
    if (endpoints.some((value) => !value || (!localTest && new URL(value).protocol !== "https:"))) {
      throw new Error("OIDC requires HTTPS authorization, token and key endpoints");
    }
    return instance;
  }).catch((error) => {
    if (cachedClient?.client === client) cachedClient = null;
    throw error;
  });
  cachedClient = { key, client };
  return client;
}

async function startAuthorization(settings) {
  const client = await discoverClient(settings);
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const verifier = oidc.randomPKCECodeVerifier();
  const redirectUrl = oidc.buildAuthorizationUrl(client, {
    redirect_uri: settings.redirectUri, scope: "openid", response_mode: "query", state, nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: "S256",
  });
  return { state, nonce, verifier, redirectUrl: redirectUrl.href };
}

async function resolveAuthorization(settings, flow, callback) {
  const client = await discoverClient(settings);
  const tokens = await oidc.authorizationCodeGrant(client, callback, {
    pkceCodeVerifier: flow.verifier, expectedNonce: flow.nonce, expectedState: flow.state, idTokenExpected: true,
  });
  const claims = tokens.claims();
  if (claims?.iss !== settings.oidcIssuer || typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) {
    throw new Error("Invalid OIDC identity");
  }
  return { issuer: claims.iss, subject: claims.sub };
}

module.exports = { oidcSettings, startAuthorization, resolveAuthorization };
