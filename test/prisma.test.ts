/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  adapter: vi.fn(),
  constructor: vi.fn(),
  disconnect: vi.fn(),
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
      mocks.disconnect(this.reservation);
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
  });
  expect(mocks.disconnect).toHaveBeenCalledWith(mocks.model);
});
it("uses an explicitly configured database connection", async () => {
  const db = await import("../src/lib/prisma.js");
  db.configureDatabase("postgresql://configured");
  expect(db.prisma.reservation).toBe(mocks.model);
  expect(mocks.adapter).toHaveBeenCalledWith({
    connectionString: "postgresql://configured",
  });
});
it("rejects database configuration after the client has been created", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://test");
  const db = await import("../src/lib/prisma.js");
  void db.prisma.reservation;
  expect(() => db.configureDatabase("postgresql://late")).toThrow(
    "Database configuration must be set before first use.",
  );
});
