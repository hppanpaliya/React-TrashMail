# Account sign-in methods

Your JSMails username and password work with every sign-in configuration. Use an invite to create an account. Keep your password for recovery if you lose access to another sign-in method.

## Passkeys

When your server has enabled passkeys, open **Settings → Passkeys**, enter a name you will recognize, and select **Add passkey**. Follow your browser or device prompt to verify that it is you. On the sign-in page, select **Sign in with a passkey**. Your device or security key will ask you to select and verify a passkey.

If a device is lost, sign in with your password or another passkey and select **Revoke** for the lost device. This removes the passkey from JSMails and ends sessions created with it on their next authenticated request. You can also remove the saved passkey from the device or password manager. Each account can store up to ten passkeys.

### Server configuration

Set `PASSKEY_ORIGIN` to one exact HTTPS origin where users open JSMails, such as `https://mail.example.com`, with no path or trailing slash. The origin hostname is the relying party ID. Every browser must use the configured origin. Development allows an exact `http://localhost` origin including its port, if any. Leave `PASSKEY_ORIGIN` unset to disable passkey enrollment and sign-in. Changing the hostname requires new passkeys.

After building the React app and installing Chromium with Playwright, run `node scripts/passkey-smoke.cjs` from the repository root. The smoke test enrolls, signs in and revokes using a virtual authenticator and disposable local data.
