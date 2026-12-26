import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import type { StaffPermission } from "../../middleware/access.js";
import { ApiError } from "../../middleware/errors.js";

const scopes = {
  reservation: "reservations:write",
  invoice: "billing:write",
  "invoice-payment": "billing:write",
  "finance-transaction": "finance:write",
  "pending-money-create": "finance:write",
  "vehicle-create": "fleet:write",
} satisfies Record<string, StaffPermission>;
const scopeSchema = z.enum(
  Object.keys(scopes) as [keyof typeof scopes, ...(keyof typeof scopes)[]],
);

export const adminRecoveryRouter = Router();
adminRecoveryRouter.get("/:scope/:key", async (req, res) => {
  const scope = scopeSchema.parse(req.params.scope);
  const key = z.uuid().parse(req.params.key);
  const query = z
    .strictObject({ invoiceId: z.uuid().optional() })
    .parse(req.query);
  if (!res.locals.permissions.includes(scopes[scope]))
    throw new ApiError(403, "Access denied.", "ACCESS_DENIED");
  const { invoiceId } = query;
  if (scope === "invoice-payment" && !invoiceId)
    throw new ApiError(400, "An invoice ID is required.", "VALIDATION_ERROR");
  const operation =
    scope === "invoice-payment"
      ? `invoice-payment:${invoiceId?.toLowerCase()}`
      : scope;
  const record = await prisma.idempotencyRecord.findUnique({
    where: { scope_key: { scope: operation, key } },
    select: { actorId: true },
  });
  res.json({
    data: {
      status:
        record?.actorId && record.actorId === res.locals.actorId
          ? "COMPLETED"
          : "UNCONFIRMED",
    },
  });
});
