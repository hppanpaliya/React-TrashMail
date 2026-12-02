# Delivery health

Open **Admin → Overview → Delivery health** to inspect SMTP processing, webhook failures, and cleanup status. Only administrator accounts can access these metrics. The overview displays aggregate measurements without mail addresses, message subjects, payloads, or webhook destinations.

- **SMTP processing** measures the time from the local SMTP DATA handler to a processing outcome using a monotonic clock. The average and counts cover the current hourly bucket and the previous 23. A failed result means the SMTP DATA handler did not accept the message. This measures local receipt and processing, and excludes remote transit and asynchronous webhook or forwarding delivery.
- **Webhook failures** counts configured webhooks whose latest recorded email, replay, or test result failed. The overview also counts webhooks disabled automatically after consecutive failures. **None configured** and **Awaiting first delivery** distinguish the empty states.
- **Time since successful cleanup** uses the latest successful scheduled run. The status describes the most recent run, so a failed or incomplete run leaves the timer tied to the previous successful one. The schedule runs daily at 02:00 in the configured Cron time zone. **No successful run** appears until the instance records one.

For a real SMTP receipt check, follow [Testing a domain](domain-setup.md). The overview performs no external checks on its own.
