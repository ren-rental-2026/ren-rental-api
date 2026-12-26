import { callbackRateLimit } from "./callback-rate-limit.js";
import { adminRateLimit } from "./admin-rate-limit.js";
/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app.js";
import { retryThrottledCallbacks } from "./routes/public/inquiries.js";
import {
  configureDatabase,
  flushDatabaseDisconnects,
  withDatabaseClient,
} from "./lib/prisma.js";
import { configureAccessGuard, parseRoleMap } from "./middleware/access.js";

const origins = (env.CORS_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const adminEmails = (env.ADMIN_EMAILS ?? "")
  .split(",")
  .map((email) => email.trim())
  .filter(Boolean);

if (env.ENVIRONMENT === "production") {
  if (
    !env.CORS_ORIGIN ||
    !env.CF_ACCESS_TEAM_DOMAIN ||
    !env.CF_ACCESS_AUDIENCE ||
    !adminEmails.length ||
    !env.ADMIN_READ_RATE_LIMITER ||
    !env.ADMIN_WRITE_RATE_LIMITER ||
    !env.ADMIN_SEARCH_RATE_LIMITER ||
    !env.AUTH_FAILURE_RATE_LIMITER ||
    !env.CALLBACK_RATE_LIMITER ||
    !env.HYPERDRIVE
  )
    throw new Error(
      "Production CORS, Access, staff allowlist, database and rate-limit bindings are required.",
    );
  for (const origin of origins)
    if (new URL(origin).protocol !== "https:")
      throw new Error("Production origins must use HTTPS.");
  if (!origins.length) throw new Error("Production CORS origins are required.");
}

if (env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUDIENCE && env.ADMIN_EMAILS) {
  configureAccessGuard({
    issuer: env.CF_ACCESS_TEAM_DOMAIN,
    audience: env.CF_ACCESS_AUDIENCE,
    emails: adminEmails,
    roleMap: parseRoleMap(env.ADMIN_ROLE_MAP),
  });
}

const port = 8787;
const callbackConfig = {
  serviceId: env.EMAILJS_SERVICE_ID,
  templateId: env.EMAILJS_TEMPLATE_ID,
  publicKey: env.EMAILJS_PUBLIC_KEY,
  privateKey: env.EMAILJS_PRIVATE_KEY,
};
createApp(origins, callbackConfig).listen(port);

const handler = httpServerHandler({ port });
let databaseConfigured = false;

export default {
  async scheduled() {
    if (
      !callbackConfig.serviceId ||
      !callbackConfig.templateId ||
      !callbackConfig.publicKey
    )
      throw new Error("Callback retries require EmailJS configuration.");
    if (!env.HYPERDRIVE)
      throw new Error(
        "Callback retry requires the environment database binding.",
      );
    await withDatabaseClient(env.HYPERDRIVE.connectionString, () =>
      retryThrottledCallbacks(callbackConfig),
    );
  },
  async fetch(...args: Parameters<typeof handler.fetch>) {
    // Hyperdrive exposes its connection string only during a request.
    if (!databaseConfigured && env.HYPERDRIVE) {
      configureDatabase(env.HYPERDRIVE.connectionString);
      databaseConfigured = true;
    }
    const blocked = await callbackRateLimit(args[0], env.CALLBACK_RATE_LIMITER);
    if (blocked) return blocked;
    const adminBlocked = await adminRateLimit(args[0], {
      admin: env.ADMIN_RATE_LIMITER,
      read: env.ADMIN_READ_RATE_LIMITER,
      write: env.ADMIN_WRITE_RATE_LIMITER,
      search: env.ADMIN_SEARCH_RATE_LIMITER,
      auth: env.AUTH_FAILURE_RATE_LIMITER,
    });
    if (adminBlocked) return adminBlocked;
    const response = await handler.fetch(...args);
    await flushDatabaseDisconnects();
    return response;
  },
};
