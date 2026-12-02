# React Trash Mail

A self-hosted disposable email workspace. Generate an address, receive a message over SMTP, and open it in a live inbox. Use a catch-all address for a quick test, or create an expiring private mailbox and choose who can read it.

**[Launch the interactive demo →](https://jsmails.com/demo/)** · [Jump to Admin settings](https://jsmails.com/demo/#/admin?section=settings) · [15-second walkthrough](#watch-the-walkthrough) · [Self-host locally](#self-host-locally)

[![The Juniper Coffee receipt in the React Trash Mail dark-mode desktop reader](docs/screenshots/showcase-reader.png)](https://jsmails.com/demo/#/inbox/studio%40demo.example/coffee-receipt)

## Take the tour

The demo opens on **All Mail** as a fictional administrator. It runs the same React pages as the live app. You can edit settings, revoke a sample credential, read mail, or delete a sample message. Changes stay in the tab and reset when you reload. No sign-in is required.

| Start here | Try this |
| --- | --- |
| [Sample inbox](https://jsmails.com/demo/#/inbox/studio%40demo.example) | Open the Juniper Coffee receipt. Switch between HTML, text, and source, then go back to the message list. |
| [Generate an address](https://jsmails.com/demo/#/generate) | Choose a domain, pin an address, or create a private mailbox with an expiration date. |
| [Admin dashboard](https://jsmails.com/demo/#/admin) | Check delivery health, search the audit log, inspect a conflict, and try user and invite management. All ten admin sections are available. |
| [System settings](https://jsmails.com/demo/#/admin?section=settings) | Change retention, inspect sample MX and TXT records, or try the API key and connection controls. |
| [Empty inbox](https://jsmails.com/demo/#/inbox/empty%40demo.example) | See the waiting state. Use **View as** to explore member permissions or the signed-out experience. |

[![React Trash Mail Admin Overview with delivery health and the full admin navigation](docs/screenshots/showcase-admin.png)](https://jsmails.com/demo/#/admin)

### Watch the walkthrough

In 15 seconds, open a receipt, visit Admin Overview, and check the sample domain’s MX record. [Download the MP4 video](https://raw.githubusercontent.com/hppanpaliya/React-TrashMail/main/docs/media/product-tour.mp4)

<details>
<summary>Show the animated preview</summary>

![Recorded preview of the React Trash Mail product tour](docs/media/product-tour.gif)

</details>

### On a phone and a watch

| Mobile inbox | Watch reader |
| --- | --- |
| <img src="docs/screenshots/showcase-mobile.png" alt="Mobile inbox with sample messages, address actions and bottom navigation" width="275"> | <img src="docs/screenshots/watch.png" alt="Compact, text-first Watch reader showing a sample message" width="190"> |
| Copy or share an address, open an attachment, and return to your filtered list. | Scan or share a pairing link, tap **Pair watch**, and read mail with JavaScript disabled on the live service. |

## What you can build with it

| Workflow | Capabilities |
| --- | --- |
| Receive and organize mail | Live delivery over server-sent events, search, read filters, private labels, named views, pinned inboxes, and automatic labeling rules with preview and undo. [Labels and rules](docs/message-labels.md) |
| Read and test email | Sandboxed HTML with remote-image consent, text and original source, inline-image diagnostics, attachment previews and downloads. Import a fictional or test `.eml` into your isolated test inbox, or export selected mail as an mbox archive. [Mailbox quick start](docs/quick-start.md) |
| Share access | Private mailbox owners grant reader access and set expiration. Catch-all addresses use the installation’s domain permissions. Forwarding and replies use an explicitly configured outbound relay. [Ownership, sharing and delivery](docs/private-mailboxes.md) |
| Use another device | Pair a script-free Watch reader, subscribe to a revocable private RSS feed, install the PWA, or opt into notifications per inbox and device. Generate and copy addresses from the browser toolbar. [Watch and RSS](docs/watch-rss.md) · [Browser extension](docs/browser-extension.md) |
| Automate a test | REST scripts and compatible MCP clients can search, read, or wait for mail in an authorized inbox. Signed webhooks support retries, delivery history, and replay of eligible failures. [API and MCP quick start](docs/integrations.md) |
| Operate an installation | Manage invites, users, account domains, access conflicts, retention and SMTP health. MX checks show where senders route mail. Optional TXT verification records evidence of DNS control. [Admin overview](docs/operator-overview.md) · [Domain setup](docs/domain-setup.md) |
| Connect accounts and mail clients | Password and invite-based sign-up are built in. Operators can enable passkeys, team OIDC SSO, and TLS-only read-only IMAP for private mailboxes. [Account sign-in](docs/account-sign-in.md) · [IMAP setup](docs/imap.md) |

## Self-host locally

With Docker Compose and OpenSSL installed, run the following from a fresh checkout. Keep the generated `JWT_SECRET` in your deployment’s protected environment so sessions survive container recreation.

```sh
git clone https://github.com/hppanpaliya/React-TrashMail.git
cd React-TrashMail
export JWT_SECRET="$(openssl rand -hex 32)"
docker compose up -d
docker compose ps
curl -fsS http://localhost:4000/health
docker compose exec app pnpm create-invite-admin
```

Open [local sign-up](http://localhost:4000/signup) and use the printed invite. The supplied Compose file exposes the web app on port **4000** and local SMTP on **2525**. It runs MongoDB alongside the app and mounts `mailserver/attachments/` for attachment files. The [quick start](docs/quick-start.md) includes a test message you can send through local SMTP.

For internet-facing email, configure your own recipient domains and route public SMTP port 25 to the receiver. If mail already arrives, an “awaiting TXT” status only refers to the optional ownership check. [Domain and DNS guide](docs/domain-setup.md) · [Backup and restore](docs/backup-restore.md)

<details>
<summary>Deployment settings and troubleshooting</summary>

| Setting | What to configure |
| --- | --- |
| `ALLOWED_DOMAINS` | Recipient domains the SMTP server should accept. Compose defaults to `example.com` for local testing. |
| `JWT_SECRET` | A strong, persistent session-signing secret, required by Compose. |
| `MONGO_URI` and `DB_NAME` | Compose connects to the bundled `mongo` service and defaults to the `myemails` database. |
| `TRUST_PROXY` and `FORCE_HTTPS` | Match the actual reverse-proxy chain. Enable forced HTTPS only where TLS is configured. |
| `INTEGRATIONS_ORIGIN` | The public origin advertised to REST and MCP clients. |
| Attachment storage | Make the bind mount writable by the container’s `node` user (UID 1000) and back it up with the database. |

For an unhealthy container, check `docker compose logs app mongo` and `/health`. For mail that fails to arrive, check the recipient domain, public MX target and port 25 routing.

</details>

## Develop and test

The project uses **React, Vite, and Tailwind CSS** for the frontend and **Node.js, Express, and MongoDB** for SMTP ingestion, storage and APIs. The repository targets Node 26 LTS and pins pnpm in each package manifest. Both apps enforce a 14-day minimum release age for dependency updates. [Dependency report](docs/dependency-refresh.md)

```sh
(cd mailserver && pnpm install --frozen-lockfile)
(cd react && pnpm install --frozen-lockfile)
(cd mailserver && pnpm test --runInBand)
(cd react && pnpm run lint && pnpm test && pnpm run build)
```

The frontend build produces the live app in `react/build/` and the standalone demo in `react/build/demo/`. To change the sample workspace, edit the [mail](react/demo/fixtures.json), [admin](react/demo/admin-fixtures.json), or [settings](react/demo/settings-fixtures.json) fixtures. Rebuild the demo with `(cd react && pnpm run build:demo)`. [Demo development and browser checks](docs/static-demo.md)

| Repository guide | Contents |
| --- | --- |
| [Frontend](react/README.md) | Vite development server, runtime configuration, UI and frontend scripts |
| [Mail server](mailserver/README.md) | Backend configuration, API routes, SMTP, authentication and testing |
| [Release plan](docs/product-roadmap.md) | Shipped features, competitive research, acceptance checks and remaining operator verification |
| [Support](https://github.com/hppanpaliya/React-TrashMail/issues) | Bug reports and feature requests |

React Trash Mail is built on open-source projects. Thanks to the contributors who maintain them.
