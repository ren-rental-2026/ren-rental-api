/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { httpServerHandler } from "cloudflare:node";
import { env } from "cloudflare:workers";
import { createApp } from "./app.js";
import { configureDatabase } from "./lib/prisma.js";
import { configureAccessGuard } from "./middleware/access.js";

const origins = (env.CORS_ORIGIN ?? "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

if (env.HYPERDRIVE) {
  configureDatabase(env.HYPERDRIVE.connectionString);
}

if (env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUDIENCE && env.ADMIN_EMAILS) {
  configureAccessGuard({
    issuer: env.CF_ACCESS_TEAM_DOMAIN,
    audience: env.CF_ACCESS_AUDIENCE,
    emails: env.ADMIN_EMAILS.split(",").map((email) => email.trim()),
  });
}

const port = 8787;
createApp(origins).listen(port);

export default httpServerHandler({ port });
