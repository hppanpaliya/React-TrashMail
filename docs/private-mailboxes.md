# Private mailboxes

On **Create an address**, choose a mail domain and select **Create private mailbox**. The server allocates a new address, and the account that creates it owns it. The same page lists active mailboxes you own or can read.

Open your mailbox and select **Mailbox settings** to add an existing account by username or remove a reader. Readers need access to the mailbox's domain. A mailbox supports up to 20 readers. Owners can view, download and delete mail, manage readers, and configure Watch, RSS, webhooks and API or MCP connections. Readers can view and download messages, attachments, and mailbox exports. Reading a message as a reader leaves the shared read status unchanged. Personal labels and browser notifications follow the signed-in account's access.

Disabling, deleting, or removing domain access from the owner suspends delivery and access for the mailbox.

The mailbox is excluded from the application's administrator mail lists, audit views, and live mail events. An administrator can read a private mailbox if they own it or are added as a reader. Operators with database, file, or mail server access can still access stored mail. Share the address with senders, and share owner-created RSS feeds, pairing codes, webhook destinations, and integration credentials only with the people and systems you intend to authorize.

## Expiration

Set an optional mailbox expiry when creating the address. The mailbox accepts incoming mail and grants access until that time. Expiration closes access for owners, readers, Watch, RSS, webhooks, and integrations. The normal daily cleanup removes expired mailbox messages and attachment files. Individual messages also follow the instance's global retention setting. Expired addresses are never reassigned.

## API

All endpoints below require an authenticated React Trash Mail session.

| Request | Purpose |
| --- | --- |
| `GET /api/private-mailboxes` | List current mailboxes the account owns or can read |
| `POST /api/private-mailboxes` | Create a mailbox with `domain` and optional integer `expiresInDays` from 1 to 365 |
| `GET /api/private-mailboxes/:emailId` | Return role and expiration, with reader IDs and usernames for the owner |
| `PUT /api/private-mailboxes/:emailId/readers` | Add a reader with a `username` JSON field |
| `DELETE /api/private-mailboxes/:emailId/readers/:id` | Remove a reader by account ID |

Addresses created here use a reserved local-part shape, `private-` followed by 32 hexadecimal characters. Unknown and expired addresses in this namespace are rejected. Existing catch-all mailboxes keep their shared access model, and no historical address can be claimed. Upgrade every API and SMTP process before creating private mailboxes. Older versions lack the access checks for this namespace.

## Self-hosted rollout

Before upgrading, run this read-only check in `mongosh` against the application's database. A count above zero means the upgrade would reserve an address already in use. Resolve the collision before deploying.

```javascript
const reserved = /^private-[a-f0-9]{32}@/i
for (const [collection, field] of [
  ["emails", "emailId"],
  ["audit_logs", "details.emailId"],
  ["users", "pinnedInboxes.address"],
  ["webhooks", "emailId"],
  ["push_subscriptions", "inbox"],
  ["inboxAccessGrants", "emailId"],
  ["integrationGrants", "emailId"],
  ["messageLabels", "emailId"],
]) {
  print(collection, db.getCollection(collection).countDocuments({ [field]: reserved }))
}
```

## Forwarding

An operator can enable outbound email by setting `OUTBOUND_SMTP_URL` and `OUTBOUND_SMTP_FROM` on the application. Use an authorized SMTP relay and a bare sender address that the relay accepts. The URL must use `smtps://` or `smtp://`. The latter requires STARTTLS. Credentials can be included as percent-encoded URL user information. Forwarding is available for source mailboxes on domains explicitly configured in `ALLOWED_DOMAINS`.

In **Mailbox settings**, the owner can request a confirmation code for one external address. The recipient receives the code and shares it with the owner to enter in React Trash Mail. The code is valid for ten minutes and can be used once. Owners can disable forwarding at any time. A pending replacement takes effect only after confirmation.

New messages up to 10 MiB are forwarded as an original email attachment. Automatic messages, mailing-list messages, bounces, and likely loops are skipped. Forwarding runs after the local delivery has been saved and deduplicated. The relay is tried once per message. If the relay declines a message or a limit is reached, the message remains in the inbox.

Confirmation messages are limited to three per account and two per destination per hour. Forwarding is limited to 50 per account and 100 per destination per day. Outbound traffic is also limited to 500 messages per day per instance. The forwarding settings show the last relay result when a delivery was attempted.

## Replies

To enable replies as well as forwarding, set `OUTBOUND_REPLIES_ENABLED=true`. Replies are available on the domain of `OUTBOUND_SMTP_FROM`. The configured relay must permit sending From addresses on that domain. Replies use the private mailbox address as the visible From address and the configured sender for the SMTP return path.

On an eligible message, the owner can select **Reply**, review the recipient, and send a plain-text response. An eligible reply goes only to your confirmed forwarding address, and the original message must identify that same address in both its single From address and SMTP envelope sender. Disabling or changing forwarding removes eligibility for the previous address. Automatic and list mail, messages with conflicting sender fields, and messages stored before reply metadata was recorded are ineligible. The API ignores Reply-To and inbound authentication-result headers. The confirmation code verifies control of the forwarding address.

One relay attempt is allowed per original message. An unconfirmed result may mean the relay accepted the reply before disconnecting. Replies are limited to 20 per account and five per destination per day and count against the instance-wide outbound limit.

Mailbox owners can connect a mail client with a revocable app password when the operator enables [read-only IMAP](imap.md).

### Trusting an inbound authentication gateway

An operator can set `INBOUND_VERIFIED_GATEWAY_IP` to the exact IPv4 or IPv6 address of one trusted SMTP gateway. Use the gateway's socket address as seen by React Trash Mail. The gateway must have an exclusive network path to the SMTP listener from that address. A shared proxy or NAT address is unsuitable because traffic from other clients could appear to come from that peer. Keep the feature disabled if you cannot isolate the peer.

Configure the gateway to strip **all** incoming copies of `X-JSMails-Verified-From` on every message, including on rejected authentication. After validating aligned sender authentication against the message's single RFC 5322 From address and authorizing that exact mailbox under the gateway's sender policy, add one header with the bare address, such as `X-JSMails-Verified-From: Sender@example.com`. DMARC establishes domain alignment. The gateway's sender policy must also establish that the specific From mailbox is authorized. Preserve the local part exactly. React Trash Mail compares the domain without regard to case.

React Trash Mail combines the SMTP socket peer check with the header check at receipt. It records the proof on new private mail and can reply to the authenticated From address even if the SMTP return path differs. Earlier messages do not gain proof when the gateway is enabled. Clearing the setting disables gateway-based replies, including for messages previously accepted from the gateway. The current reply switch, domain restrictions, loop controls and quotas still apply.
