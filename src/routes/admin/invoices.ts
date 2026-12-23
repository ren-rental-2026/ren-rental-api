/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { plainText, queryInteger } from "../../lib/input-validation.js";
import {
  idSchema,
  moneySchema,
  timestampSchema,
  invoiceCreateSchema,
  optionalPageQuerySchema,
} from "../../lib/admin/schemas.js";
import { ApiError } from "../../middleware/errors.js";

import {
  createInvoice,
  createInvoiceIntake,
  getInvoice,
  listInvoices,
  quoteInvoice,
  recordInvoicePayment,
  voidInvoice,
} from "../../services/admin/invoice-service.js";

export const invoicesRouter = Router();

invoicesRouter.get("/", async (req, res) => {
  const query = optionalPageQuerySchema
    .extend({
      sort: z.enum(["createdAt", "issuedAt"]).optional(),
      order: z.enum(["asc", "desc"]).optional(),
      status: z.enum(["PENDING", "PAID", "VOID"]).optional(),
      reservationId: idSchema.optional(),
      search: plainText().trim().max(100).optional(),
      year: queryInteger(2000, 2200).optional(),
      month: queryInteger(1, 12).optional(),
    })
    .refine((value) => (value.year == null) === (value.month == null), {
      message: "Provide both year and month, or neither.",
    })
    .parse(req.query);
  res.json(await listInvoices(query));
});

invoicesRouter.post("/quote", (req, res) =>
  res.json({ data: quoteInvoice(req.body) }),
);

invoicesRouter.post("/intake", async (req, res) => {
  const envelope = z
    .strictObject({
      requestId: z.uuid(),
      reservationId: idSchema,
      dueAt: timestampSchema.optional(),
      intake: z.unknown(),
    })
    .parse(req.body);
  const item = await createInvoiceIntake({
    ...envelope,
    recordedById: res.locals.actorId ?? null,
  });
  res.status(201).json({ data: item });
});

invoicesRouter.post("/", async (req, res) => {
  const input = invoiceCreateSchema.parse(req.body);
  const item = await createInvoice(input);
  res.status(201).json({ data: item });
});

invoicesRouter.get("/:id", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  res.json({ data: await getInvoice(id) });
});

invoicesRouter.post("/:id/payments", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const input = z
    .strictObject({
      method: z.enum(["CASH", "UPI"]),
      collection: z.enum(["AT_RETURN", "AFTER_RETURN"]).default("AFTER_RETURN"),
      amountRupees: moneySchema.refine((value) => value > 0),
      paidAt: timestampSchema
        .refine(
          (value) => value <= new Date(),
          "Payment date cannot be in the future.",
        )
        .optional(),
      externalReference: plainText().trim().max(100).optional(),
    })
    .parse(req.body);
  const idempotencyKey = z.string().uuid().parse(req.get("Idempotency-Key"));
  const result = await recordInvoicePayment(
    id,
    { ...input, recordedById: res.locals.actorId ?? null },
    idempotencyKey,
  );
  res.status(201).json({ data: result });
});

invoicesRouter.delete("/:id", async () => {
  throw new ApiError(
    405,
    "Invoices are retained for audit. Use an audited void workflow.",
    "METHOD_NOT_ALLOWED",
  );
});

invoicesRouter.post("/:id/void", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const { reason } = z
    .strictObject({ reason: plainText().trim().min(1).max(300) })
    .parse(req.body);
  res.json({ data: await voidInvoice(id, reason) });
});
