import { callbackRateLimit } from "./callback-rate-limit.js";
/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app.js";
import { configureDatabase, flushDatabaseDisconnects } from "./lib/prisma.js";
import { configureAccessGuard } from "./middleware/access.js";

const origins = (env.CORS_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUDIENCE && env.ADMIN_EMAILS) {
  configureAccessGuard({
    issuer: env.CF_ACCESS_TEAM_DOMAIN,
    audience: env.CF_ACCESS_AUDIENCE,
    emails: env.ADMIN_EMAILS.split(",").map((email) => email.trim()),
  });
}

const port = 8787;
createApp(origins).listen(port);

const handler = httpServerHandler({ port });
let databaseConfigured = false;

export default {
  async fetch(...args: Parameters<typeof handler.fetch>) {
    // Hyperdrive exposes its connection string only during a request.
    if (!databaseConfigured && env.HYPERDRIVE) {
      configureDatabase(env.HYPERDRIVE.connectionString);
      databaseConfigured = true;
    }
    const blocked = await callbackRateLimit(args[0], env.CALLBACK_RATE_LIMITER);
    if (blocked) return blocked;
    const response = await handler.fetch(...args);
    await flushDatabaseDisconnects();
    return response;
  },
};
