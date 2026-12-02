# TrashMail - Disposable Email Service

TrashMail is a web application for generating disposable/temporary email addresses and viewing emails sent to those addresses. The project consists of a React frontend and a Node.js and MongoDB backend mail server.

[Quick start](docs/quick-start.md) · [Backup and restore](docs/backup-restore.md) · [Domain setup](docs/domain-setup.md) · [Browser extension](docs/browser-extension.md) · [Watch and RSS](docs/watch-rss.md) · [API and MCP](docs/integrations.md) · [Product roadmap and competitor research](docs/product-roadmap.md)

## Features

- **Disposable Emails**: Generate random or custom disposable email addresses.
- **Real-time Updates**: Receive emails instantly without refreshing the page (Server-Sent Events - SSE).
- **Authentication System**: Secure signup (invite-only) and login with JWT tokens.
- **Role-Based Access Control (RBAC)**: User and Admin roles with different permissions.
- **[Read-only IMAP](docs/imap.md)**: Optional TLS access to an owned private mailbox.
- **[Private mailboxes](docs/private-mailboxes.md)**: Create a private address, grant read access to other accounts, and choose an optional expiration.
- **Admin Dashboard**: Manage users, view audit logs, generate invites, and monitor [delivery health](docs/operator-overview.md).
- **Search, Filter & Sort**: Advanced email management with search, filtering, and sorting capabilities.
- **Pagination**: Efficient handling of large email lists with pagination support.
- **Dark Mode**: Toggle between light and dark themes for better user experience.
- **Responsive Design**: Optimized for desktop and mobile devices, with a bottom tab bar on small screens.
- **Command Palette & Shortcuts**: ⌘K / Ctrl+K fuzzy-searchable actions plus single-key shortcuts (`/`, `c`, `n`, `d`, `?`).
- **Per-Address Webhooks**: HMAC-signed POST deliveries (with retries and SSRF protection) whenever an inbox receives mail, configurable per address from the inbox header.
- **Expiry Countdowns**: Every email shows when it will be auto-deleted, driven by the server's `EMAIL_RETENTION_DAYS` via `GET /api/config`.
- **Watch Mode**: `/watch` — an ultra-compact, text-first inbox reader for ~200px viewports (Apple Watch WebKit) with automatic OTP-code detection and tap-to-copy.
- **QR Codes**: Scan any address (or its watch-mode URL) to open it on another device.
- **Raw Email Download**: Download the original RFC822 source as an `.eml` file.
- **Secure**:
    - **Audit Logging**: Comprehensive logging of user and admin activities.
    - **Sanitization**: All inputs and email content are sanitized to prevent XSS and NoSQL injection.
    - **Rate Limiting**: Protects against abuse.
- **Scalable**: Optimized database schema (single collection) and pagination for large inboxes.
- **Attachments**: Support for email attachments with secure file serving.
- **Testing**: Comprehensive API tests with JWT authentication.

## Table of Contents

