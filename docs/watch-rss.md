# Watch and private RSS

Open a signed-in inbox and choose **Watch & RSS access** in the inbox header. Each grant covers the current mailbox. The application checks the issuing account and its domain permissions whenever a grant is used.

## Pair a watch

1. Choose **Create pairing code** and scan the QR or copy the pairing link. You can also open **Show QR code** on the inbox or address screen and turn on **Include Watch pairing link**. Both the Watch QR and its URL contain the one-time code. Open the link in the watch browser and tap **Pair watch**. To enter the code manually, open `/watch` on the watch.
2. Use the link or code within 10 minutes. It can pair one browser. The browser keeps a read-only session for 30 days. Pairing another inbox in the same browser switches which inbox it shows.
3. Use **Refresh**, **Older**, or **Newer** to move through the inbox. Open a message to see its plain text and any likely verification code. Reading messages this way leaves their read status untouched.

## Subscribe to private RSS

Choose **Create private feed** and copy its URL into your reader. The feed contains the 50 most recent message subjects, senders, and dates. It masks likely numeric codes near verification keywords in subjects. Email subjects and senders can still contain sensitive information, and your reader may retain copies of entries. Anyone with the URL can read the feed until it expires after 30 days or you revoke it.

The dialog shows each pairing code and feed URL when you create it. Use **Revoke** next to any grant to end its access immediately. Reopen the dialog to see whether a pairing code has been used. Watch and RSS stop showing messages when the server's retention period ends.

## Self-hosting

Serve the app over HTTPS for remote watches and RSS readers. Route `/watch` and its subpaths to the mailserver, and configure `TRUST_PROXY` for your proxy chain so the mailserver can recognize HTTPS. Redact or disable request logging for `/watch/pair/*` and `/watch/feed/*` at the reverse proxy or CDN. Those paths contain credentials. Keep the response cache disabled on Watch and RSS routes.
