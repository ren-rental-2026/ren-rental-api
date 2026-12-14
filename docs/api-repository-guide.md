# Ren Rental API Repository Guide

> Scope: current API repository code only: Node/Express, Cloudflare Worker, Prisma, content, routes and tests. This describes source behavior; it cannot prove live database migrations, Access policies, secrets, or production data. Where older README statements differ, verify source and deployment state.

## 1. At a glance

- TypeScript API for the Ren Rental UI; Express 5 app shared by a local Node server and a Cloudflare Worker.
- PostgreSQL via Prisma 7 and the PostgreSQL adapter; Neon/Hyperdrive are the documented deployment setup.
- Zod strict schemas validate requests; unknown write properties are rejected.
- Cloudflare Access JWT is the staff authentication boundary. There is no development auth bypass.
- Whole INR rupees only; payment methods CASH and UPI.
- Reservation statuses: CONFIRMED, COMPLETED, CANCELLED. There is no ACTIVE enum value.
- Operational records live in PostgreSQL. UI copy/configuration is versioned under src/content and served as static API content.

## 2. Repository map

    .
    ├── prisma/schema.prisma          # Models, enums, indexes
    ├── prisma/migrations/            # Versioned SQL migrations
    ├── scripts/                      # Dependency check, content publishing, generated normalization
    ├── src/app.ts                    # Express middleware and route mounts
    ├── src/server.ts                 # Node entry, production config, graceful shutdown
    ├── src/worker.ts                 # Cloudflare Worker and Hyperdrive setup
    ├── src/content/                  # Versioned UI content; not DB records
    │   ├── admin-content/            # Access-protected Admin copy/configuration
    │   └── home-content/             # Public Home content and locations
    ├── src/generated/prisma/         # Generated client; do not hand edit
    ├── src/lib/                      # Shared database and date utilities, Admin helpers
    ├── src/services/admin/           # Admin workflow/business services
    ├── src/middleware/               # Access, security/request context, error response
    ├── src/routes/
    │   ├── admin/                    # Access-protected Admin routes and content
    │   └── public/                   # Public content and inquiry routes
    ├── test/                         # Route, helper, workflow, security and Worker tests
    │   ├── admin/                    # Admin helper and validation tests
    │   ├── content/                  # Static content tests
    │   ├── routes/                   # Public and Admin route tests
    │   └── support/                  # Test-only platform shims and fixtures
    ├── docs/                              # API repository guide and UI/API contract
    │   ├── api-repository-guide.md
    │   └── ui-api-contract.md
    ├── wrangler.jsonc
    ├── prisma.config.ts
    └── package.json / tsconfig.json / vitest.config.ts

## 3. Runtime and request path

### Runtime

- Local Node entry: src/server.ts; default URL http://localhost:4000.
- Worker entry: src/worker.ts; runs the same Express app through cloudflare:node.
- Local Node prefers DATABASE_URL_POOLED, then DATABASE_URL. Prisma CLI uses DATABASE_URL.
- Worker DB access is through HYPERDRIVE, with request-scoped Prisma connections cleaned up after responses.
- .env and .dev.vars are secrets and must remain untracked. Example files contain placeholders only.

### Express middleware order

1. Generate X-Request-Id, disable caching, and log write outcomes (not request bodies).
2. Enforce exact origin allowlist and reject cross-site writes.
3. Helmet, credentialed CORS, global API rate limit, JSON parser (64 KB max).
4. Public GET /health.
5. Public Home and locations content routes.
6. DB request context.
7. Callback inquiry route with 5 requests / 15 minutes limit.
8. Cloudflare Access guard for the remaining /api/v1 routes.
9. Session, Admin content, drafts, customers, vehicles, reservations, invoices, dashboard.
10. Not-found and common error handlers.

The general in-process limiter is 120 requests/minute. It is not a global multi-instance quota; production edge limiting/shared storage is needed for that.