- [Frontend](#frontend)
- [Backend](#backend)
- [Deployment](#deployment)
- [Testing](#testing)
- [Account sign-in methods](docs/account-sign-in.md)
- [Conclusion](#conclusion)
- [Support](#support)
- [Acknowledgments](#acknowledgments)

## Frontend

[Open the interactive product demo](https://jsmails.com/demo/) · [Explore Admin settings](https://jsmails.com/demo/#/admin?section=settings) · [Edit the sample workspace](docs/static-demo.md)

The React frontend provides the user interface for generating disposable emails, viewing the inbox, and reading emails.

### Features

- Generate a random disposable email address
- Enter a custom disposable email address
- View all received emails for an address with pagination
- Search, filter, and sort emails
- Read a specific email (HTML / plain-text / original views) and attachments
- Delete a single email or clear the whole inbox
- Real-time email updates via SSE with automatic reconnect
- Command palette (⌘K) and keyboard shortcuts
- Webhook settings per inbox (URL, signing secret, test delivery)
- Expiry countdown chips and QR codes for every address
- Watch mode (`/watch`) for tiny wearable screens with OTP tap-to-copy
- Dark/light theme (dark-first, persisted, system-pref default)
- Responsive design: desktop nav rail, mobile bottom tab bar
- Authentication: Login and Signup pages with invite codes
- Admin Dashboard: Manage users, view logs, generate invites (admin only)

### Tech Stack

- React 19 + Vite 8
- React Router
- Tailwind CSS v4 (custom design system, no component library)
- Axios
- Framer Motion 12

### Pages

- **Login/Signup**: Secure access to the service with invite codes.
- **Home**: Explains the service and contains buttons to generate or enter an email
- **Inbox**: Lists received emails for an address with search, filter, sort, and pagination
- **Email**: Displays the content of a specific email with attachments
- **Admin Dashboard**: Admin-only page for user management and system monitoring

### Installation

```shell
cd react
pnpm install
```

(The project is pnpm-only — `pnpm-lock.yaml` is the single source of truth; there is no `package-lock.json` or `yarn.lock`.)

- **Supply-chain policy**: new dependency releases are held back for 14 days before they can be installed (`minimumReleaseAge: 20160` in each app's `pnpm-workspace.yaml`).

### Running

```shell
pnpm start
```

The frontend will run on [http://localhost:3000](http://localhost:3000)

## Backend

The Node.js backend provides the mail server functionality for receiving emails via SMTP and managing emails via a REST API.

### Features

- SMTP server to receive emails
- Save emails and attachments to MongoDB database
- Retrieve emails for an address with pagination, search, filter, sort
- Delete emails
- Serve attachment files
- Authentication with JWT tokens
- Role-based access control (User/Admin)
- Admin routes for user management and audit logs
- Real-time updates via Server-Sent Events (SSE)
- MongoDB sanitization middleware
- Comprehensive audit logging

### Tech Stack

- Node.js >= 24.15.0 (26 LTS recommended)
- Express 5
- MongoDB
- SMTP Server
- Mailparser
- JWT for authentication
- Bcrypt for password hashing

### API Endpoints

All routes are served under the `/api` base path.

#### Authentication
- `POST /api/auth/signup` - User signup with invite code
- `POST /api/auth/login` - User login
- `GET /api/auth/me` - Get current user info
- `GET /api/auth/admin` - Check admin access

#### Emails
- `GET /api/emails-list/:emailId` - Get emails for an address (pagination, search, filter, sort via query params)
- `GET /api/emails-list/:emailId/unread-count` - Unread count for tab badges
- `GET /api/all-emails` - Get all emails (admin only, same query params)
- `GET /api/email/:emailId/:email_id` - Get specific email (marks it read)
- `GET /api/email/:emailId/:email_id/raw` - Download raw RFC822 source (`.eml`)
- `DELETE /api/email/:emailId/:email_id` - Delete email
- `DELETE /api/emails/:emailId` - Delete ALL emails in an inbox

#### Config & Webhooks
- `GET /api/config` - `{ retentionDays, domains }` for the authenticated user (drives frontend expiry chips and domain picker)
- `GET|PUT|DELETE /api/webhooks/:emailId` - Per-inbox webhook configuration (HMAC-signed deliveries with retries and SSRF protection)
- `POST /api/webhooks/:emailId/test` - Send a test delivery
- `POST /api/webhooks/:emailId/replay/:eventId` - Replay an eligible failed email delivery once to its original configured URL

Webhook requests include an `Idempotency-Key`. Keep that key when processing a request so retries and manual replays can be deduplicated. In the inbox webhook dialog, open **Recent deliveries** to replay a failed email delivery. Replay is available for up to 24 hours and only while the original message remains stored, the webhook remains enabled, and its URL and signing secret are unchanged. The newest ten delivery outcomes are retained. A replay makes one request and uses the original event's key.

See `mailserver/README.md` for full request/response details.

#### Attachments
- `GET /api/attachment/:directory/:filename` - Serve attachment file

#### SSE (Server-Sent Events)
- `GET /api/sse/:emailId` - Real-time updates for specific email address
- `GET /api/sse-all` - Real-time updates for all emails (admin)

#### Admin Routes
- `GET /api/admin/users` - Get all users
- `PUT /api/admin/users/:userId/domains` - Update user domain access
- `POST /api/admin/invites` - Generate new invite codes
- `GET /api/admin/logs` - Get audit logs
- `DELETE /api/admin/logs` - Clear audit logs
- `GET /api/admin/conflicts` - Get recent inbox access conflicts between current accounts
- `GET /api/admin/system-emails` - Get system emails
- `GET /api/admin/received-emails` - Get received emails stats
- `GET /api/admin/top-emails` - Get top email addresses

### Installation

```shell
cd mailserver
pnpm install
```

### Configuration

Create a `.env` file in the `mailserver` directory with the following variables:

```env
PORT=4000
MONGO_URI=mongodb://localhost:27017
DB_NAME=trashmail
SMTP_PORT=2525
DOMAIN=localhost
ALLOWED_DOMAINS=localhost,example.com
JWT_SECRET=your_super_secret_jwt_key
BCRYPT_SALT_ROUNDS=10
JWT_EXPIRY=24h
EMAIL_RETENTION_DAYS=30
# TRUST_PROXY: Configure based on your deployment
# 0 = No proxy (local development)
# 1 = Behind one proxy (e.g., Nginx)
# 2 = Behind two proxies (e.g., Cloudflare + Nginx)
TRUST_PROXY=0
# FORCE_HTTPS: set to true ONLY when serving behind TLS — enables HSTS and
# the upgrade-insecure-requests CSP directive. Leaving it unset keeps
# plain-HTTP self-hosted deployments working in modern browsers.
FORCE_HTTPS=false
# WEBHOOK_ALLOW_PRIVATE: set to true to allow webhook URLs that point at
# private/loopback addresses (self-hosted escape hatch; SSRF checks skipped).
WEBHOOK_ALLOW_PRIVATE=false
```

**IMPORTANT - TRUST_PROXY Security:**
- Set `TRUST_PROXY=0` for local development (no reverse proxy)
- Set `TRUST_PROXY=1` if behind one proxy (e.g., Nginx only)
- Set `TRUST_PROXY=2` if behind Cloudflare + Nginx
- **Incorrect values allow attackers to bypass rate limiting!**
- Count your proxy hops: Client → Cloudflare (1) → Nginx (2) → Docker → App

### Running

```shell
node server.js
```

The backend will run on port 4000, SMTP on port 2525

## Testing

### Backend Tests

The backend includes comprehensive API tests with JWT authentication.

```shell
cd mailserver
pnpm test
```

### Email Testing Script

A test script is provided to send complex HTML emails with attachments via local SMTP.

```shell
./test_email.sh
```

This script sends a test email to `test@domain.com` with HTML content and attachments.

## Deployment

The frontend and backend can be deployed separately. The React frontend can be built and served using any web server. The Node.js backend can be deployed to a server or hosting service like AWS or Home Server like Raspberry Pi with port forwarding. Make sure to configure the frontend to point to the correct backend URL.

### Deploying with Docker

For those who prefer a containerized deployment, Docker can be used to easily set up and run TrashMail. The repository includes a Dockerfile (based on `node:26-bookworm-slim`, Node 26 LTS) and a `docker-compose.yml` to simplify this process.

#### Docker Setup

1. **Build the Docker Image**:
   Ensure you are in the root directory of the project and run:

   ```shell
   docker build -t trashmail-app .
   ```

2. **Run the Docker Container**:
   After building the image, you can start the container using:

   ```shell
   sudo docker run -d \
     -p 4000:4000 \
     -p 2525:25 \
     -v ./attachments:/React-TrashMail/mailserver/attachments \
     -e REACT_APP_API_URL= \
     -e REACT_APP_DOMAINS='["example.com"]' \
     -e JWT_SECRET=your-super-secret-key-change-in-production \
     -e ALLOWED_DOMAINS=example.com \
     -e EMAIL_RETENTION_DAYS=30 \
     --name trashmail-container \
     hppanpaliya/react-trashmail:latest
   ```

   **Important**: Always set a strong `JWT_SECRET` in production!
   
   This command starts the TrashMail application and exposes it on ports 4000 (API) and 2525 (SMTP).
   
3. **Docker Compose (recommended for local or simple setups)**

   A `docker-compose.yml` is provided which by default pulls your published image `hppanpaliya/react-trashmail:latest` and runs it alongside a `mongo` (MongoDB 8) service. To start the stack:

   ```shell
   docker-compose up -d
   ```

   The compose file will set `MONGO_URI=mongodb://mongo:27017` for the app by default.

   To build and use the local Dockerfile instead of pulling the published image, uncomment the `build:` section in `docker-compose.yml`.

4. **Accessing the Application**:
   Once the container(s) are running, the app (frontend + API, served from the same origin) is available at [http://localhost:4000](http://localhost:4000).

#### Docker environment variables and volume options:

| Option/Variable                                            | Description                                                                                                                           | Default |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `-e REACT_APP_API_URL=`                                    | Sets the API URL. Leave empty or set to the backend URL if hosted externally. Example: `-e REACT_APP_API_URL=http://backendhost:4000` | Empty (uses same host) |
| `-e REACT_APP_DOMAINS='["example.com", "example.org"]'`    | Specifies the domains for the email service. Set to desired domains.                                                                  | Required |
| `-e PORT=4000`                                             | Backend API server port                                                                                                               | 4000 |
| `-e MONGO_URI=mongodb://localhost:27017`                   | MongoDB connection string                                                                                                             | mongodb://localhost:27017 |
| `-e DB_NAME=trashmail`                                     | Database name                                                                                                                         | trashmail |
| `-e SMTP_PORT=2525`                                        | SMTP server port                                                                                                                      | 25 (in-image default; docker-compose sets 2525) |
| `-e ALLOWED_DOMAINS=example.com,test.org`                  | Comma-separated list of allowed email domains                                                                                          | example.com |
| `-e JWT_SECRET=your-secret-key`                            | **Required** - Secret key for JWT token signing. **Must be changed in production!**                                                   | your-secret-key-change-this-in-prod |
| `-e JWT_EXPIRY=24h`                                        | JWT token expiration time                                                                                                             | 24h |
| `-e BCRYPT_SALT_ROUNDS=10`                                 | Bcrypt salt rounds for password hashing                                                                                               | 10 |
| `-e EMAIL_RETENTION_DAYS=30`                               | Number of days to retain emails before automatic cleanup                                                                              | 30 |
| `-e FORCE_HTTPS=true`                                      | Enable HSTS + upgrade-insecure-requests. Only set when serving behind TLS; breaks plain-HTTP deployments if enabled without it.        | false |
| `-e WEBHOOK_ALLOW_PRIVATE=true`                            | Allow webhook deliveries to private/loopback addresses (skips SSRF protection)                                                         | false |
| `-v ./attachments:/React-TrashMail/mailserver/attachments` | Volume mount for attachments. Maps a local directory to a container directory.                                                        | Required |
| `-v /my/local/mongodb:/data/db`                            | (Optional) Volume mount for MongoDB data. Maps a local directory to the MongoDB data directory in the container.                      | Optional |

These options and environment variables are crucial for configuring the TrashMail application within the Docker environment, especially for handling backend API communication and data persistence.

### Docker Troubleshooting

#### Container Status Shows "unhealthy"

Check container logs:
```shell
docker logs trashmail-container
```

#### "invalid ELF header" or bcrypt errors

This occurs when node_modules from your host machine are present during build. Solutions:

1. **Clean build** (recommended):
   ```shell
   # Remove local node_modules before building
   rm -rf mailserver/node_modules react/node_modules
   docker build -t trashmail-app .
   ```

2. **Add .dockerignore file**:
   Create a `.dockerignore` file in the project root:
   ```
   node_modules
   npm-debug.log
   .git
   .env
   ```

#### Check Container Health
```shell
# View running containers and their status
docker ps

# Access container shell for debugging
docker exec -it trashmail-container /bin/bash

# View real-time logs
docker logs -f trashmail-container
```

#### Restart Container
```shell
docker restart trashmail-container
```

#### Clean Restart
```shell
# Stop and remove container
docker stop trashmail-container
docker rm trashmail-container

# Rebuild image and run
docker build -t trashmail-app .
docker run -d -p 4000:4000 -p 2525:25 [...options...] trashmail-app
```


## Support

If you encounter any issues or have any questions or suggestions, please open an issue in the GitHub repository.

## Acknowledgments

Thanks to the contributors of the libraries used in this project for their excellent work.
