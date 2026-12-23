/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ApiError } from "../../middleware/errors.js";
const modules = [
  "reservations",
  "billing",
  "vehicles",
  "finance",
  "settings",
  "customers",
] as const;
const querySchema = z.strictObject({
  tab: z.enum(["all", "financial"]).default("all"),
  module: z.enum(modules).optional(),
  year: z
    .string()
    .regex(/^(19|20)\d{2}$/)
    .optional(),
  month: z
    .string()
    .regex(/^(0[1-9]|1[0-2])$/)
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(300).optional(),
});
const cursorSchema = z.strictObject({ at: z.iso.datetime(), id: z.uuid() });
type ActivityRow = {
  id: string;
  actorId: string;
  module: string;
  action: string;
  entityId: string;
  reference: string | null;
  financial: boolean;
  details: unknown;
  createdAt: Date;
};
export const activityRouter = Router();
activityRouter.get("/years", async (_req, res) => {
  const rows = await prisma.$queryRaw<{ year: string }[]>`
    SELECT DISTINCT to_char("createdAt" AT TIME ZONE 'Asia/Kolkata', 'YYYY') AS year
    FROM "AdminActivity" ORDER BY year DESC`;
  res.json(rows.map((row) => row.year));
});
activityRouter.get("/", async (req, res) => {
  const query = querySchema.parse(req.query);
  if (query.month && !query.year)
    throw new ApiError(
      400,
      "Select a year for the month filter.",
      "INVALID_DATE_FILTER",
    );
  let cursor: z.infer<typeof cursorSchema> | undefined;
  if (query.cursor) {
    try {
      cursor = cursorSchema.parse(
        JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8")),
      );
    } catch {
      throw new ApiError(400, "Invalid activity cursor.", "INVALID_CURSOR");
    }
  }
  const at = cursor?.at ?? null,
    id = cursor?.id ?? null,
    module = query.module ?? null;
  const financial = query.tab === "financial";
  // Activity dates are displayed in India time. Use UTC bounds so the
  // createdAt index remains available for filtering and cursor pagination.
  const year = query.year ? Number(query.year) : null;
  const month = query.month ? Number(query.month) : null;
  const start = year
    ? new Date(Date.UTC(year, (month ?? 1) - 1, 1) - 330 * 60_000).toISOString()
    : null;
  const end = year
    ? new Date(
        Date.UTC(month ? year : year + 1, month ?? 0, 1) - 330 * 60_000,
      ).toISOString()
    : null;
  const rows = await prisma.$queryRaw<ActivityRow[]>`
    SELECT "id", "actorId", "module", "action", "entityId", "reference", "financial", "details", "createdAt"
    FROM "AdminActivity"
    WHERE (${financial}::boolean = false OR "financial" = true)
      AND (${module}::text IS NULL OR "module" = ${module})
      AND (${start}::timestamptz IS NULL OR "createdAt" >= ${start}::timestamptz)
      AND (${end}::timestamptz IS NULL OR "createdAt" < ${end}::timestamptz)
      AND (${at}::timestamptz IS NULL OR ("createdAt", "id") < (${at}::timestamptz, ${id}::uuid))
    ORDER BY "createdAt" DESC, "id" DESC LIMIT ${query.limit + 1}`;
  const items = rows.slice(0, query.limit),
    last = items.at(-1);
  const nextCursor =
    rows.length > query.limit && last
      ? Buffer.from(
          JSON.stringify({ at: last.createdAt.toISOString(), id: last.id }),
        ).toString("base64url")
      : null;
  res.json({ data: items, nextCursor });
});