## 4. Authentication and security

- src/middleware/access.ts verifies Cf-Access-Jwt-Assertion using Cloudflare Access JWKS and RS256.
- Validates issuer, audience, required JWT claims/expiry, subject, email and the ADMIN_EMAILS allowlist (case-insensitive).
- No token or invalid/expired token: 401. Valid token without staff email authorization: 403. Missing guard configuration: 503.
- Local development has no authentication bypass.
- CORS is exact-origin; wildcard origins are not supported. Cross-site writes are rejected.
- Request IDs are attached to responses/errors. Write logs record request ID, actor, method, path and status; this is not a full before/after financial audit ledger.
- Access application policies, secrets, tunnel/firewall and live rate-limiting configuration are external to this repo and cannot be verified from source.

## 5. API routes

All paths except /health are prefixed with /api/v1.

| Method           | Path                                                                                               | Access and purpose                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| GET              | /health                                                                                            | Public process liveness only; not DB readiness                         |
| GET              | /content/home, /content/locations                                                                  | Public bundled UI content                                              |
| GET              | /content/reservation, /content/billing, /content/admin, /content/reservationUi, /content/billingUi | Staff UI configuration/content                                         |
| GET              | /session                                                                                           | Verified staff subject/role                                            |
| POST             | /inquiries/callback                                                                                | Public, rate-limited inquiry capture                                   |
| GET, POST        | /customers                                                                                         | Staff search/list and create                                           |
| GET, PATCH       | /customers/:id                                                                                     | Staff read/update                                                      |
| GET              | /vehicles                                                                                          | Active fleet and derived availability/rate                             |
| GET, POST        | /reservations                                                                                      | Search/list and create using customer/vehicle IDs                      |
| POST             | /reservations/quote                                                                                | Calculate estimate without persistence                                 |
| GET, PATCH       | /reservations/:id                                                                                  | Read related record or partially update                                |
| PATCH            | /reservations/:id/status                                                                           | CONFIRMED to COMPLETED                                                 |
| PATCH            | /reservations/:id/cancellation                                                                     | CONFIRMED to CANCELLED with reason                                     |
| GET, POST        | /invoices                                                                                          | Search/list and generic itemized invoice creation                      |
| POST             | /invoices/quote                                                                                    | Calculate billing without persistence                                  |
| POST             | /invoices/intake                                                                                   | Persist invoice, snapshots, line items and initial payments atomically |
| GET              | /invoices/:id                                                                                      | Invoice with reservation, snapshots, line items and payments           |
| POST             | /invoices/:id/payments                                                                             | Append payment; UUID Idempotency-Key required                          |
| POST             | /invoices/:id/void                                                                                 | Void unpaid invoice with reason                                        |
| DELETE           | /invoices/:id                                                                                      | Rejected; financial history retained                                   |
| GET, POST        | /pending-money                                                                                     | List/filter or create standalone Pending Queue entries                 |
| PATCH            | /pending-money/:id/paid                                                                            | Mark a standalone Pending Queue entry paid                             |
| GET, POST        | /drafts                                                                                            | List own drafts or save incomplete intake                              |
| GET, PUT, DELETE | /drafts/:id                                                                                        | Access only caller-owned draft                                         |
| GET              | /dashboard/summary                                                                                 | Reservation/fleet/customer/deposit/invoice summary                     |

Pagination differs by endpoint. Reservations, invoices, and vehicles return the full matching collection when page/pageSize are omitted; when supplied, they return a server-paginated collection. Pending Queue returns all matching entries and summary/count metadata; its UI paginates the returned rows locally. Customers/drafts require/default pagination. Search, status, sort and month filters are schema-validated; year and month must be provided together. Month ranges use India calendar boundaries.

## 6. Reservation creation and lifecycle

### Intake request

POST /reservations/intake accepts a strict JSON object:

