/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetCloudflareNodeMock } from "./support/cloudflare-node.js";
import { resetCloudflareWorkersMock } from "./support/cloudflare-workers.js";

const mocks = vi.hoisted(() => ({
  app: { listen: vi.fn() },
  createApp: vi.fn(),
  configureDatabase: vi.fn(),
  flushDatabaseDisconnects: vi.fn(),
  configureAccessGuard: vi.fn(),
  parseRoleMap: vi.fn(),
}));

vi.mock("../src/app.js", () => ({ createApp: mocks.createApp }));
vi.mock("../src/lib/prisma.js", () => ({
  configureDatabase: mocks.configureDatabase,
  flushDatabaseDisconnects: mocks.flushDatabaseDisconnects,
}));
vi.mock("../src/middleware/access.js", () => ({
  configureAccessGuard: mocks.configureAccessGuard,
  parseRoleMap: mocks.parseRoleMap,
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  resetCloudflareNodeMock();
  resetCloudflareWorkersMock();
  mocks.createApp.mockReturnValue(mocks.app);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it("starts the worker with local CORS defaults", async () => {
  const worker = await import("../src/worker.js");
  const { handlerOptions } = await import("./support/cloudflare-node.js");
  const response = await worker.default.fetch(
    new Request("http://localhost/health"),
    {},
    {},
  );
  expect(await response.text()).toBe("mock HTTP response");
  expect(handlerOptions).toEqual([{ port: 8787 }]);
  expect(mocks.createApp).toHaveBeenCalledWith(
    ["http://localhost:5173"],
    expect.objectContaining({
      serviceId: undefined,
      templateId: undefined,
      publicKey: undefined,
      privateKey: undefined,
    }),
  );
  expect(mocks.app.listen).toHaveBeenCalledWith(8787);
  expect(mocks.configureDatabase).not.toHaveBeenCalled();
  expect(mocks.configureAccessGuard).not.toHaveBeenCalled();
});

it("applies worker CORS, Hyperdrive, and Access bindings", async () => {
  const { resetCloudflareWorkersMock } =
    await import("./support/cloudflare-workers.js");
  resetCloudflareWorkersMock({
    CORS_ORIGIN: "https://one.example, , https://two.example ",
    HYPERDRIVE: { connectionString: "postgresql://worker" },
    CF_ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    CF_ACCESS_AUDIENCE: "worker-audience",
    ADMIN_EMAILS: "one@example.com, two@example.com ",
  });
  const worker = await import("../src/worker.js");
  expect(mocks.createApp).toHaveBeenCalledWith(
    ["https://one.example", "https://two.example"],
    expect.objectContaining({
      serviceId: undefined,
      templateId: undefined,
      publicKey: undefined,
      privateKey: undefined,
    }),
  );
  expect(mocks.configureDatabase).not.toHaveBeenCalled();
  await worker.default.fetch(new Request("http://localhost/health"), {}, {});
  await worker.default.fetch(new Request("http://localhost/health"), {}, {});
  expect(mocks.configureDatabase).toHaveBeenCalledExactlyOnceWith(
    "postgresql://worker",
  );
  expect(mocks.configureAccessGuard).toHaveBeenCalledWith({
    issuer: "https://team.cloudflareaccess.com",
    audience: "worker-audience",
    emails: ["one@example.com", "two@example.com"],
    roleMap: undefined,
  });
});

it.each([
  { CF_ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com" },
  {
    CF_ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    CF_ACCESS_AUDIENCE: "worker-audience",
  },
  { CORS_ORIGIN: "", CF_ACCESS_TEAM_DOMAIN: "" },
])(
  "skips incomplete Access settings and supports empty CORS origins: %o",
  async (bindings) => {
    const { resetCloudflareWorkersMock } =
      await import("./support/cloudflare-workers.js");
    resetCloudflareWorkersMock(bindings);
    await import("../src/worker.js");
    expect(mocks.configureAccessGuard).not.toHaveBeenCalled();
    if (bindings.CORS_ORIGIN === "")
      expect(mocks.createApp).toHaveBeenCalledWith([], expect.any(Object));
  },
);

it("blocks callback requests at the edge before forwarding", async () => {
  const worker = await import("../src/worker.js");
  const response = await worker.default.fetch(
    new Request("https://example.com/api/v1/inquiries/callback", {
      method: "POST",
    }),
    {},
    {},
  );
  expect(response.status).toBe(503);
});

it("fails closed in production when required bindings are missing", async () => {
  const { resetCloudflareWorkersMock } =
    await import("./support/cloudflare-workers.js");
  resetCloudflareWorkersMock({
    ENVIRONMENT: "production",
    CORS_ORIGIN: "https://example.com",
    CF_ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
    CF_ACCESS_AUDIENCE: "worker-audience",
    ADMIN_EMAILS: "staff@example.com",
    HYPERDRIVE: { connectionString: "postgresql://worker" },
  });
  await expect(import("../src/worker.js")).rejects.toThrow(
    "rate-limit bindings",
  );
});
