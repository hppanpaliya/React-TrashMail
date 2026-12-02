#!/bin/bash

# NOTE: This startup script no longer starts an embedded MongoDB.
# The service should get its DB from the MONGO_URI environment variable (e.g. mongodb://mongo:27017)

# Only these public options belong in the browser. Startup must work offline.
node <<'JS' || exit 1
const fs = require("node:fs");
const keys = ["REACT_APP_API_URL", "REACT_APP_DOMAINS", "REACT_APP_API_TIMEOUT_MS"];
const options = Object.fromEntries(keys.filter(key => key in process.env).map(key => [key, process.env[key]]));
fs.writeFileSync("/React-TrashMail/mailserver/src/build/env.js", "window.env = " + JSON.stringify(options) + ";\n");
JS

# Create .env file for mailserver with all required variables.
# Written with a restrictive umask + chmod 600 so secrets are never
# world/group-readable on the container filesystem. JWT_SECRET gets no
# insecure default: the app itself refuses to start without a real secret
# outside NODE_ENV=development.
ENV_FILE=/React-TrashMail/mailserver/.env
(
  umask 077
  cat > "$ENV_FILE" << EOF
PORT=${PORT:-4000}
# Default to the mongo-compose service, but allow overriding via env (for cloud)
MONGO_URI=${MONGO_URI:-mongodb://mongo:27017}
DB_NAME=${DB_NAME:-trashmail}
SMTP_PORT=${SMTP_PORT:-25}
ALLOWED_DOMAINS=${ALLOWED_DOMAINS:-example.com}
${JWT_SECRET:+JWT_SECRET=${JWT_SECRET}}
JWT_EXPIRY=${JWT_EXPIRY:-24h}
BCRYPT_SALT_ROUNDS=${BCRYPT_SALT_ROUNDS:-10}
EMAIL_RETENTION_DAYS=${EMAIL_RETENTION_DAYS:-30}
EOF
)
chmod 600 "$ENV_FILE"

# If the DB is remote and requires setup you may want to wait or run migrations here
# (pnpm is available at runtime via corepack, enabled in the Dockerfile)
cd /React-TrashMail/mailserver && pnpm run create-invite-admin || true

# Start the application.
# NOTE: run node directly, not `pm2-runtime start yarn`. PM2 launches its
# target with Node in fork mode, so pointing it at the `yarn` shell script
# made Node try to parse shell as JS ("SyntaxError: missing ) after argument
# list") and crash-loop forever. `start:docker` is just `node server.js`.
cd /React-TrashMail/mailserver
PM2_HOME=/React-TrashMail/mailserver pm2-runtime start server.js --name mailserver
