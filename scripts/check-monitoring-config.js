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
process.stdout.write(
  `Validated ${required.length} alert definitions and ${monitorIds.length} live monitor IDs.\n`,
);
