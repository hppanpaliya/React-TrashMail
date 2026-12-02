# Read-only IMAP for private mailboxes

IMAP is disabled by default. An operator can enable a dedicated implicit TLS listener for private mailbox owners.

## Configure the listener

Set these variables for the mailserver and restart it.

| Variable | Value |
| --- | --- |
| `IMAP_ENABLED` | `true` to start the listener and show account settings |
| `IMAP_BIND_HOST` | Listen address, defaults to `127.0.0.1` |
| `IMAP_PORT` | Listen port, defaults to `9930` |
| `IMAP_TLS_CERT_FILE` | Readable path to the certificate and intermediate chain in PEM format |
| `IMAP_TLS_KEY_FILE` | Readable path to the TLS private key in PEM format |
| `IMAP_PUBLIC_HOST` | Hostname shown to users, defaults to the bind host |
| `IMAP_PUBLIC_PORT` | Public port shown to users, defaults to the listen port |

Use a certificate trusted by your clients for the public hostname. TLS 1.2 or later is required on every connection. The optional listener uses a separate TCP socket, so HTTP reverse proxy paths cannot route IMAP. A container deployment must explicitly mount the certificate and key, bind to the intended interface, and publish or forward the dedicated port. Restart React Trash Mail after changing the TLS files.

## Connect a client

1. Create a private mailbox in React Trash Mail.
2. In **Settings → Integrations → Read-only IMAP**, select the mailbox and create its credential. Administrators open **Admin → Settings**.
3. Configure the hostname and port shown on the settings screen. Choose **SSL/TLS** and normal password authentication. Enter the generated username and app password. Save the app password when it is shown.
4. Open **INBOX**. Replace or revoke the credential from the same settings screen. The credential expires after 30 days or when the mailbox expires, whichever comes first.

Each credential opens one owned private mailbox. The server checks ownership, mailbox and credential expiry, account status, and domain access on every mailbox operation. Revocation prevents further server reads, including in an already connected client. Mail clients may retain copies they have already downloaded.

## What clients can read

The adapter exposes stored RFC822 source from up to the latest 100 messages in the mailbox. Messages with missing source or source over 2 MiB are skipped. A body fetch can return up to 4 MiB per command. A client can list and select the inbox, inspect flags and envelope metadata, search all visible messages, and fetch whole messages or top-level body text and headers. It can refresh by reconnecting and reopening INBOX. IDLE, MIME-part fetches, advanced search, and sending are outside this adapter's protocol subset.

The listener caps concurrent sockets at 12, limits command lines to 8 KiB and sessions to 250 commands, and closes idle connections. UIDs remain stable while a message stays in the bounded view.

## Verify locally

With mailserver development dependencies and OpenSSL installed, run `pnpm test --runInBand src/__tests__/integration/imap.test.js` from `mailserver/`. This starts on a loopback ephemeral port with a temporary TLS certificate and tests against ImapFlow.
