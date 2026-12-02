# Receive public mail on a configured domain

1. Choose a recipient domain or subdomain you manage. Add it to the mailserver’s `ALLOWED_DOMAINS` and restart the service. Review which JSMails accounts have access to that domain.
2. In your DNS provider, add an MX record for the recipient domain. Set the target to a public hostname for your SMTP receiver or relay. For example, `inbox.example.org` can have an MX record pointing to `smtp.example.org` with priority `10`. Give that target an A or AAAA record for the public address of the SMTP server.
3. Route public TCP port 25 to your SMTP receiver. The repository’s Docker Compose example publishes port 2525 locally, so a relay or port mapping is needed for public mail on port 25. MX records carry a hostname and priority.
4. Open **Admin Dashboard → Settings → Mail Domain Setup**. Select the domain and choose **Check MX**. Compare the returned exchange names with the SMTP hostname you configured. A missing domain or MX record can indicate a DNS publishing or caching issue. A null MX indicates that the domain declares it accepts no mail. [Null MX specification](https://www.rfc-editor.org/rfc/rfc7505.html)
5. Send a message from an external mailbox to a test address and check that it appears in JSMails. If DNS looks correct and the message fails to arrive, check the external sender’s delivery report, your firewall or relay, and the SMTP receiver logs.

**Check MX** queries DNS from the mailserver for an explicitly configured recipient domain. The result reflects that resolver’s current answer. Confirm domain control through your DNS provider and confirm SMTP reachability and delivery with an external test message.
