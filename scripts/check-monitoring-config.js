/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import process from "node:process";
import { readFile } from "node:fs/promises";
import { URL } from "node:url";

const config = JSON.parse(
  await readFile(
    new URL("../config/monitoring-alerts.json", import.meta.url),
    "utf8",
  ),
);
const required = [
  "api_5xx_rate",
  "database_unavailable",
  "authentication_failure_rate",
  "callback_failure_rate",
  "api_unavailable_rate",
  "rate_limit_hits",
  "transaction_conflict_rate",
  "worker_configuration_failure",
  "migration_mismatch",
  "request_latency_p95_ms",
];
for (const name of required) {
  const alert = config.alerts?.[name];
  if (!alert || !alert.windowMinutes || !alert.severity)
    throw new Error(`Monitoring alert is incomplete: ${name}`);
}
const monitorIds = Object.values(config.cloudflareMonitors ?? {});
if (
  monitorIds.length !== 5 ||
  monitorIds.some((id) => !/^[0-9a-f]{32}$/i.test(id))
)
  throw new Error("Cloudflare monitor IDs are incomplete.");
const monitorDefinitions = config.monitorDefinitions ?? {};
if (
  Object.keys(monitorDefinitions).length !== monitorIds.length ||
  Object.keys(config.cloudflareMonitors).some(
    (name) => !monitorDefinitions[name]?.alert,
  )
)
  throw new Error("Cloudflare monitor definitions are incomplete.");
for (const definition of Object.values(monitorDefinitions)) {
  if (!config.alerts?.[definition.alert])
    throw new Error(`Unknown alert definition: ${definition.alert}`);
  if (
    !Number.isInteger(definition.status) ||
    definition.status < 100 ||
    definition.status > 599 ||
    !["=", ">="].includes(definition.operator)
  )
    throw new Error(`Invalid HTTP monitor rule: ${definition.alert}`);
}
const delivery = config.logMonitors?.callback_email_delivery;
if (
  delivery?.alert !== "callback_failure_rate" ||
  delivery.event !== "callback_email_delivery_unconfirmed" ||
  delivery.status !== 201 ||
  delivery.emailSent !== false
)
  throw new Error("Callback delivery log monitor is incomplete.");
for (const [key, event] of Object.entries({
  callback_retry: "callback_email_retry_unconfirmed",
  callback_state_write: "callback_email_state_write_failed",
})) {
  const rule = config.logMonitors?.[key];
  if (rule?.alert !== "callback_failure_rate" || rule.event !== event)
    throw new Error(`Missing callback monitoring rule: ${key}`);
}
process.stdout.write(
  `Validated ${required.length} alert definitions and ${monitorIds.length} live monitor IDs.\n`,
);
