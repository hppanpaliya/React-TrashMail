# JSMails product and release plan

## Execution checklist

Baseline production release for this checklist is `ada8fc9`. “Live” means deployed and checked. “In progress” means implementation or verification is underway. Queued items have an acceptance check and dependency below. A passing simulator or mocked-service test is recorded separately from a physical-device or external-provider check.

| User request or feature | Status at baseline | Completion evidence or next acceptance check |
| --- | --- | --- |
| Read prior session, inspect the supplied production email and All Mail in signed-in Chrome | Live fixes verified | Compared four sender layouts; reproduced malformed nested tables and verified the corrected original. Maintain redacted fixtures and screenshots. |
| Responsive, stylish inbox and reader, across desktop, Android, iPhone and Watch | Live; physical coverage partial | Compact rows, preserved list navigation, consent-based remote images, attachment downloads, labels and saved views. Continue screen-reader, zoom, RTL and physical-device checks. |
| Remove unnecessary user IDs and stale admin conflict | Live | Verify current-user conflict logic and audit table/detail presentation; preserve audit history. |
| Integrations belong in existing Settings; avoid duplicate admin gear and generator link | Live | Admin → Settings for admins; one Settings destination for ordinary users. Old bookmarks resolve according to the signed-in role. |
| Watch without JavaScript or password entry; code embedded in QR and shareable URL | Live | Fresh browser opens a one-time pairing link and submits the server-rendered confirmation. Revocation, expiry and account restrictions apply. |
| Private RSS and scoped REST/MCP on the public domain with existing sign-in | Live; provider coverage partial | Browse/read/search/wait, protected discovery, OAuth consent, revoke. Verify each named third-party AI client before advertising it. |
| Installable PWA, native share and service-worker notifications | Live; real-device push pending | Check a real subscription on iPhone Home Screen and Android, receive with app closed, open notification, then unsubscribe. |
| Quick starts, broad competitor research, screenshots and self-host operations | Published; operational checks ongoing | Links and comparisons below; verify clean installation, backup/restore, MX reachability and test receipt on a disposable installation. |
| Named pins, private labels, saved views, temporary .eml preview, bounded mailbox export | Live | Exercise account isolation, native Back, MIME preview without delivery, mbox cap and skipped-message count. |
| Webhook status/history, domain MX and TXT verification | Live | Ten redacted delivery outcomes, retry counts and admin-initiated DNS checks. Manual replay and external delivery confirmation remain open. |
| Update all application and development packages and toolchain | In progress | Compare both manifests and lockfiles with registry versions, preserve the repository release-age policy, run frozen installs, suites and production builds. Record concrete exceptions. |
| Real frontend with editable dummy data, empty and populated demo states | In progress | Static site uses the same components as production. A fixture edit changes the sample message. Deep links work with the production API unreachable; demo cannot read real sessions or mutate live mail. |
| New private mailboxes, account ownership, sharing and per-mailbox lifetime | In progress | Use explicit new addresses, enforce access across every read/write/stream/integration, verify two-account isolation and expiry. Preserve historical catch-all data. |
| Automatic sender/subject labeling rules with preview | In progress | Rules act within each account’s authorized inbox; test match/nonmatch and no cross-account labels. Any bulk application needs undo. |
| Browser extension | In progress | Generate, copy and open a disposable address with minimal browser permissions. Verify the packaged popup and document installation. |
| Persistent imports into account-owned test inboxes; selectable exports | Queued after ownership | Imports are private and do not deliver via SMTP or trigger notifications/webhooks. Confirm export boundaries and cleanup. |
| Forwarding and replies | Queued after ownership | Verify destination and sender, loop prevention, quotas, bounces, resource limits and opt-in configuration. Test against a controlled relay before enabling real delivery. |
| IMAP access | Queued after ownership | Start with read-only mailbox listing and fetching, scoped revocable credentials, TLS, and a real client round trip. |
| Passkeys and SSO | Queued; independent identity work | Add credential enrollment/recovery and issuer-bound account linking. Test recovery, disabled users, callback validation and affected sessions. |
| Localization, accessibility, rendering diagnostics and observability | Queued / partially verified | Define supported locales, test fallback and RTL, explain blocked vs missing images, measure actual delivery/cleanup lag and browser usability. |
| Parallel GPT-6.2 Sol implementation, review, repository updates and rollout | Active delivery process | Agents work on separate branches. Integrate and test each feature, publish immutable releases and check the deployed routes before marking items live. |

