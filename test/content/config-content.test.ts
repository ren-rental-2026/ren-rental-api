/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, expect, it, vi } from "vitest";
import { readdir, readFile } from "node:fs/promises";
import { z } from "zod";
import testConfig from "../../vitest.config.js";
import lintConfig from "../../eslint.config.js";
vi.mock("prisma/config", () => ({
  defineConfig: (config: {
    schema?: string;
    migrations?: { path?: string };
    datasource?: { url?: string };
  }) => config,
  env: (name: string) => process.env[name],
}));
afterEach(() => vi.unstubAllEnvs());
it("enforces every coverage metric per authored file", () => {
  expect(testConfig.test?.coverage).toMatchObject({
    enabled: true,
    exclude: ["src/generated/**"],
    thresholds: {
      perFile: true,
      statements: 100,
      branches: 100,
      functions: 100,
      lines: 100,
    },
  });
  expect(lintConfig).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        ignores: expect.arrayContaining(["coverage/**", "src/generated/**"]),
      }),
    ]),
  );
});
it("configures Prisma schema, migrations and external database URL", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://test:test@localhost:5432/test");
  const { default: config } = await import("../../prisma.config.js");
  expect(config.schema).toContain("prisma/schema.prisma");
  expect(config.migrations?.path).toContain("prisma/migrations");
  expect(config.datasource?.url).toBe(process.env.DATABASE_URL);
});
const directory = new URL("../../src/content/", import.meta.url);
const files = (await readdir(directory)).filter((file) =>
  file.endsWith(".json"),
);
it.each(files)("validates bundled content %s", async (file) => {
  const value = JSON.parse(await readFile(new URL(file, directory), "utf8"));
  expect(value.schemaVersion).toBe(1);
  const section = value.content ?? value.ui ?? value.locations;
  expect(section).toBeDefined();
  expect(Object.keys(section).length).toBeGreaterThan(0);
  if (value.locations) {
    const locations = z
      .array(
        z.object({
          id: z.string().min(1),
          name: z.string().min(1),
          postalCode: z.string().regex(/^\d{6}$/),
          active: z.boolean(),
        }),
      )
      .parse(value.locations);
    expect(new Set(locations.map((item) => item.id)).size).toBe(
      locations.length,
    );
  }
  if (value.content?.founders) {
    const founderContent = value.content.founders;
    expect(founderContent.title).toBeTruthy();
    expect(founderContent.subtitle).toBeTruthy();
    expect(Array.isArray(founderContent.founders)).toBe(true);
    expect(
      founderContent.founders.every(
        (item: { name: string; imageUrl: string }) =>
          item.name && item.imageUrl,
      ),
    ).toBe(true);
  }
  if (value.content?.terrainProfiles) {
    expect(
      value.content.terrainProfiles
        .map((item: { id: string }) => item.id)
        .sort(),
    ).toEqual(["highway", "hills", "rural", "urban"]);
  }
});
it("offers cash, UPI and unpaid pickup collection for reservations", async () => {
  const value = JSON.parse(
    await readFile(
      new URL("admin-content/reservation-content.json", directory),
      "utf8",
    ),
  );
  expect(
    value.content.paymentModes.map((item: { id: string }) => item.id).sort(),
  ).toEqual(["cash", "not-paid", "upi"]);
});
