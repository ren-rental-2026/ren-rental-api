/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import "dotenv/config";
import { app } from "./app.js";
import { disconnectDatabase } from "./lib/prisma.js";
import { configureAccessGuard, parseRoleMap } from "./middleware/access.js";
const port = Number(process.env.PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("PORT must be a valid TCP port.");
if (process.env.NODE_ENV === "production") {
  configureAccessGuard({
    issuer: process.env.CF_ACCESS_TEAM_DOMAIN ?? "",
    audience: process.env.CF_ACCESS_AUDIENCE ?? "",
    emails: (process.env.ADMIN_EMAILS ?? "").split(",").filter(Boolean),
    roleMap: parseRoleMap(process.env.ADMIN_ROLE_MAP),
  });
  if (!process.env.DATABASE_URL || !process.env.CORS_ORIGIN)
    throw new Error("DATABASE_URL and CORS_ORIGIN are required in production.");
  for (const origin of process.env.CORS_ORIGIN.split(","))
    if (new URL(origin.trim()).protocol !== "https:")
      throw new Error("Production origins must use HTTPS.");
}
const server = app.listen(port, () =>
  console.info("Ren Rental API listening on port " + port),
);
server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
let closing = false;
const shutdown = () => {
  if (closing) return;
  closing = true;
  const timer = setTimeout(() => process.exit(1), 10_000);
  timer.unref();
  server.close(() => {
    void disconnectDatabase()
      .then(() => {
        clearTimeout(timer);
        process.exit(0);
      })
      .catch(() => process.exit(1));
  });
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
