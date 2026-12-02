# Back up and restore React Trash Mail

A recoverable installation needs its MongoDB database, attachment files and deployment secrets. Keep the JWT signing secret, VAPID keys, API origins and configured domains in the operator’s secret store. The database and attachment archive contain private mail. Store and transfer them with access controls appropriate for that mail.

## Create a matching snapshot

For the repository Compose installation, run from the directory containing `docker-compose.yml`. Set `DB_NAME` to the running service's database name. The example uses the Compose default. Allow a maintenance window so the app can stop accepting SMTP and writing attachments during the snapshot. Use the actual attachment mount if the installation changed its default.

```sh
set -eu
umask 077
snapshot=$(mktemp -d ./jsmails-backup.XXXXXX)
(
docker compose stop app
trap 'docker compose start app' EXIT
docker compose exec -T mongo mongodump --db "${DB_NAME:-myemails}" --gzip --archive > "$snapshot/mail.archive.gz"
tar -czf "$snapshot/attachments.tgz" -C mailserver attachments
(cd "$snapshot" && shasum -a 256 mail.archive.gz attachments.tgz > SHA256SUMS)
)
```

## Rehearse a restore

Use an isolated Compose project with an empty MongoDB volume and an empty attachment directory. Give it separate network ports and secrets and leave production DNS pointing to the original service. Restore using the same supported MongoDB major version as the source. Copy the snapshot to the restore host, then run:

```sh
(cd "$snapshot" && shasum -a 256 -c SHA256SUMS)
docker compose up -d mongo
docker compose exec -T mongo mongorestore --gzip --archive < "$snapshot/mail.archive.gz"
tar -xzf "$snapshot/attachments.tgz" -C mailserver
docker compose up -d app
curl -fsS http://localhost:4000/health
```

Verify a known message, raw .eml and attachment download. Verify retention, mailbox membership and grant behavior with test accounts. An image rollback reuses the existing database; keep its matching snapshot before applying a migration.

## Automated format check

With both dependencies installed and MongoDB Database Tools plus `tar` on the path, run `node scripts/restore-smoke.cjs`. The check creates two temporary MongoDB processes, takes an archive, restores it, compares the raw MIME bytes and attachment checksum, and removes its scratch files.
