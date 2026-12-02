import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      enabled: true,
      include: ["src/**/*.ts", "scripts/**/*.js", "*.config.{js,ts}"],
      exclude: ["src/generated/**"],
      reporter: ["text", "json", "html", "json-summary"],
      thresholds: {
        perFile: true,
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});