## What people should be able to do

A visitor with an invite signs in, copies a usable address from the first screen, receives a message and reads it on a phone. Someone already using that inbox can open a paired Watch link without a keyboard or JavaScript, subscribe in a feed reader, or authorize an AI client at one domain. Operators can tell whether mail is arriving, when it expires and which accounts currently share access.

Use the existing Express app, MongoDB, SMTP receiver, React components, SSE stream and Docker image. Design for one self-hosted installation serving multiple accounts and bursts of inbound messages. Measure SMTP ingestion, paginated queries and delivery lag before adding infrastructure. Current authorization lets authenticated accounts access addresses on their allowed domains. An address alone does not establish exclusive ownership. Personal grants should narrow the issuer’s existing access to one inbox.

## Evidence from the deployed app

Four production messages and the All Mail list were opened in a signed-in desktop Chrome session. Only anonymized findings belong in the public repository.

| Case | Baseline | Release check |
| --- | --- | --- |
| Social notification | The original contained 15 nested tables and five cells spanning columns. The production sanitizer kept all 15 tables and discarded every span. The sanitizer also reparented rows when the sender omitted a closing row tag and included a stray end tag. Matching the browser’s HTML5 tree construction before sanitizing restored the original table hierarchy and footer width. | Test the sanitizer with a redacted multi-column example, then compare screenshots with images blocked and allowed. Preserve the email sandbox. |
| Meeting confirmation | A short text-heavy HTML body sat above a large empty white area with a remote-image control. | Simple HTML has a compact reader. Offer image consent only if external resources are present. |
| Usage alert and verification mail | The text column and primary button were readable. The blocked logo displayed as a broken image. | Keep the button legible and usable, with a reasonable logo fallback. |
| All Mail | Five complete cards visible on a desktop window, though a page contained 50 messages. | Reuse a denser accessible row in both list views. Test keyboard, touch, long recipients, BCC and the route back to the originating list. |
| Admin conflicts | Seven historic visits, only one current account, zero retained messages. Historical access was grouped before looking up current accounts. | Count recent views from at least two existing enabled accounts. Preserve historical audit records. |

The latest baseline commit at review time, `566713f`, corrected the selected tab for plain-text mail. Its test did not model a sender using spanning table cells. The baseline repository-wide scan found zero explicit `shortcut:` or `ponytail:` comment markers. That count measures recorded shortcuts only. The release records two deliberate shortcuts. The reader estimates short-message height and offers Expand for unusual sender layouts. The macOS Playwright WebKit smoke run blocks worker registration after a reproducible networking-process crash; re-enable it when the engine passes that case. No per-repository cost or speed savings have been measured.

## Competitive research

Star counts are a rounded GitHub API snapshot on December 1, 2026. Similarity and a reproducible user workflow determine priority. Commercial product claims below come from the product’s own documentation.