- requestId UUID; customer { fullName, phoneNumber, email?, governmentId?, emergencyPhone? }
- vehicleRegistrationNumber
- createdBy, referredBy, takenBy (CUSTOMER/OWNER), selfDrive?
- pickupAt, returnAt (ISO timestamps with Z/offset), pickupLocation, destination, terrain, plannedDistanceKm
- billingScheme DAY/KILOMETRE/PACKAGE and optional rates: dailyRateRupees, extraHourRateRupees, perKmRateRupees, packageAmountRupees
- advancePaidRupees, securityDepositRupees, paymentMethod? (CASH/UPI), paymentCollection (AT_BOOKING/AT_PICKUP)
- currency INR and dispatchChecks from supported reservation checklist IDs

Validation rejects unknown fields, invalid customer/contact/date/money/enums, return not after pickup, missing selected-scheme rate, payment without method, and AT_BOOKING with no amount collected. The server recalculates total; any optional submitted total must match.

### Persistence transaction

1. Calculate total server-side.
2. Start PostgreSQL Serializable transaction.
3. Check intakeRequestId; if already saved, return that record to make repeated intake requests idempotent.
4. Resolve active vehicle by registration; inactive/missing vehicle returns conflict.
5. Upsert customer by unique phone number and update supplied profile values.
6. Reject overlapping CONFIRMED booking for same vehicle/time.
7. Atomically increment ReservationSequence by India booking date and trip date; generate unique reference.
8. Save reservation as CONFIRMED with customer/vehicle foreign keys, customer snapshot, vehicle display snapshot, trip, rates, calculated total, payments/checklist and timestamps.
9. Return HTTP 201 with data and displayReference.

createdAt is DB record creation time; pickupAt/returnAt are trip schedule. Status changes update updatedAt. There is no dedicated completedAt or cancelledAt field.

### Status rules

- New intake starts CONFIRMED.
- PATCH /reservations/:id/status only accepts { status: "COMPLETED" } and only from CONFIRMED.
- PATCH /reservations/:id/cancellation accepts { reason } and only changes CONFIRMED to CANCELLED.
- Completed/cancelled records cannot be edited. No ACTIVE state exists.
- Status changes use serializable transactions and compare current status/updatedAt to detect concurrent writes.

## 7. Billing, invoices and payments

### Invoice intake

POST /invoices/intake accepts { reference, reservationId, dueAt?, intake }.

The strict intake validates billTo, creator/referrer, trip/rates, odometers/included distance, fixed/custom charges, discount, GST, advance/return payments, deposit, payment method and dispatch checks. It rejects bad duration/odometer, missing selected rate, invalid amounts, discount above subtotal and payment above total.

Server computes rental base, line items, subtotal, rounded GST, total, paid and balance. A Serializable transaction verifies the linked reservation is not cancelled, then stores invoice totals/status, validated intakeSnapshot, immutable customer/vehicle snapshots, line items and initial InvoicePayment rows. Invoice payment status is PAID when balance is zero and PENDING otherwise. VOID is a separate invoice lifecycle state. Due dates do not create an OVERDUE status; the current billing workflow uses only Paid and Pending payment states.

### Payment and void

- POST /invoices/:id/payments adds one payment and updates status in a transaction.
- Idempotency-Key is a UUID. Same key + same data returns existing payment; changed data with same key returns 409.
- Payments cannot exceed remaining balance; VOID invoice rejects payment.
- POST /invoices/:id/void allows only unpaid, non-void invoices; stores reason/voidedAt.
- DELETE is disabled. Refund/credit-note workflow is not implemented.
- PDF/print files are not generated or stored by this API; that is UI/browser work.

## 8. Database models

Schema: prisma/schema.prisma. Money is whole INR rupees (integer columns); dates use PostgreSQL timestamptz(3).

