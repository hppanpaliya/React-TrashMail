# React Trash Mail product showcase

[Open the demo](https://jsmails.com/demo/) · [Admin dashboard](https://jsmails.com/demo/#/admin) · [System settings](https://jsmails.com/demo/#/admin?section=settings) · [Sample inbox](https://jsmails.com/demo/#/inbox/studio%40demo.example)

The demo starts on **All Mail** as a fictional administrator. It mounts the production application shell, routes, and page components. **View as** switches between Administrator, Member, and Signed out. **Sample inboxes** opens examples including an empty inbox, delivery examples and private mailboxes with different access levels.

| Explore | What visitors can try |
| --- | --- |
| Generate and Inbox | Generate or pin an address, create a private mailbox, change sharing, filter and label messages, open HTML/text/source views, inspect attachments, and export EML or mbox. |
| Watch and RSS | Generate a sample pairing link, try the compact Watch reader, view a fictional feed and revoke sample grants. The demo pairing flow stays in the same tab and clears on reload. |
| Admin | Open all ten sections: Overview, Audit Logs, Conflicts, Users, Invites, System Emails, Received Emails, Top Inboxes, Attachments and Settings. Try sorting, pagination, user/invite changes, retention settings, and simulated DNS and delivery checks. |
| Account and system settings | Explore sample API keys, OAuth connections, passkeys, SSO, IMAP credentials, labeling rules, test inbox imports, appearance, and language. Member view exposes account settings; Administrator view includes the operator controls. |
| Delivery integrations | Inspect and simulate forwarding, replies, Web Push, signed webhooks, delivery history and replay. Mail and DNS operations operate on fixtures. |

Changes live in memory until reload. Sample keys, credentials and verification results are fictional. No production account, database, mail server, external identity provider or device permission is needed. The static demo has its own build-time API and storage adapters. Sign-in and signup use preset fictional credentials.

[Desktop admin preview](screenshots/showcase-admin.png) · [Mobile inbox preview](screenshots/showcase-mobile.png) · [15-second walkthrough](media/product-tour.mp4)

Open **Client examples** to explore the toolbar extension preview, a sample MCP/REST result, and the installed-app notification experience.

## Preview or host

With frontend dependencies installed, run these commands from `react/`:

```sh
pnpm run build
pnpm run preview
```

Open [localhost:4173/demo/](http://localhost:4173/demo/). For standalone hosting, run `pnpm run build:demo` and publish `react/build/demo/` at `/demo/`. Hash routes support direct links on a static host. Both Docker build paths include the demo alongside the main app.

## Change the sample data

Edit the relevant JSON file, then run `pnpm run build:demo`. UI changes in shared application components appear in the next demo build automatically.

- [Mailbox fixtures](../react/demo/fixtures.json) define the addresses, messages, private mailbox examples and downloadable files.
- [Admin fixtures](../react/demo/admin-fixtures.json) define the sample users, invites, audit activity, operational metrics, domain diagnostics and other operator examples.
- [Settings fixtures](../react/demo/settings-fixtures.json) define sample connections, rules, webhook outcomes and test mail.

Use fictional data. The public static bundle contains all sample records. Use a unique URL-safe message ID per inbox. Set `receivedHoursAgo` for relative dates; a message may have HTML, plain text and sample attachments.

## Verify

Build the frontend and demo, install the backend test dependencies and Playwright browsers, then run from the repository root:

```sh
node scripts/demo-smoke.cjs chromium
node scripts/demo-admin-smoke.cjs chromium
node scripts/demo-settings-smoke.cjs chromium
```

All three runners also accept `firefox`. They exercise the built application with off-demo requests blocked. The checks cover navigation and role changes, admin and account controls, fixture downloads, simulated actions and production storage isolation.
