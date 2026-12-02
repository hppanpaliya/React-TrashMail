# React Trash Mail developer access

## Enable on a self-hosted instance

Set `INTEGRATIONS_ORIGIN=https://mail.example.com` in the mailserver environment to the public origin of React Trash Mail. For Docker Compose, set it in the project’s `.env`. Use the same public URL for the browser and client, with no path or query. Use a trusted HTTPS certificate and route `/mcp`, `/.well-known/*`, `/authorize`, `/register`, `/token`, `/revoke`, `/settings`, `/integrations`, `/integrations/ui.js`, and `/api/integrations/*` to React Trash Mail. HTTP is available on `localhost` or `127.0.0.1` for local development.

For a browser-based MCP client, add its exact origin to the same deployment’s `ALLOWED_ORIGINS`. Desktop or server clients typically send requests without an Origin header.

## Connect an MCP client

1. Add a remote Streamable HTTP MCP server with URL `https://mail.example.com/mcp`.
2. Start the connection and follow the browser prompt to React Trash Mail. Sign in with your existing React Trash Mail username and password on that page.
3. Verify the client and callback, then enter the exact inbox address to share. Send or receive a test message there.
4. Ask the client to call `list_messages` to find the test message, then `read_message` with its returned ID.

The endpoint serves the 2026-07-28 MCP revision and 2025-era Streamable HTTP clients. Your client needs OAuth authorization-code flow with S256 PKCE, OAuth discovery and dynamic client registration. Supported registration methods are `none` and `client_secret_post`. The scope is `inbox:read`. A client that requires Client ID Metadata Documents, a manually provisioned client ID or a different transport needs additional support. Management and consent run on the React Trash Mail origin.

OAuth access tokens expire after one hour. Refresh tokens rotate and the connection expires 30 days after the connection is established. Open **Settings → Integrations** to revoke a connection. Administrators open **Admin → Settings → Integrations**. An account’s current domain permissions apply to every request. A grant covers only the address selected at approval, under React Trash Mail’ existing domain-level access model.

### Codex CLI

```sh
codex mcp add jsmails --url https://mail.example.com/mcp --oauth-client-registration dcr
```

If the browser consent prompt does not open, run `codex mcp login jsmails --oauth-client-registration dcr` and approve the inbox on React Trash Mail. Codex CLI 0.172.0 was verified against an isolated loopback inbox through its app server. It completed OAuth registration and consent, called `list_messages` and `read_message`, and preserved unread status. The check used a synthetic message with no model invocation. [Codex MCP guide](https://developers.openai.com/codex/mcp)

### Claude Code

```sh
claude mcp add --transport http jsmails https://mail.example.com/mcp
claude mcp login jsmails
```

Run the login command in an interactive terminal. Approve the inbox on React Trash Mail, then use `claude mcp get jsmails` to check the connection. This recipe follows the Claude Code documentation. Server registration was checked with Claude Code 2.1.325. The isolated OAuth test stopped at credential exchange, so completed sign-in and message reads remain unverified with that client. [Claude Code MCP guide](https://code.claude.com/docs/en/mcp)

Other clients can use the generic connection steps if they support the required transport and OAuth flow. The repository also tests independent OAuth discovery, PKCE authorization, and read-only tool calls with the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk).

## Read an inbox from a script

Open `https://mail.example.com/settings` to reach the settings for your account. In **Integrations**, enter an inbox address and create a read-only API key. Copy the key when it appears. It expires after 30 days and can be revoked on the same page.

Set `JSMAILS_KEY` in the calling shell or secret manager, then fetch the list and use a returned message ID.

```sh
JSMAILS_URL=https://mail.example.com
curl -fsS -H "Authorization: Bearer $JSMAILS_KEY" \
  "$JSMAILS_URL/api/integrations/messages?limit=10"

MESSAGE_ID=replace-with-an-id-from-the-list
curl -fsS -H "Authorization: Bearer $JSMAILS_KEY" \
  "$JSMAILS_URL/api/integrations/messages/$MESSAGE_ID"
```

| Operation | MCP tool | REST endpoint |
| --- | --- | --- |
| List or search messages | `list_messages` | `GET /api/integrations/messages` |
| Read a message by ID | `read_message` | `GET /api/integrations/messages/{id}` |
| Wait for a matching message | `wait_for_message` | `GET /api/integrations/messages/wait` |

Listing accepts `limit` from 1 to 50 and defaults to 20. Pass `search` for a case-insensitive literal match on the sender or subject, up to 80 characters. When `nextBefore` is present, pass it back as `before` with the same search to continue.

Reading returns up to 16,000 characters of stored plain text and up to 50 attachment filenames and content types. Each result indicates truncation. The message stays unread if it was unread before. Treat sender, subject, text and attachment names as untrusted email content. Opening a link or downloading an attachment is a separate user action in the web app.

### Wait for test mail

Before triggering the test email, list the inbox with `limit=1` and save the first message's `id` as `AFTER`. Use `000000000000000000000000` if the inbox is empty. The cursor is exclusive and follows the same message ID order as the list endpoint. Use a unique test-run identifier in the subject to distinguish mail from other runs.

```sh
curl -fsS --get -H "Authorization: Bearer $JSMAILS_KEY" \
  --data-urlencode "after=$AFTER" \
  --data-urlencode "subject=Build receipt [run-42]" \
  --data-urlencode "sender=ci@example.org" \
  --data-urlencode "timeoutMs=15000" \
  "$JSMAILS_URL/api/integrations/messages/wait"
```

Supply `subject`, `sender`, or both. Each filter is a case-insensitive literal substring up to 80 characters. If both are supplied, both must match. A sender match uses the stored From header, which is sender-controlled. The API returns `200` and `{ "inbox": "…", "message": { "id": "…", "subject": "…", "from": "…", "date": "…", "read": false } }` for the first matching message in ID order. Pass the returned ID as `after` for the next wait, or fetch the message detail separately.

In an MCP client, call `wait_for_message` with the same fields as tool arguments. Pass `timeoutMs` as a JSON number. The tool returns matching message metadata or `{ "inbox": "…", "message": null }` when the wait times out. The tool reports an error if access is lost or the wait limit is reached.

Both transports default to 10 seconds and accept `timeoutMs` from 1 to 25,000. REST returns `204` if the deadline passes after initial authorization and before delivery, or `503` if it passes during initial authorization. The server rechecks access before each poll and before sending a match. An invalid or newly restricted REST key returns `401` when detected. Disconnecting the client cancels the wait. A server process shares a limit of 4 simultaneous waits per account and 32 total across both transports. A REST request above either limit returns `429` with `Retry-After: 1`.
