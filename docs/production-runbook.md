# Production runbook

## Alert definitions

`config/monitoring-alerts.json` defines source-controlled alert thresholds.
The production provider must create alerts with the same names and thresholds.
Run `npm run monitoring:check` in CI before deployment.

The alert definitions are not a live provider configuration. Configure the
provider-specific alert rules in the deployment environment and verify delivery.
Set up a Workers Logs Monitor for `callback_email_delivery_unconfirmed` with
`status = 201` and `emailSent = false` using the window and threshold from
`callback_failure_rate`. Subscribe to `callback_email_state_write_failed` as
well. The HTTP callback monitor separately covers 5xx responses.

## Request correlation

- Every API response has an `X-Request-Id` header.
- Error responses include `error.requestId`.
- Correlate UI error events and API logs using the request ID.
- Never log JWT assertions, request bodies, callback details or database connection strings.

## Health and readiness

- `GET /health` checks process liveness only.
- `GET /ready` checks database connectivity.
- Alert when `/ready` returns non-200 or latency exceeds the deployment target.
- Do not use `/health` as database readiness.

## Database failures

1. Confirm `/ready` and database provider status.
2. Check `DATABASE_UNAVAILABLE` and `P1001` error logs.
3. Verify Hyperdrive/direct connection configuration.
4. Verify the database schema and migration state.
5. Restore the last known-good Worker revision if configuration changed.
6. Apply rollback SQL only after confirming the exact migration and backup.

## Authentication failures

1. Check `AUTHENTICATION_REQUIRED`, `INVALID_ACCESS_TOKEN`, and `ACCESS_DENIED`.
2. Verify Cloudflare Access issuer, audience and staff allowlist.
3. Verify `ADMIN_ROLE_MAP` if restricted roles are enabled.
4. Remove `ADMIN_ROLE_MAP` temporarily only to restore the existing full-staff role.

## Callback failures

1. Confirm callback capture succeeded by checking the inquiry record.
2. Check `callback_email_delivery_unconfirmed`, `callback_email_retry_unconfirmed`, and `callback_email_state_write_failed` logs using the inquiry ID.
3. Verify server-side EmailJS service/template/public key configuration. For UI failures, look for the Pages log event `ren_rental_ui_error` and correlate its request ID with Worker logs.
4. Verify private-key configuration only if required by EmailJS.
5. Keep WhatsApp fallback available.
6. Investigate `UNKNOWN` and stale `SENDING` deliveries using provider activity. Match the inquiry ID from logs to the `inquiry_reference` parameter in the EmailJS request. Only confirmed rejections are eligible for automatic resend on replay. Resolve uncertain deliveries manually and keep the captured inquiry. The Worker schedule retries only confirmed provider throttles, up to three total provider attempts. It also picks up inquiries that were captured but never claimed for an initial send. Uncertain provider outcomes stay out of the schedule. Monitor `callback_email_retry_unconfirmed` and confirm that the schedule and database binding belong to the same environment.

## Rate limiting

1. Check `RATE_LIMITED` and `Retry-After`.
2. Confirm the request route and client IP.
3. Check Cloudflare rate-limit binding availability.
4. Increase limits only after reviewing legitimate traffic.
5. Keep callback and admin limits separate.

## Transaction conflicts

1. Check `CONCURRENT_WRITE`, `IDEMPOTENCY_CONFLICT`, and `IDEMPOTENCY_RESULT_UNAVAILABLE`.
2. Confirm the UI reused the original request ID and body.
3. Refresh the affected record before retrying.
4. Never create a new request ID after the first timed-out submission. Browser recovery keeps a staff-scoped key and a 24-hour retry window. After refresh, use the authorized status check. An unconfirmed result may still be in flight. Verify the business record before clearing the recovery notice and starting again. Legacy keys without a recorded owner cannot be verified through the status endpoint.

## Deployment ordering

For each release environment, set `DATABASE_URL` to its direct database URL
and use `npm run cf:deploy` so pending migrations run before Worker deployment.
Configure Workers Builds to use this same command. Compare the Neon project, branch, and database name for the direct migration URL with the Hyperdrive origin for that environment before releasing. Use a separate database and binding for staging and keep connection strings out of release logs.
A migration error stops that command before deployment. The updated Worker
checks the callback delivery and staff recovery columns through `/ready`. The reconciliation
migration marks legacy enquiries with no recorded delivery attempt as
`UNKNOWN` because the earlier Worker could already have sent their email.
The database defaults to `UNKNOWN` during rollout. The updated Worker
explicitly starts new deliveries in `PENDING`.

## Deployment rollback

1. Promote the last known-good compatible UI build. UI recovery and server paging require the corresponding API revision. Update the UI’s tracked API commit before release.
2. Restore the last known-good Worker revision.
3. Keep API/UI response fields and error codes compatible.
4. Restore previous CORS, Access, database and rate-limit bindings.
5. Use migration rollback SQL only when the deployed application no longer uses the changed schema.
