# React Trash Mail quick start

To explore before signing up or installing anything, open the [interactive demo](https://jsmails.com/demo/) or jump to [Admin settings](https://jsmails.com/demo/#/admin?section=settings).

## Read your first message

1. Sign in with your existing account, or use an administrator’s invite to sign up.
2. On **Create an address**, copy the suggested address or edit the username and select an allowed domain.
3. Send a test message to that address from a mailbox you control. Choose **Open inbox**. New mail appears while the page is open.
4. Select a message. Use HTML or Text where available. External images load after consent. Open **Image details** when shown to see blocked remote images, available embedded images, and unresolved image references. Check the attachments below the message, or download the original .eml where available.
5. Use the inbox header for the QR code, Watch access, feeds, notifications and webhook settings when available. System-wide **All Mail** requires an administrator account.

Addresses on an allowed catch-all domain can be viewed by other accounts authorized for that domain. Keep sensitive mail in a domain with suitable access restrictions.

## Save a mailbox view

Set the search, read filter and sort order, then open **Saved views (this device)**, enter a name and choose **Save view**. Select a saved name to apply those settings and return to page one, or choose **Remove** to delete the preset. Each inbox and the administrator’s **All Mail** have separate saved views for your account. The browser stores view names and search text on this device. Clearing site data removes those views.

## Export an inbox

Choose **Export inbox as mbox** in the inbox header to download an mboxrd archive. The export considers the 25 most recently stored emails in that address. It skips messages whose original source is unavailable or whose encoded record would exceed the 10 MiB archive limit. The inbox reports the number skipped among those 25. Each exported record includes the original MIME content, with line endings converted to LF and mboxrd quoting added. The export preserves read status. Open the file in an mbox-compatible mail reader.

To include specific emails, check up to 25 rows and choose **Export selected as mbox**. Selection works across pages and filters within the inbox. The same 10 MiB cap applies. Clear the selection to start again. If any checked message has been deleted or has expired, update the selection before exporting.

Mail visibility follows the instance retention cutoff across inbox views, downloads, Watch, RSS, REST, MCP, and IMAP. Cleanup removes expired mail and its attachments separately. Older records without a usable message date keep their existing retention behavior.

## Preview a test message

Open **Settings → Test tools** and choose a local `.eml` file up to 1 MB. Administrators find **Test tools** in **Admin → Settings**. **Preview file** uploads it to your React Trash Mail instance for temporary MIME parsing. The preview shows available HTML and plain-text parts and counts attachments. Remote images stay blocked. The file is discarded after parsing and no mailbox receives a message. Use **Clear file** to remove the preview from the page.

## Self-host locally

Use the Docker Compose configuration in the repository root. The session secret must persist across restarts. Store it in a protected environment or a local untracked .env file.

```sh
export JWT_SECRET="$(openssl rand -hex 32)"
docker compose up -d
docker compose ps
curl -fsS http://localhost:4000/health
docker compose exec app pnpm create-invite-admin
```

Use the invite at http://localhost:4000/signup. Check the configured recipient domain in **Create an address**. The app listens for SMTP on host port 2525 in the supplied Compose file. To send a message through local SMTP using the standard Python library, replace the example recipient with the address shown in the app.

```sh
python3 - <<'PY'
from email.message import EmailMessage
from smtplib import SMTP
message = EmailMessage()
message["From"] = "sender@example.test"
message["To"] = "replace-me@your-configured-domain.example"
message["Subject"] = "React Trash Mail delivery check"
message.set_content("Your local SMTP receiver works.")
with SMTP("localhost", 2525, timeout=10) as client:
    client.send_message(message)
PY
```

For public mail, publish MX and address records, route external SMTP port 25 to the receiver, serve the web app over HTTPS and set the allowed domains in the container environment. A healthy HTTP endpoint verifies database access. An external test message also verifies DNS, firewall and SMTP routing. Back up the database and attachments together.

## Install and enable Web Push

Install React Trash Mail from a supported browser’s install menu. On iPhone/iPad, add it to the Home Screen and open the installed app. A network connection is needed to read mail. The service worker displays an offline retry page without storing mail or private links.

Web Push needs a stable VAPID key pair and a contact address. Generate the keys once with `docker compose exec app ./node_modules/.bin/web-push generate-vapid-keys`, store them as `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, and set `VAPID_SUBJECT` to an operator contact such as `mailto:postmaster@example.org`. Recreate the app container with these settings. Avoid committing keys. In a supported browser, choose **Notify me for this inbox** and grant permission. The bell toggles notifications for that inbox on the current device. The lock screen shows generic new-mail text. Once subscribed, select **Test notifications on this device** beside the bell to send a generic check through your existing subscription. The confirmation means the push service accepted the request. Look for the notification to confirm it reached the device.

## Connect other clients

- Pair a watch or subscribe to RSS from the inbox controls. Follow the [Watch and RSS guide](watch-rss.md).
- Read the [API and MCP quick start](integrations.md). Open **Settings → Integrations**, or **Admin → Settings → Integrations** if you are an administrator. The self-host operator must configure `INTEGRATIONS_ORIGIN` to the externally reachable HTTPS origin. Enter credentials only on the React Trash Mail origin and grant access to the intended inbox. Copy the remote MCP URL into a compatible client. Test with a disposable message and revoke the connection when finished.
- For incoming webhooks, select **Webhook settings** in the inbox. Configure an HTTPS destination and signing secret. Validate signatures at the receiver and deduplicate retries.

## Run the browser acceptance check

Install dependencies in both `mailserver` and `react` with `pnpm install --frozen-lockfile`. From `react`, run `pnpm run build` and `pnpm exec playwright install chromium firefox webkit`. From the repository root run `node scripts/browser-smoke.cjs chromium`, then repeat with `firefox` and `webkit`. To use installed Google Chrome set `CHROME_CHANNEL=chrome` for the chromium run. Each run starts a disposable MongoDB, SMTP and web service on loopback. It creates its own account and sends a synthetic message.

On macOS, the Playwright WebKit run disables service worker registration because the browser can terminate and reload the test page after an invalid IPC message. Chromium checks the offline fallback with the worker enabled. The automated notification check passes the server’s test payload to the service worker in a simulated delivery. Physical verification remains for iPhone Home Screen and Android installs. On each device, subscribe, run the test, and verify arrival with the app closed and the device locked. Open the notification, turn off the inbox subscription, and confirm the test is no longer available. [Related Playwright report](https://github.com/microsoft/playwright/issues/43010)

## Screens on desktop, phone and watch

These browser captures use synthetic mail delivered over local SMTP. The Watch reader runs with JavaScript disabled.

[Desktop All Mail](screenshots/all-mail.png) · [Phone message reader](screenshots/mobile-reader.png) · [Watch message reader](screenshots/watch.png)

### Save a test message

Open **Settings → Test tools** and preview an .eml file up to 1 MB. Select **Save to my test inbox** to keep the sanitized preview. **My test inbox** lists your saved messages so you can reopen or delete them. The same file is saved only once while it remains in your inbox.

Your test inbox holds up to ten messages for seven days per message. It has no SMTP address, and saved imports do not trigger delivery, forwarding, rules, webhooks, or notifications. The stored preview keeps the body and attachment names and counts. React Trash Mail discards the uploaded source and attachment files.

### Sync your theme

In **Settings → Appearance**, choose **System**, **Light**, or **Dark**. The default follows each device's system preference, and your signed-in choice is saved to your account. Theme changes while signed out are stored in your current browser.

## Interface language

Choose **Language** on the sign-in page or in Settings. English and Spanish cover sign-in and sign-up, primary navigation, address creation, the main inbox and reader controls, and selected Settings controls. The choice is saved on this device. The app uses the browser language on your first visit and falls back to English when a language or string is unavailable.

The browser smoke check covers the keyboard skip link, focus when opening a message, right-to-left positioning of the desktop navigation, and reader reflow at a 640-pixel viewport with doubled text size. After building the React app and installing Chromium with Playwright, run `node scripts/locale-smoke.cjs` from the repository root.
