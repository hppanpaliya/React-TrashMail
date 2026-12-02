# Private mailboxes

On **Create an address**, choose a mail domain and select **Create private mailbox**. The server allocates a new address, and the account that creates it owns it. The same page lists active mailboxes you own or can read.

Open your mailbox and select **Manage readers** to add an existing account by username or remove a reader. Readers need access to the mailbox's domain. A mailbox supports up to 20 readers. Owners can view, download and delete mail, manage readers, and configure Watch, RSS, webhooks and API or MCP connections. Readers can view and download messages, attachments, and mailbox exports. Reading a message as a reader leaves the shared read status unchanged. Personal labels and browser notifications follow the signed-in account's access.

Disabling, deleting, or removing domain access from the owner suspends delivery and access for the mailbox.

The mailbox is excluded from the application's administrator mail lists, audit views, and live mail events. An administrator can read a private mailbox if they own it or are added as a reader. Operators with database, file, or mail server access can still access stored mail. Share the address with senders, and share owner-created RSS feeds, pairing codes, webhook destinations, and integration credentials only with the people and systems you intend to authorize.

## Expiration

Set an optional mailbox expiry when creating the address. The mailbox accepts incoming mail and grants access until that time. Expiration closes access for owners, readers, Watch, RSS, webhooks, and integrations. The normal daily cleanup removes expired mailbox messages and attachment files. Individual messages also follow the instance's global retention setting. Expired addresses are never reassigned.

## API

All endpoints below require an authenticated JSMails session.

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