| Model               | Role and key data                                                                                                                                                                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer            | Unique phone, identity/contact, createdAt/updatedAt                                                                                                                                                                                                     |
| Vehicle             | Make/model/variant/year, unique registration, seats, dailyRateRupees, active, timestamps                                                                                                                                                                |
| Reservation         | Unique reference; customer/vehicle links; customerSnapshot; createdBy/referredBy/takenBy/selfDrive; intakeRequestId; status; trip dates/route/terrain/distance; rates/total; advance/deposit/method/collection; checks; cancellation reason; timestamps |
| ReservationSequence | Composite India booking-date/trip-date key and last number                                                                                                                                                                                              |
| Invoice             | Unique reference; reservation; billTo/status/issue/due dates; amounts/currency; intake/customer/vehicle snapshots; void fields; timestamps                                                                                                              |
| InvoiceLineItem     | Description, quantity, unit rate and extended amount                                                                                                                                                                                                    |
| InvoicePayment      | Method, amount, paidAt, reference, idempotencyKey unique per invoice                                                                                                                                                                                    |
| CustomerInquiry     | Optional name/email, phone, preferred travel date, source/status/time                                                                                                                                                                                   |
| IntakeDraft         | Verified ownerId, kind, JSON form payload and timestamps                                                                                                                                                                                                |

Customer, vehicle and reservation foreign keys restrict deletion to retain linked history. Invoice line items cascade with invoice deletion at schema level; public invoice DELETE endpoint is rejected.

### Daily rate behavior

- Vehicle model stores dailyRateRupees as an integer.
- GET /vehicles prefers vehicle.dailyRateRupees; fallback is the latest reservation daily rate for DAY billing; if neither exists it returns null.
- Vehicle API has no create/update route in this repository.
- Migrations named for the default Renault Triber and vehicle daily rate exist in this checkout. Files existing does not prove they were applied to a target DB.

## 9. Validation, calculations and dates

- src/lib/admin/schemas.ts contains strict Zod contracts, enums, UUID, timestamp, pagination and money constraints.
- src/lib/admin/pricing.ts calculates all reservation/invoice totals server-side.
- Reservation DAY calculation rounds duration up to hours, then full 24-hour days plus extra hours. KM is planned distance × rate; PACKAGE uses package amount. Terrain surcharge and security deposit are included in reservation total, matching current UI.
- Invoice KM is odometer distance less included distance. Fixed/custom charges enter line items; discount precedes GST; GST rounds to nearest rupee. Security deposit does not enter invoice total.
- India month filters translate Asia/Kolkata month boundaries into UTC.
- Fractions/negative amounts are rejected; max money value is ₹2,000,000,000.

## 10. Content configuration

- src/content stores versioned text, choices, navigation and screen config, not customers/reservations/invoices.
- /content/admin combines common navigation and page metadata with reservation/billing forms, reservation/billing history UI, vehicle UI and Finance screen copy. Finance ledger records are operational data and are not part of this static content bundle.
- Home and locations responses are public and briefly cached. Staff content is Access-protected and no-store.
- scripts/publish-content-files.js copies src/content into dist during build.
- To change static UI content, edit source JSON/TS, keep schemas/UI bundle in sync, then build/deploy API content. Do not put operational records in these files.

## 11. Errors and response contract

Success generally returns { data: ... }; collections add pagination. Errors:

    { error: { code, message, requestId, details? } }

- Zod → 400 VALIDATION_ERROR with field details.
- Duplicate/FK/concurrent write → 409 mapped code.
- Missing record/route → 404.
- Recognized DB unavailable → 503.
- Unhandled failure → safe 500 INTERNAL_SERVER_ERROR; diagnostic details logged with DB credentials redacted.
- Origin/access/rate/body size/encoding errors map to 403/401/429/413/415.
- X-Request-Id response header and error requestId support tracing.
- UI owns user-friendly error copy mappings; it should not show raw backend error.message.

## 12. How the UI uses this API

