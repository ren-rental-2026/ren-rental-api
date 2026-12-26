/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  listen: vi.fn(),
  close: vi.fn(),
  disconnect: vi.fn(),
  guard: vi.fn(),
  parseRoleMap: vi.fn(),
}));
vi.mock("dotenv/config", () => ({}));
vi.mock("../src/app.js", () => ({ app: { listen: mock.listen } }));
vi.mock("../src/lib/prisma.js", () => ({
  disconnectDatabase: mock.disconnect,
}));
vi.mock("../src/middleware/access.js", () => ({
  configureAccessGuard: mock.guard,
  parseRoleMap: mock.parseRoleMap,
}));
let signals: Record<string, () => void>;
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.useFakeTimers();
  signals = {};
  for (const name of [
    "PORT",
    "DATABASE_URL",
    "CORS_ORIGIN",
    "CF_ACCESS_TEAM_DOMAIN",
    "CF_ACCESS_AUDIENCE",
    "ADMIN_EMAILS",
  ])
    vi.stubEnv(name, undefined);
  vi.stubEnv("NODE_ENV", "test");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  vi.spyOn(process, "on").mockImplementation(((
    signal: string,
    handler: () => void,
  ) => {
    signals[signal] = handler;
    return process;
  }) as typeof process.on);
  mock.disconnect.mockResolvedValue(undefined);
  mock.close.mockImplementation((callback) => callback());
  mock.listen.mockImplementation((_port, callback) => {
    callback();
    return { close: mock.close };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
it("starts on default port and gracefully closes only once", async () => {
  await import("../src/server.js");
  expect(mock.listen).toHaveBeenCalledWith(4000, expect.any(Function));
  signals.SIGTERM();
  signals.SIGINT();
  await vi.runAllTimersAsync();
  expect(mock.close).toHaveBeenCalledTimes(1);
  expect(mock.disconnect).toHaveBeenCalledTimes(1);
  expect(process.exit).toHaveBeenCalledWith(0);
});
it.each(["abc", "0", "65536"])("rejects invalid port %s", async (port) => {
  vi.stubEnv("PORT", port);
  await expect(import("../src/server.js")).rejects.toThrow("PORT");
});
it("refuses incomplete production configuration", async () => {
  vi.stubEnv("NODE_ENV", "production");
  await expect(import("../src/server.js")).rejects.toThrow("DATABASE_URL");
  expect(mock.guard).toHaveBeenCalledWith({
    issuer: "",
    audience: "",
    emails: [],
    roleMap: undefined,
  });
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgresql://test");
  await expect(import("../src/server.js")).rejects.toThrow("CORS_ORIGIN");
});
it("requires HTTPS and accepts configured production start", async () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("PORT", "4100");
  vi.stubEnv("DATABASE_URL", "postgresql://test");
  vi.stubEnv("CORS_ORIGIN", "http://example.com");
  vi.stubEnv("CF_ACCESS_TEAM_DOMAIN", "https://test.cloudflareaccess.com");
  vi.stubEnv("CF_ACCESS_AUDIENCE", "aud");
  vi.stubEnv("ADMIN_EMAILS", "one@example.com,two@example.com");
  await expect(import("../src/server.js")).rejects.toThrow("HTTPS");
  vi.resetModules();
  vi.stubEnv("CORS_ORIGIN", "https://example.com,https://admin.example.com");
  await import("../src/server.js");
  expect(mock.listen).toHaveBeenCalledWith(4100, expect.any(Function));
});
it("exits on database disconnect failure", async () => {
  mock.disconnect.mockRejectedValue(new Error("disconnect failed"));
  await import("../src/server.js");
  signals.SIGTERM();
  await vi.advanceTimersByTimeAsync(0);
  expect(process.exit).toHaveBeenCalledWith(1);
});
it("forces shutdown when connections do not close", async () => {
  mock.close.mockImplementation(() => {});
  await import("../src/server.js");
  signals.SIGTERM();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(process.exit).toHaveBeenCalledWith(1);
  expect(mock.disconnect).not.toHaveBeenCalled();
});
