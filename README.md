# Employee Onboarding — Backend

TypeScript REST API for employee registration, document submission, administrative review and record updates.

## System repositories

- [Mobile onboarding app](https://github.com/rmp7439/onboarding-mobile)
- [Administration dashboard](https://github.com/rmp7439/onboarding-admin)
- [DocFix](https://github.com/rmp7439/docfix) — independent document-processing utility with optional integration.

## Architecture

![Static architecture diagram](docs/architecture.svg)

## Features

- Employee registration and update-request workflows
- JWT authentication, account-status checks and role-based access control
- Document and portrait uploads, storage and downloads
- Administrative dashboards, reports, activity logs and notifications
- Bank and organizational-unit management

## Stack

Node.js, Express, TypeScript, Prisma, PostgreSQL, Supabase, AWS SDK and optional DocFix processing.

## Local development

Use an isolated development database and a compatible Node.js LTS release.

```sh
npm ci
npx prisma generate
npm run dev
```

Configure environment variables before starting the server. The API defaults to port 5000 with routes under /api. Apply Prisma migrations to your development database using `npx prisma migrate dev`. Never run development migrations against production.

| Variable | Purpose |
| --- | --- |
| DATABASE_URL | PostgreSQL connection |
| JWT_SECRET | Strong, unique signing secret |
| PORT | HTTP port (default 5000) |
| NODE_ENV | Runtime environment |
| CORS_ORIGIN | Allowed dashboard origin |
| RESEND_API_KEY | Email integration |
| ADMIN_NOTIFICATION_EMAIL | Notification recipient |
| MAIL_FROM | Email sender |
| QSTASH_CURRENT_SIGNING_KEY | Scheduled request verification |
| QSTASH_NEXT_SIGNING_KEY | Signing-key rotation |

Storage and optional document-processing integrations require additional configuration; consult the source configuration and [DocFix integration guide](docs/docfix-integration.md). The table is not a complete deployment manifest.

## Validation

```sh
npm run build
```

Security and document-processing tests are under `tests/`. The DocFix workflow is under `.github/workflows/`.

## Data handling

Use synthetic records and documents for development. Never commit employee information, real identity documents, database dumps, credentials or production logs. Server-side authorization and deployment configuration must be reviewed before production use.

### Isolated physical testing

Start with a clean worktree and generate Prisma there. Do not copy a production .env.
Non-production server/job startup validates the configuration **after** Prisma loads it:
use a loopback PostgreSQL URL, loopback Supabase URL, a dedicated `emp-test-` bucket,
local service key, no Resend/QStash credentials, and disabled DocFix/overflow.
The email and push senders also refuse external delivery outside an explicitly
production launch; the scheduled reminder endpoint/job is disabled locally.
In-app local push notification records can still be tested without sending externally.
Production launch must explicitly set NODE_ENV=production before loading the application,
not merely in a repository .env. Do not point test processes at production or copy its credentials.

Run the TypeScript security suite after `npm run build`; its production startup
subprocess checks the compiled environment module.