| UI screen/action           | API calls in current UI                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| Home content               | GET /content/home                                                                                   |
| Admin shell configuration  | GET /content/admin                                                                                  |
| My Vehicles                | GET /vehicles                                                                                       |
| New Reservation submission | POST /reservations/intake                                                                           |
| All Reservations           | GET /reservations                                                                                   |
| Mark complete / cancel     | PATCH /reservations/:id/status or /cancellation                                                     |
| Generate Bill              | GET /reservations?search=..., then POST /invoices/intake                                            |
| Billing History            | GET /invoices                                                                                       |
| Public callback            | Current UI uses EmailJS/WhatsApp. API also has POST /inquiries/callback, a separate DB capture flow |

API capabilities not currently called by UI include session, customer CRUD, draft endpoints, quote endpoints, generic invoice POST, dashboard summary and vehicle writes. The UI does call reservation detail/PATCH for preview/edit, invoice intake and history, invoice payment and invoice void endpoints, reservation status/cancellation endpoints, and Finance ledger endpoints. API route availability does not imply that every route is used by the UI.

The API can paginate, but current UI performs one unpaginated collection request for reservation/invoice history. Omitted page/pageSize currently returns all matching records. Revisit this as data volume grows.

Full field mapping is maintained in ui-api-contract.md. Confirm both repositories before assuming a form edit or local draft is persisted remotely.

## 13. Environment and deployment

Relevant files: .env.example, .dev.vars.example, wrangler.jsonc. Keep actual .env and .dev.vars private/untracked.

- DATABASE_URL: direct URL used by Prisma CLI/migrations.
- DATABASE_URL_POOLED: pooled URL preferred by Node runtime.
- CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: local Wrangler Hyperdrive connection.
- PORT: Node port, default 4000.
- CORS_ORIGIN: exact comma-separated allowed origins.
- CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUDIENCE, ADMIN_EMAILS: Access verification/staff authorization config.

### Migration/deployment status

Migration SQL and a Prisma schema are present in this checkout. Some README text may predate checked-in migration changes. Source cannot show which migration versions are applied to a remote DB, whether production secrets are set, or whether Access policies are active. Verify against the target environment before claiming DB schema/deploy readiness. No migration/deployment command is part of this documentation task.

## 14. Dependencies and engineering checks

Runtime: Prisma client/pg adapter, Express, CORS, dotenv, express-rate-limit, Helmet, jose, pg and Zod.

Dev tooling: TypeScript, tsx, Wrangler, Prisma CLI, ESLint, Prettier, Vitest/V8 coverage, Supertest and type packages.

    npm ci
    npm run dev
    npm run cf:dev
    npm run prisma:generate
    npm run prisma:validate
    npm run db:migrate
    npm run test
    npm run lint
    npm run build
    npm run check
    npm run ready

- Build compiles TypeScript and publishes content into dist.
- Tests run Vitest. Coverage currently requires 100% per-file statements/branches/functions/lines for included source/scripts/config; generated Prisma is excluded.
- Check runs npm audit and npm outdated; audit failure fails the command, outdated results are informational.
- Ready formats files, runs tests/lint/build and git whitespace check. Format mutates files; check Git status first, especially with staged edits.
- Mocked DB route tests do not prove live constraints, migration application, or real PostgreSQL transaction behavior.

## 15. Current boundaries

- No proof of live DB state, production data, Cloudflare policies, secrets, or current environment health from source alone.
- Vehicle create/update is not implemented.
- No dedicated completedAt/cancelledAt; updatedAt is the general update timestamp.
- No PDF storage, invoice deletion, refund, or credit-note workflow.
- API dashboard summary exists; UI dashboard is currently a placeholder.
- The UI uses only a subset of these endpoints; see the Integration status section and [UI API contract](ui-api-contract.md) for the current boundary.
- Keep route, Zod schema, pricing, Prisma model/migration, UI contract and tests aligned when changing behavior.
