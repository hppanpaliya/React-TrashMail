# Account sign-in methods

Your React Trash Mail username and password work with every sign-in configuration. Use an invite to create an account. Keep your password for recovery if you lose access to another sign-in method.

## Passkeys

When your server has enabled passkeys, open **Settings → Passkeys**, enter a name you will recognize, and select **Add passkey**. Follow your browser or device prompt to verify that it is you. On the sign-in page, select **Sign in with a passkey**. Your device or security key will ask you to select and verify a passkey.

If a device is lost, sign in with your password or another passkey and select **Revoke** for the lost device. This removes the passkey from React Trash Mail and ends sessions created with it on their next authenticated request. You can also remove the saved passkey from the device or password manager. Each account can store up to ten passkeys.

### Server configuration

Set `PASSKEY_ORIGIN` to one exact HTTPS origin where users open React Trash Mail, such as `https://mail.example.com`, with no path or trailing slash. The origin hostname is the relying party ID. Every browser must use the configured origin. Development allows an exact `http://localhost` origin including its port, if any. Leave `PASSKEY_ORIGIN` unset to disable passkey enrollment and sign-in. Changing the hostname requires new passkeys.

After building the React app and installing Chromium with Playwright, run `node scripts/passkey-smoke.cjs` from the repository root. The smoke test enrolls, signs in and revokes using a virtual authenticator and disposable local data.

## Team SSO

If your server offers **Team SSO**, first sign in to your React Trash Mail account with your username and password. In **Settings → Team SSO**, select **Link team account** and sign in to your team's identity provider. Once linked, select **Sign in with team SSO** on the React Trash Mail sign-in page.

Team SSO uses your provider's issuer and permanent account ID. Each team identity links to one existing, invite-created React Trash Mail account. To disconnect it, select **Unlink team account** in Settings. Unlinking ends sessions created with that team identity on their next authenticated request. You can still sign in with your password or another enrolled method.

Open inbox, All Mail, and audit-log streams recheck account and sign-in access before delivering each event. Removing an account, disabling it, or revoking the credential that started the stream closes it before the next event is sent. Demoting an administrator closes their All Mail and audit-log streams before another event is sent.

### Server configuration

Register a confidential web client with one OpenID Connect issuer. Enable the authorization-code grant with PKCE S256, signed ID tokens and `client_secret_basic` token endpoint authentication. Use the callback URL `https://mail.example.com/api/auth/sso/callback`, replacing the origin with the exact HTTPS address where you host both the app and API.

Set these values in the mailserver environment.

| Variable | Value |
| --- | --- |
| `OIDC_ORIGIN` | The exact app origin, such as `https://mail.example.com`, without a path or trailing slash |
| `OIDC_ISSUER` | The exact issuer from the provider's OpenID discovery metadata |
| `OIDC_CLIENT_ID` | The client ID from the provider |
| `OIDC_CLIENT_SECRET` | The confidential client secret, stored on the server |

Leave the variables unset to keep team SSO disabled. If you change the issuer or client ID, users can sign in with their password and unlink the previous identity before linking a new one. The disposable provider tests run with `pnpm test --runInBand src/__tests__/integration/oidc.test.js` in `mailserver`.
