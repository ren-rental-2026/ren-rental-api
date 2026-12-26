<!--
@author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
GitHub: sathiskumar-c
-->

# Ren Rental API

Node.js / TypeScript / Express API for the Ren Rental UI. PostgreSQL provisioning and frontend API integration are separate steps. Amounts are **whole INR rupees**, never paise. Cash and UPI are the only payment methods.

## Run locally

1. Install dependencies: npm ci.
2. Copy .env.example to .env and supply the direct Neon URL as `DATABASE_URL` and the pooled Neon URL as `DATABASE_URL_POOLED`. The local API runtime prefers the pooled URL; Prisma CLI uses the direct URL.
3. Run npm run prisma:generate. This requires `DATABASE_URL` configuration but does not connect or provision a database.
4. Run npm run dev. Default address: http://localhost:4000.
5. GET /health and GET /api/v1/content/home work without a database. GET /ready checks database connectivity and returns 503 if the database is unavailable.
6. Once the database is provisioned, create/review migrations with npm run db:migrate. No database or migrations have been deployed by this security review.

Build/start: npm run build then npm start. The build copies versioned, repo-managed static content from `src/content/` into `dist/src/content/`; the API serves those files through `/api/v1/content/:key`.

## Cloudflare Workers

The API has a Workers entry point at `src/worker.ts`; the existing Node/Express server remains available for local API development. The pre-production Neon database is connected to Cloudflare through the `HYPERDRIVE` binding in `wrangler.jsonc`. For local Workers development, copy `.dev.vars.example` to `.dev.vars` and set `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` to the pooled Neon URL. The local Node API reads `.env`, preferring `DATABASE_URL_POOLED` for runtime queries; `DATABASE_URL` is the direct URL used by Prisma CLI. Keep both secret files untracked.

The Neon database is provisioned and Hyperdrive is configured, but no Prisma migrations have been created or applied yet. Review the Prisma schema, create and apply the initial migration to the pre-production database, and only then deploy database-backed reservation, billing, and admin workflows. For staff routes, configure `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUDIENCE`, and `ADMIN_EMAILS` as Worker secrets; they continue to require a valid Cloudflare Access JWT. The Worker deployment does not change or create Cloudflare Access policies.

For Workers Builds, configure production deployments with `npm run cf:deploy` and provide the matching direct `DATABASE_URL` as a Workers Builds secret and the tracked feature branch Preview command with `npx wrangler preview`. Existing branch previews can have their own build settings in the Cloudflare dashboard. Preview environments require separate bindings and secrets. Configure a staging Hyperdrive binding before using database-backed preview routes.

Cloudflare CLI authentication is required before deploy (`npx wrangler login`). Use `npm run cf:types` after changing Worker bindings to refresh generated environment types.

## static content source

`src/content/` is the source of truth for stable copy and UI configuration: home page content (including founder profiles), locations, reservation and billing form options, navigation, and history labels. Edit these JSON files in Git and deploy the API to publish changes. Do not put customer, reservation, invoice, payment, inquiry, or history records here; those are operational database records. The API does not write static content to PostgreSQL.

## Cloudflare login and authorization

Keep the existing Cloudflare Access login. The API adds **origin-side verification**, not a second login screen.

