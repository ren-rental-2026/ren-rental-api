/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  adapter: vi.fn(),
  constructor: vi.fn(),
  disconnect: vi.fn(() => Promise.resolve()),
  model: { value: "model" },
}));
vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {
    constructor(options: unknown) {
      mocks.adapter(options);
    }
  },
}));
vi.mock("../src/generated/prisma/client.js", () => ({
  PrismaClient: class {
    reservation = mocks.model;
    constructor(options: unknown) {
      mocks.constructor(options);
    }
    $disconnect() {
      return mocks.disconnect(this.reservation);
    }
  },
}));
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
it("does not create a client for import or an unused disconnect", async () => {
  const db = await import("../src/lib/prisma.js");
  await db.disconnectDatabase();
  expect(mocks.constructor).not.toHaveBeenCalled();
});
it("fails clearly without database configuration", async () => {
  vi.stubEnv("DATABASE_URL", undefined);
  const db = await import("../src/lib/prisma.js");
  expect(() => db.prisma.reservation).toThrow("DATABASE_URL");
});
it("lazily creates one client and binds methods to it", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://test");
  const db = await import("../src/lib/prisma.js");
  expect(db.prisma.reservation).toBe(mocks.model);
  expect(db.prisma.reservation).toBe(mocks.model);
  await db.prisma.$disconnect();
  await db.disconnectDatabase();
  expect(mocks.constructor).toHaveBeenCalledTimes(1);
  expect(mocks.adapter).toHaveBeenCalledWith({
    connectionString: "postgresql://test",
    max: 1,
  });
  expect(mocks.disconnect).toHaveBeenCalledWith(mocks.model);
});
it("uses an explicitly configured database connection", async () => {
  const db = await import("../src/lib/prisma.js");
  db.configureDatabase("postgresql://configured");
  expect(db.prisma.reservation).toBe(mocks.model);
  expect(mocks.adapter).toHaveBeenCalledWith({
    connectionString: "postgresql://configured",
    max: 1,
  });
});
it("prefers the pooled database URL when no Hyperdrive binding is configured", async () => {
  vi.stubEnv("DATABASE_URL_POOLED", "postgresql://pooled");
  const db = await import("../src/lib/prisma.js");
  expect(db.prisma.reservation).toBe(mocks.model);
  expect(mocks.adapter).toHaveBeenCalledWith({
    connectionString: "postgresql://pooled",
    max: 1,
  });
});
it("scopes a Worker database client to the request and disconnects on response close", async () => {
  const db = await import("../src/lib/prisma.js");
  db.configureDatabase("postgresql://worker");
  const listeners: Record<string, () => void> = {};
  const response = {
    once: vi.fn((event: string, listener: () => void) => {
      listeners[event] = listener;
      return response;
    }),
  };
  const next = vi.fn(() => {
    expect(db.prisma.reservation).toBe(mocks.model);
  });

  db.databaseRequestContext({} as never, response as never, next);
  expect(next).toHaveBeenCalledOnce();
  expect(mocks.constructor).toHaveBeenCalledOnce();
  listeners.close?.();
  listeners.finish?.();
  await db.flushDatabaseDisconnects();
  expect(mocks.disconnect).toHaveBeenCalledOnce();
});
it("rejects database configuration after the client has been created", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://test");
  const db = await import("../src/lib/prisma.js");
  void db.prisma.reservation;
  expect(() => db.configureDatabase("postgresql://late")).toThrow(
    "Database configuration must be set before first use.",
  );
});

it("runs isolated scheduled callback retries and disconnects on failure", async () => {
  const db = await import("../src/lib/prisma.js");
  const work = vi.fn(async () => "done");
  expect(await db.withDatabaseClient("postgresql://scoped", work)).toBe("done");
  await expect(
    db.withDatabaseClient("postgresql://scoped", async () => {
      throw Error("retry failed");
    }),
  ).rejects.toThrow("retry failed");
  expect(mocks.disconnect).toHaveBeenCalledTimes(2);
  await db.flushDatabaseDisconnects();
});

it("passes through requests without a configured worker connection", async () => {
  const db = await import("../src/lib/prisma.js");
  const next = vi.fn();
  db.databaseRequestContext({} as never, {} as never, next);
  expect(next).toHaveBeenCalledOnce();
});
