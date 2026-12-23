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
activityRouter.get("/", async (req, res) => {
  const query = querySchema.parse(req.query);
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
  const rows = await prisma.$queryRaw<ActivityRow[]>`
    SELECT "id", "actorId", "module", "action", "entityId", "reference", "financial", "details", "createdAt"
    FROM "AdminActivity"
    WHERE (${financial}::boolean = false OR "financial" = true)
      AND (${module}::text IS NULL OR "module" = ${module})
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