Configure CF_ACCESS_TEAM_DOMAIN (https://your-team.cloudflareaccess.com), CF_ACCESS_AUDIENCE (the Access application's audience tag), and ADMIN_EMAILS (comma-separated approved staff email addresses). These values are server configuration. Never trust an email header as authentication. The API verifies the Cf-Access-Jwt-Assertion signature using the configured team's public keys, RS256 algorithm, issuer, audience, expiry, not-before, subject, and staff allowlist.

The API must be behind the appropriate Cloudflare Access application as well as the UI. Prefer a same-origin /api reverse proxy so the browser does not need to handle tokens. Configure public bypass policies only for health, homepage/locations content and POST /api/v1/inquiries/callback. Protect all other API routes. Keep the origin private through a Cloudflare Tunnel or equivalent ingress restriction. The repository cannot verify dashboard policies or tunnel/firewall configuration.

No authentication bypass exists for local development. Use a protected development hostname or a valid development Access token. Missing configuration returns 503 for admin routes; missing/invalid tokens return 401; unapproved staff return 403. Production startup refuses missing auth, database or HTTPS origin configuration.

CORS_ORIGIN is an exact comma-separated origin allowlist. Do not set a wildcard. Cross-site write requests are rejected. Trust-proxy is deliberately not enabled: forwarded client-IP headers cannot be spoofed to evade rate limits. The per-process limiter may group proxied requests under the proxy IP; configure Cloudflare rate limiting by client IP for deployment. Multi-instance deployments need a shared limiter/edge policy; the in-memory limit alone is not a global quota.

## API routes

All paths below start with /api/v1 unless indicated otherwise.

| Method           | Path                                                                                               | Access / purpose                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| GET              | /health (no prefix)                                                                                | Public process liveness; not database readiness                                               |
| GET              | /content/home, /content/locations                                                                  | Public bundled UI content                                                                     |
| GET              | /content/reservation, /content/billing, /content/admin, /content/reservationUi, /content/billingUi | Staff-only form options, navigation and labels                                                |
| GET              | /session                                                                                           | Validated staff subject                                                                       |
| POST             | /inquiries/callback                                                                                | Public callback capture; five requests per 15 minutes per origin IP                           |
| GET, POST        | /customers                                                                                         | Staff customer search/create                                                                  |
| GET, PATCH       | /customers/:id                                                                                     | Staff customer details/edit                                                                   |
| GET              | /vehicles                                                                                          | Active vehicle lookup                                                                         |
| GET, POST        | /reservations                                                                                      | Search/list or create reservation                                                             |
| POST             | /reservations/quote                                                                                | Calculate estimate before saving; no customer/vehicle IDs required                            |
| GET, PATCH       | /reservations/:id                                                                                  | Preview or edit existing reservation                                                          |
| PATCH            | /reservations/:id/status                                                                           | CONFIRMED → COMPLETED                                                                         |
| PATCH            | /reservations/:id/cancellation                                                                     | Cancel with reason, retaining history                                                         |
| GET, POST        | /invoices                                                                                          | History or validated itemized invoice creation                                                |
| POST             | /invoices/quote                                                                                    | Calculate billing intake without saving                                                       |
| POST             | /invoices/intake                                                                                   | Calculate and save the complete billing intake, snapshots and initial payments atomically     |
| GET              | /invoices/:id                                                                                      | Receipt/preview including line items, snapshots and payments                                  |
| POST             | /invoices/:id/payments                                                                             | Append cash/UPI payment; UUID Idempotency-Key header required                                 |
| POST             | /invoices/:id/void                                                                                 | Void unpaid invoice with a reason; paid invoices require a future refund/credit-note workflow |
| GET, POST        | /pending-money                                                                                     | List/filter standalone queue entries or create a customer/owner due                           |
| PATCH            | /pending-money/:id/paid                                                                            | Mark a standalone pending queue entry paid; repeat requests are safe                          |
| GET, POST        | /drafts                                                                                            | List own drafts or save incomplete intake                                                     |
| GET, PUT, DELETE | /drafts/:id                                                                                        | Read/replace/delete own draft only                                                            |
| GET              | /dashboard/summary                                                                                 | Counts, unique vehicles on rent, collected payments and remaining invoice balances            |

DELETE /invoices/:id is intentionally rejected. Financial history is retained. Receipt printing, PDF download, CSV export, calendar selection, and popup behavior remain client operations and do not require separate write APIs. Settings currently has no functional UI workflow to implement. The callback endpoint stores the enquiry and attempts server-side EmailJS delivery. Email failure is reported without discarding the captured enquiry; WhatsApp remains a browser action.

## Callback email configuration

Set `EMAILJS_SERVICE_ID`, `EMAILJS_TEMPLATE_ID`, and `EMAILJS_PUBLIC_KEY` in the API environment. Set `EMAILJS_PRIVATE_KEY` only if the EmailJS account requires server-side private-key access. Keep the private key server-only. Callback capture remains available if email delivery is not configured; the API returns `emailSent: false` and the UI preserves its WhatsApp fallback.

## Staff role and permission mapping

`ADMIN_ROLE_MAP` is optional. If omitted, every allowlisted staff email receives the existing full `staff` role. If present, it must be JSON mapping an email to one of these roles:

| Role           | Permissions                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `staff`        | All admin, reservation, fleet, billing, finance, settings, activity, customer and draft permissions |
| `dashboard`    | Admin shell plus Dashboard summary read                                                             |
| `reservations` | Admin shell plus reservation read/write                                                             |
| `fleet`        | Admin shell plus fleet read/write                                                                   |
| `billing`      | Admin shell plus billing read/write                                                                 |
| `finance`      | Admin shell plus finance read/write                                                                 |
| `settings`     | Admin shell plus settings read/write                                                                |
| `activity`     | Admin shell plus activity read                                                                      |
| `customers`    | Admin shell plus customer read/write                                                                |
| `drafts`       | Admin shell plus draft read/write                                                                   |
| `readonly`     | Read-only access to all permission groups                                                           |

Example:

```json
{ "staff@example.com": "staff", "reviewer@example.com": "readonly" }
```

The API checks permissions before database writes. A role map must contain every allowlisted email that should retain access; an email absent from the map is denied.

## Contracts and UI mapping

See [API repository guide](docs/api-repository-guide.md) for architecture, runtime, routes and operations. See [UI API contract](docs/ui-api-contract.md) for intake groups and the current frontend mapping. The UI uses protected endpoints for reservation detail/edit/status/cancellation, invoice intake/payment/void, history, fleet reads and Finance ledger operations. API draft endpoints exist, but the UI intake forms currently keep drafts in browser localStorage.
The Pending Queue is a standalone API-backed feature with its own table and status lifecycle. Its records do not reference or mutate reservations, invoices, or Finance ledger transactions. Apply the `20261214130000_add_pending_money_queue` migration before using it in a deployed environment.

Pending Queue list responses return all records matching the optional month, partyType, status, and search filters as { data: [], counts, summary, months }. The UI applies pagination locally, matching Reservations and Billing. Details/writes return { data: ... }. Errors return { error: { code, message, requestId, details? } }.

Dates must be ISO timestamps with Z or an explicit offset. Database fields are timestamptz. Year/month filters represent India calendar months, including their UTC boundary offset. Callback travelDate is YYYY-MM-DD and must be today or later in India. Money rejects fractions, negatives and database integer overflow. Unknown write fields are rejected.

Reservations check overlapping pending/confirmed/active bookings in a serializable transaction. A vehicle cannot have two active trips. Closed reservations cannot be edited. Partial edits validate the merged record without resetting omitted values. Prices are recalculated on the server; mismatched submitted totals are rejected. Rates remain staff-entered to match the existing UI, not a centrally locked price list.

The current reservation estimate includes the security deposit, matching the UI. Billing totals exclude security deposits, also matching the UI. Dashboard deposits are the declared deposits on open reservations; this is not a refund ledger. A separate deposit collection/refund workflow is required before using that number as a reconciled cash liability.

Payment writes use serializable transactions and idempotency keys. Reuse the same key only when retrying the identical payment. Concurrent conflicts return 409; refresh and retry with the same key. Invoice reference uniqueness prevents duplicate creation under the same reference. Do not generate a new reference when retrying a submission. Initial invoice payments are amounts applied to that invoice, not an additional cash collection event. Issued customer/vehicle snapshots prevent later customer edits from rewriting the invoice identity.

## Checks and deployment limits

npm test runs automated tests; npm run lint and npm run build check source/build; npm run check runs dependency audit/outdated checks; npm run migration:check validates migration files without connecting to a database; npm run monitoring:check validates alert definitions. npm run ready formats, tests, lints, builds and checks Git whitespace.

## Rollback and compatibility

- Use expand-and-contract migrations. Never remove a column or constraint until all deployed application versions stop using it.
- Before applying a migration, back up the database, apply it to staging, verify existing rows, and document the exact rollback SQL.
- If a Worker deployment fails, restore the last known-good Worker revision and keep the previous CORS, Access, database and rate-limit bindings.
- If `ADMIN_ROLE_MAP` is incomplete, remove it to restore the existing full-staff role. Configure and verify the role map before enabling restricted roles again.
- If callback email delivery fails, keep callback capture available and return `emailSent: false`; do not discard the stored enquiry.
- If pagination is incompatible with a deployed UI, keep the API's existing unpaginated response compatibility until the UI requests bounded pages.
- Keep API response fields and stable error codes compatible across API/UI rollbacks.

See [production runbook](docs/production-runbook.md) for operational procedures.

Security tests exercise actual signed JWTs with local test keys, invalid/missing tokens, staff authorization, encoded content URLs, origin rejection, malformed/oversized bodies, rate limits, strict validation, prices, reservation edits, payment retries and draft ownership. Route tests mock database calls: they do not establish live PostgreSQL constraints, transaction isolation or migration correctness. Run those integration tests after the database is provisioned.

Before public deployment: configure Access policies and environment values, provision/migrate the database, verify concurrent writes against PostgreSQL, connect frontend request/error handling, configure backups and least-privilege database credentials, and retain redacted request logs securely. Write logs contain request ID, actor, method, path and outcome; they are not a durable before/after financial audit ledger. No passwords, access tokens, customer bodies or raw database errors are logged. This review is not a penetration-test certification or a promise of complete security.

## Coverage requirement

Run `npm test` for tests **and coverage together**. `npm run ready` includes the same command. Every authored TypeScript source file, JavaScript utility script, and root tool configuration is measured, including files not imported by tests. All four metrics (statements, branches, functions and lines) must reach 100% for each file or the command fails. Generated Prisma client code is excluded because it is generated third-party implementation. JSON content is checked separately by content tests; JSON, documentation and lockfiles do not have executable line coverage. HTML report: `coverage/index.html`; machine-readable summary: `coverage/coverage-summary.json`.

A 100% result means the measured code paths ran under tests, not that every possible input or production failure has been proven safe. Database calls and startup dependencies are isolated in tests. Live PostgreSQL migrations, concurrency and deployed Cloudflare policies still need integration verification when those environments are set up.
