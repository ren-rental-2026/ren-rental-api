/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { readdir, readFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

const migrationsDir = fileURLToPath(
  new URL("../prisma/migrations/", import.meta.url),
);
const entries = (await readdir(migrationsDir, { withFileTypes: true }))
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

if (!entries.length) throw new Error("No Prisma migrations were found.");

for (const entry of entries) {
  if (!/^\d{14}_[a-z0-9_]+$/i.test(entry))
    throw new Error(`Invalid migration directory name: ${entry}`);
  const sql = await readFile(
    new URL(`../prisma/migrations/${entry}/migration.sql`, import.meta.url),
    "utf8",
  );
  if (!sql.trim()) throw new Error(`Migration is empty: ${entry}`);
}

const lock = await readFile(
  new URL("../prisma/migrations/migration_lock.toml", import.meta.url),
  "utf8",
);
if (!lock.includes('provider = "postgresql"'))
  throw new Error("The migration lock is not configured for PostgreSQL.");

process.stdout.write(`Validated ${entries.length} migration files.\n`);