| Product | Evidence | What to take forward |
| --- | --- | --- |
| Cloudflare Temp Email, 12.2k stars | Multi-domain disposable mail, attachments, IMAP, SMTP and bot access. [Repository](https://github.com/dreamhunter2333/cloudflare_temp_email) | Compare setup, domain onboarding and access from other clients. Invite-only JSMails benefits first from read-only integrations. |
| MoeMail, 2.8k | PWA, flexible lifetimes, webhook, OpenAPI, CLI, MCP, multilingual UI. [Repository](https://github.com/beilunyang/moemail) | Closest feature comparison. Expose connection setup from the app and distinguish message retention from address lifetime. |
| MailHog, 16.2k, and MailDev, 6.2k | SMTP capture and a browser inspector for developers. [MailHog](https://github.com/mailhog/MailHog) · [MailDev](https://github.com/maildev/maildev) | A fresh self-host should receive and inspect one sample message through a documented local SMTP command. |
| Mailpit, 11.1k | Browser notifications, HTML compatibility checks and link inspection. [Mailpit](https://mailpit.axllent.org/) | Test realistic MIME fixtures. Later add a local diagnostics view that can explain blocked images and unsupported HTML. |
| Inbucket, 2.3k | Disposable inboxes with SMTP, POP3 and REST. [Repository](https://github.com/inbucket/inbucket) | Document the JSON API and server URL prominently. Assess demand for native mail protocol access separately. |
| Temp Mail, Guerrilla Mail and Maildrop | Immediately usable addresses, copy controls, QR or refresh, and quick empty-inbox feedback. Maildrop also publishes a developer API. [Temp Mail](https://temp-mail.org/en/) · [Guerrilla Mail](https://www.guerrillamail.com/) · [Maildrop](https://maildrop.cc/) | After login, show a usable address first. Preserve invite-only access and explain the empty, disconnected and expired states. |
| Mail.tm | Four copyable API calls take a developer from domain discovery to reading mail. [Quick start](https://docs.mail.tm/) | Give REST, MCP, Watch and RSS one tested first-use recipe each. |
| Mailinator and MailSlurp | Private test domains, QA workflows, MCP tools, and bounded waits for matching mail. [Mailinator MCP](https://mailinator.com/documentation/docs/ai-agents/mailinator-mcp/) · [MailSlurp waits](https://www.mailslurp.com/docs/wait-for/) | Make authorized read/search tools easy to connect. Add bounded waits with cursor and timeout when supporting CI workflows. |
| Mailtrap | SMTP sandbox, HTML checks, device previews, automation and agent integrations. [Email sandbox](https://mailtrap.io/email-sandbox/) | Keep test mail separate from personal messages. Label browser previews with their engine and viewport. |
| SimpleLogin, 7.2k, and addy.io | Aliases, forwarding and control of individual addresses. [SimpleLogin](https://simplelogin.io/) · [Repository](https://github.com/simple-login/app) · [addy.io](https://addy.io/) | Prioritize named/pinned inboxes and independent revocation. Forwarding/reply requires a separate deliverability and abuse design. |

## Releases and acceptance

| Order | Deliverable | Acceptance |
| --- | --- | --- |
| 1. Reader and administration | Table spans, image consent, compact rows, reliable recipient navigation, stale conflict reporting, consistent retention. | An old stored email benefits from the new sanitizer. Realistic fixtures fit small screens. All Mail and its search actions respect admin role. Counts agree across pages and the audit trail survives. |
| 2. First-use and mobile | A ready-to-copy address after login, editable local part, domain picker, recent inboxes, responsive controls, installable manifest, offline feedback. | From a fresh account, receive a test message without learning keyboard shortcuts. Check iPhone safe areas, Android keyboard and landscape, desktop zoom, screen reader labels and reduced motion. |
| 3. Watch and RSS | Server-rendered Watch list/detail/back/refresh, one-time pairing, scoped cookie, private revocable feeds. | Start on a fresh device with scripts disabled. Previewing a link must not consume pairing. Feed polling preserves unread state. Disabled accounts, revoked grants and expired mail stop being served. |
| 4. Developer integration | HTTPS MCP endpoint, discovery, browser login, per-inbox consent, scoped REST credentials and connection management. | Demonstrate connect → list tools → read test mail → revoke. Test invalid scopes, changed domains, expired tokens, cross-mailbox access and two independent clients. Publish client-specific limitations. |
| 5. Notifications | Subscribe per inbox and device. Send Web Push after successful deduplicated delivery. Keep lock-screen content generic. | Permission follows a user gesture. Disabling stops delivery. Expired subscriptions are cleaned up. Failed push cannot block SMTP. Verify iOS Home Screen installation, Android delivery and opening a notification from a locked device. |
| 6. Self-host operations | Quick start, configuration, smoke tests, rollout and restore procedure. | A new install receives a message; recreating the container preserves MongoDB, attachments and stable credentials. Demonstrate a rollback on a disposable instance before production migration. |

## Current implementation

The repository includes the renderer/list fixes, recent-conflicts report, named pins, pairing, RSS, REST, MCP, Web Push and the independent-browser smoke harness. MCP clients can list, search, read or wait for matching mail in the approved inbox. Administrators manage integrations through Admin → Settings. Other accounts use Settings in their main navigation. Both personal API keys and OAuth connections can be revoked. Saved views retain named search and sort presets for the signed-in account on the current device. Watch QR codes contain the one-time pairing link. Supported devices can also share the link or mailbox address through their native share sheet. Detailed client instructions are in the [integration guide](integrations.md).

Physical-device acceptance is tracked separately from browser-engine checks. Opt-in delivery on iPhone and Android still needs testing with a real device subscription. A standards-client test cannot certify that every commercial AI provider accepts a custom remote connector.

## Subsequent feature backlog

| Priority | Feature | Evidence of completion / dependency |
| --- | --- | --- |
| Implemented | Pinned and named inboxes | Saved on the account, with a 20-pin cap. Test opening, renaming and unpinning after login, as well as changed domain permissions. |
| Implemented / next | Webhook delivery status | Webhook settings show the latest ten test and email delivery results, including completion time and attempt count. Manual replay still requires persisted event IDs and deduplication. |
| Implemented / next | Bounded REST wait and developer test inbox | The scoped wait endpoint supports a cursor, literal sender/subject filters, timeout, cancellation and concurrency limits. Creating and managing a dedicated test mailbox lifecycle remains planned. |
| Implemented / next | Custom domain setup | Admin Settings shows MX and optional verification of DNS control with TXT. Confirm delivery separately with an external test receipt; the app never edits public DNS. |
| Next | Troubleshooting and accessibility | Distinguish a blocked remote image from a missing inline part. Add keyboard, VoiceOver/TalkBack, 200% zoom, RTL, long URLs, Unicode attachment names and slow-network cases to the release matrix. |
| Later | Mailbox-specific lifetimes and explicit ownership | Introduce a mailbox record and migration for existing catch-all addresses. Decide address reuse and export/deletion semantics before exposing permanent addresses or team sharing. |
| Later | Team roles, shared inboxes, account-scoped preferences | Define owner/reader roles, audit sharing/revocation and test two people opening the same message. Distinguish shared and per-user read state. |
| Implemented / later | Import/export and attachment inspection | Settings accepts a bounded temporary .eml upload for a private preview. Raw .eml download is available in the reader. The inbox can export available raw mail from its latest 25 messages as a bounded mboxrd file. Persistent import into a private test inbox remains planned. |
| Implemented | Saved views, message rules and labels | Named saved views are available for Inbox and All Mail. You can label messages privately and filter an inbox by exact label. Account-private rules apply labels to incoming messages based on sender or subject and offer a match preview. An explicit bulk apply labels matching recent mail and offers undo. |
| Explore | Forwarding, replies, IMAP, browser extension and mobile share actions | Prioritize by user demand. Forwarding/reply needs sender verification, delivery feedback, quotas and abuse handling. Native clients need revocable credentials and explicit deletion semantics. |
| Explore | Localization, passkeys and team SSO | Prioritize languages and authentication providers from actual users. Test fallback sign-in, recovery and invite behavior before rollout. |

## Delivery sequence for the remaining work

| Workstream | First usable increment | Acceptance before enabling |
| --- | --- | --- |
| Developer tools | Inspect a user-selected .eml file. Then add explicit, account-owned test inboxes for repeatable imports. | Bounded upload, private preview, safe HTML and attachment metadata. Previewing a file cannot deliver a message to another account or trigger a webhook. |
| Domain operations | Show MX answers for configured domains. Verify control using a generated DNS TXT challenge. | Admin chooses an allowed domain. Missing, rotated and mismatched records have distinct outcomes. A DNS check never changes mailbox permissions. Verify inbound delivery separately with a real external message. |
| Personal organization | Account-private manual labels, saved searches and sender/subject rules with a bounded match preview. | Two users viewing one mailbox retain separate labels; updating or filtering a label cannot reveal another user’s data. Bulk undo preserves labels already on the message and labels manually added later. |
| Ownership and teams | Add explicit ownership to newly created private inboxes, then grants and account-level preferences. | Inventory existing catch-all addresses. Preserve existing domain access until an operator deliberately migrates it. Exercise owner removal, shared reads, revocation and expiry. |
| Retention and export | Let owners choose lifetimes within operator limits. Add export of selected messages with an explicit size cap. | One cutoff applies to browser, Watch, RSS and API access. Verify attachment cleanup, active connections and restore on a disposable installation. |
| Mail clients and sending | Test a read-only external-client adapter. Design opt-in forwarding and replies after ownership and verified return addresses are available. | Credentials can be revoked individually. Verify destination ownership, loop suppression, rate limits, bounces and operator controls before enabling delivery. |
| Platform and identity | Validate physical iPhone, Android and Watch flows; prioritize extension/share actions and localizations from those results. Add passkeys and SSO with recovery. | Test real permission prompts, locked-device notifications, sign-out, keyboard and screen reader use. For identity, verify recovery, unlinking and account isolation. |

Independent work runs on separate branches. Merge the reviewed diffs against the same revision, run the combined frontend/backend suites and browser journey, then publish the image for both CPU architectures. The release check uses the deployed site and the previous container remains available for rollback.

## Release verification and operations

- Maintain sanitized MIME fixtures for nested tables, newsletter, receipt, plaintext, OTP, inline or missing CID, large attachment and long Unicode subjects. Never commit live messages, bearer links, OTPs, personal addresses or screenshots containing account data.
- Automate builds and test the deployed production assets through SMTP → storage → inbox → detail → attachment. Exercise a previous stored message, disconnected SSE and duplicate deliveries. Compare the envelope recipient with visible To/Cc headers.
- Use desktop Chromium, Firefox and WebKit plus widths near 200, 320, 390, 768 and 1440 CSS pixels. Test large text, focus order, both themes, popups and native Back. Complete real iPhone, Android and Apple Watch checks before claiming hardware support.
- Test deep links, Home Screen launches, offline reload and sign-out on a shared device. Keep private mail and capability URLs out of worker caches, proxy logs, analytics and referrer headers. Cloud feed readers may retain summaries after revocation.
- Use tool calls with bounded output, standard discovery and per-inbox authorization. Treat sender-controlled content as data. Record credential revocations without logging tokens, bodies or attachment contents.
- Measure aggregate time from delivery to visible row, time to first copied address, empty/error states, webhook/push failures, query latency and retention cleanup lag. Establish baselines on staging before committing to latency targets.
- Roll out an immutable image, preserve mounts/configuration, verify HTTPS, SMTP, DB readiness and the previous image for rollback. Test restoration of both database and attachment files. Enable optional integrations only after supplying their production settings.

Protocol references: [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) · [Apple Web Push and Home Screen requirements](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) · [VS Code MCP setup](https://code.visualstudio.com/docs/agent-customization/mcp-servers).

## Dependency follow-up

The December release updated the Express proxy-address dependency to 2.0.8 and removed the environment injector dependency from the frontend. The repository requires new package releases to be at least 14 days old. Recheck `cross-spawn` 7.1.0 after December 12, 2026 at 18:48:48 UTC. The advisory concerns spawning Windows batch files. The production container runs Linux; Windows development and self-hosted environments still need the patched version. Track the backend and frontend lockfiles separately. [GitHub advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
