/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  resolve: {
    alias: {
      "cloudflare:node": fileURLToPath(
        new URL("./test/support/cloudflare-node.ts", import.meta.url),
      ),
      "cloudflare:workers": fileURLToPath(
        new URL("./test/support/cloudflare-workers.ts", import.meta.url),
      ),
    },
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reportOnFailure: true,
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
