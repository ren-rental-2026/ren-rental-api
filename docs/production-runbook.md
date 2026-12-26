# Production runbook

## Alert definitions

`config/monitoring-alerts.json` defines source-controlled alert thresholds.
The production provider must create alerts with the same names and thresholds.
Run `npm run monitoring:check` in CI before deployment.

The alert definitions are not a live provider configuration. Configure the
provider-specific alert rules in the deployment environment and verify delivery.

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
2. Check `callback_email_delivery_failed` logs.
3. Verify server-side EmailJS service/template/public key configuration.
4. Verify private-key configuration only if required by EmailJS.
5. Keep WhatsApp fallback available.
6. Do not discard a captured callback if email delivery fails.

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
4. Never create a new request ID after the first timed-out submission.

## Deployment rollback

1. Promote the last known-good UI build.
2. Restore the last known-good Worker revision.
3. Keep API/UI response fields and error codes compatible.
4. Restore previous CORS, Access, database and rate-limit bindings.
5. Use migration rollback SQL only when the deployed application no longer uses the changed schema.
