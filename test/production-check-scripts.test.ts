import { afterEach, expect, it, vi } from "vitest";
const fs = vi.hoisted(() => ({ readdir: vi.fn(), readFile: vi.fn() }));
vi.mock("node:fs/promises", () => fs);
afterEach(() => vi.restoreAllMocks());

it("validates migration directory, contents and provider", async () => {
  const stdout = vi
    .spyOn(process.stdout, "write")
    .mockImplementation(() => true);
  fs.readdir.mockResolvedValue([
    { name: "20261226000000_initial", isDirectory: () => true },
  ]);
  fs.readFile.mockImplementation(async (url) =>
    String(url).endsWith(".toml") ? 'provider = "postgresql"' : "SELECT 1;",
  );
  vi.resetModules();
  await import("../scripts/check-migrations.js");
  expect(stdout).toHaveBeenCalled();
  for (const [entries, contents, message] of [
    [[], "", "No Prisma migrations"],
    [[{ name: "bad", isDirectory: () => true }], "", "Invalid migration"],
    [
      [{ name: "20261226000000_initial", isDirectory: () => true }],
      "",
      "Migration is empty",
    ],
    [
      [{ name: "20261226000000_initial", isDirectory: () => true }],
      "SELECT 1",
      "migration lock",
    ],
  ] as const) {
    fs.readdir.mockResolvedValue(entries);
    fs.readFile.mockResolvedValue(contents);
    vi.resetModules();
    await expect(import("../scripts/check-migrations.js")).rejects.toThrow(
      message,
    );
  }
});

it("validates monitoring definitions and rejects invalid configuration", async () => {
  const stdout = vi
    .spyOn(process.stdout, "write")
    .mockImplementation(() => true);
  const names = [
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
  const config = {
    alerts: Object.fromEntries(
      names.map((n) => [n, { windowMinutes: 5, severity: "high" }]),
    ),
    cloudflareMonitors: Object.fromEntries(
      names.slice(0, 5).map((n) => [n, "a".repeat(32)]),
    ),
    monitorDefinitions: Object.fromEntries(
      names
        .slice(0, 5)
        .map((n) => [n, { alert: n, status: 500, operator: ">=" }]),
    ),
    logMonitors: {
      callback_email_delivery: {
        alert: "callback_failure_rate",
        event: "callback_email_delivery_unconfirmed",
        status: 201,
        emailSent: false,
      },
      callback_retry: {
        alert: "callback_failure_rate",
        event: "callback_email_retry_unconfirmed",
      },
      callback_state_write: {
        alert: "callback_failure_rate",
        event: "callback_email_state_write_failed",
      },
    },
  };
  fs.readFile.mockResolvedValue(JSON.stringify(config));
  vi.resetModules();
  await import("../scripts/check-monitoring-config.js");
  expect(stdout).toHaveBeenCalled();
  for (const mutate of [
    (c) => delete c.alerts.api_5xx_rate,
    (c) => delete c.cloudflareMonitors.api_5xx_rate,
    (c) => delete c.monitorDefinitions.api_5xx_rate,
    (c) => (c.monitorDefinitions.api_5xx_rate.alert = "unknown"),
    (c) => (c.monitorDefinitions.api_5xx_rate.status = 0),
    (c) => delete c.logMonitors.callback_email_delivery,
    (c) => delete c.logMonitors.callback_retry,
  ]) {
    const invalid = structuredClone(config);
    mutate(invalid);
    fs.readFile.mockResolvedValue(JSON.stringify(invalid));
    vi.resetModules();
    await expect(
      import("../scripts/check-monitoring-config.js"),
    ).rejects.toThrow();
  }
});

it("rejects absent monitoring sections", async () => {
  const alerts = Object.fromEntries(
    [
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
    ].map((name) => [name, { windowMinutes: 5, severity: "high" }]),
  );
  const cloudflareMonitors = Object.fromEntries(
    Object.keys(alerts)
      .slice(0, 5)
      .map((name) => [name, "a".repeat(32)]),
  );
  for (const config of [
    { alerts },
    { alerts, cloudflareMonitors },
    { alerts, cloudflareMonitors, monitorDefinitions: {} },
  ]) {
    fs.readFile.mockResolvedValue(JSON.stringify(config));
    vi.resetModules();
    await expect(
      import("../scripts/check-monitoring-config.js"),
    ).rejects.toThrow();
  }
});
