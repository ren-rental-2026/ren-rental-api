/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import {
  invoiceStatusWhere,
  withCurrentInvoiceStatus,
} from "../lib/invoice-status.js";
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import {
  idSchema,
  moneySchema,
  timestampSchema,
  invoiceCreateSchema,
  optionalPageQuerySchema,
} from "../lib/schemas.js";
import { ApiError } from "../middleware/errors.js";
import { indiaMonthRange } from "../lib/dates.js";
import { calculateBilling } from "../lib/pricing.js";
import {
  allocatePaymentReference,
  indiaDateKey,
} from "../lib/business-references.js";
import type { Prisma } from "../generated/prisma/client.js";
export const invoicesRouter = Router();

async function allocateInvoiceReference(
  tx: Prisma.TransactionClient,
  pickupAt: Date,
) {
  const issueDate = indiaDateKey(new Date());
  const tripDate = indiaDateKey(pickupAt);
  const [sequence] = await tx.$queryRaw<{ lastNumber: number }[]>`
    INSERT INTO "InvoiceSequence" ("issueDate", "tripDate", "lastNumber")
    VALUES (${issueDate}, ${tripDate}, 1)
    ON CONFLICT ("issueDate", "tripDate")
    DO UPDATE SET "lastNumber" = "InvoiceSequence"."lastNumber" + 1
    RETURNING "lastNumber"
  `;
  if (!sequence) throw new Error("Bill number allocation failed.");
  return `BILL-${issueDate}-${tripDate}-${String(sequence.lastNumber).padStart(2, "0")}`;
}

invoicesRouter.get("/", async (req, res) => {
  const query = optionalPageQuerySchema
    .extend({
      sort: z.enum(["createdAt", "issuedAt"]).optional(),
      order: z.enum(["asc", "desc"]).optional(),
      status: z.enum(["PENDING", "PAID", "OVERDUE", "VOID"]).optional(),
      reservationId: idSchema.optional(),
      search: z.string().trim().max(100).optional(),
      year: z.coerce.number().int().min(2000).max(2200).optional(),
      month: z.coerce.number().int().min(1).max(12).optional(),
    })
    .refine((value) => (value.year == null) === (value.month == null), {
      message: "Provide both year and month, or neither.",
    })
    .parse(req.query);
  const isPaginated = query.page !== undefined || query.pageSize !== undefined;
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;
  const monthRange = indiaMonthRange(query.year, query.month);
  const where = {
    AND: [invoiceStatusWhere(query.status)],
    ...(query.reservationId ? { reservationId: query.reservationId } : {}),
    ...(monthRange ? { issuedAt: monthRange } : {}),
    ...(query.search
      ? {
          OR: [
            {
              reservation: {
                customer: { phoneNumber: { contains: query.search } },
              },
            },
            {
              reference: {
                contains: query.search,
                mode: "insensitive" as const,
              },
            },
            {
              reservation: {
                reference: {
                  contains: query.search,
                  mode: "insensitive" as const,
                },
              },
            },
            {
              reservation: {
                customer: {
                  fullName: {
                    contains: query.search,
                    mode: "insensitive" as const,
                  },
                },
              },
            },
          ],
        }
      : {}),
  };
  const findManyArgs = {
    where,
    include: {
      reservation: { include: { customer: true, vehicle: true } },
      lineItems: true,
      payments: true,
    },
    orderBy: [
      {
        [query.sort === "issuedAt" ? "issuedAt" : "createdAt"]:
          query.order ?? "desc",
      },
      { id: "asc" },
    ],
    ...(isPaginated ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
  } satisfies Prisma.InvoiceFindManyArgs;
  let items;
  let total;
  if (isPaginated) {
    [items, total] = await prisma.$transaction([
      prisma.invoice.findMany(findManyArgs),
      prisma.invoice.count({ where }),
    ]);
  } else {
    items = await prisma.invoice.findMany(findManyArgs);
    total = items.length;
  }
  res.json({
    data: items.map(withCurrentInvoiceStatus),
    pagination: {
      page,
      pageSize: isPaginated ? pageSize : items.length,
      total,
      totalPages: isPaginated ? Math.ceil(total / pageSize) : 1,
    },
  });
});
invoicesRouter.post("/quote", (req, res) =>
  res.json({ data: calculateBilling(req.body) }),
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
  const totals = calculateBilling(envelope.intake);
  const item = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.invoice.findUnique({
        where: { intakeRequestId: envelope.requestId },
        include: { lineItems: true, payments: true },
      });
      if (existing) return existing;
      const reservation = await tx.reservation.findUnique({
        where: { id: envelope.reservationId },
        include: { customer: true, vehicle: true },
      });
      if (!reservation || reservation.status === "CANCELLED")
        throw new ApiError(
          409,
          "A valid reservation is required for billing.",
          "INVALID_RESERVATION",
        );
      const reference = await allocateInvoiceReference(
        tx,
        reservation.pickupAt,
      );
      const paymentAmounts = [
        totals.input.advancePaidRupees,
        totals.input.returnPaidRupees,
      ].filter((amount) => amount > 0);
      const payments = [];
      for (const amountRupees of paymentAmounts) {
        const paidAt = new Date();
        payments.push({
          reference: await allocatePaymentReference(
            tx,
            paidAt,
            reservation.pickupAt,
          ),
          amountRupees,
          paidAt,
          method: totals.input.paymentMethod!,
        });
      }
      return tx.invoice.create({
        data: {
          reference,
          intakeRequestId: envelope.requestId,
          reservationId: envelope.reservationId,
          billTo: totals.input.billTo,
          dueAt: envelope.dueAt,
          subtotalRupees: totals.subtotalRupees,
          taxRupees: totals.taxRupees,
          discountRupees: totals.input.discountRupees,
          totalRupees: totals.totalRupees,
          status:
            totals.balanceRupees === 0
              ? "PAID"
              : envelope.dueAt && envelope.dueAt < new Date()
                ? "OVERDUE"
                : "PENDING",
          intakeSnapshot: JSON.parse(JSON.stringify(totals.input)),
          customerSnapshot: {
            fullName: reservation.customer.fullName,
            phoneNumber: reservation.customer.phoneNumber,
            email: reservation.customer.email,
          },
          vehicleSnapshot: JSON.parse(JSON.stringify(reservation.vehicle)),
          lineItems: { create: totals.lineItems },
          payments: { create: payments },
        },
        include: { lineItems: true, payments: true },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.status(201).json({ data: item });
});
invoicesRouter.post("/", async (req, res) => {
  const input = invoiceCreateSchema.parse(req.body);
  const totalRupees =
    input.subtotalRupees + input.taxRupees - input.discountRupees;
  const reservation = await prisma.reservation.findUnique({
    where: { id: input.reservationId },
    include: { customer: true, vehicle: true },
  });
  if (!reservation || reservation.status === "CANCELLED")
    throw new ApiError(
      409,
      "A valid reservation is required.",
      "INVALID_RESERVATION",
    );
  const reference = await prisma.$transaction((tx) =>
    allocateInvoiceReference(tx, reservation.pickupAt),
  );
  const item = await prisma.invoice.create({
    data: {
      customerSnapshot: {
        fullName: reservation.customer.fullName,
        phoneNumber: reservation.customer.phoneNumber,
        email: reservation.customer.email,
      },
      vehicleSnapshot: JSON.parse(JSON.stringify(reservation.vehicle)),
      status:
        totalRupees === 0
          ? "PAID"
          : input.dueAt && input.dueAt < new Date()
            ? "OVERDUE"
            : "PENDING",
      reference,
      reservationId: input.reservationId,
      dueAt: input.dueAt,
      subtotalRupees: input.subtotalRupees,
      taxRupees: input.taxRupees,
      discountRupees: input.discountRupees,
      totalRupees,
      currency: input.currency,
      lineItems: {
        create: input.lineItems.map((line) => ({
          ...line,
          amountRupees: line.quantity * line.unitAmountRupees,
        })),
      },
    },
    include: { lineItems: true },
  });
  res.status(201).json({ data: item });
});
invoicesRouter.get("/:id", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const item = await prisma.invoice.findUnique({
    where: { id },
    include: {
      reservation: { include: { customer: true, vehicle: true } },
      lineItems: true,
      payments: true,
    },
  });
  if (!item)
    throw new ApiError(404, "Invoice was not found.", "INVOICE_NOT_FOUND");
  res.json({ data: withCurrentInvoiceStatus(item) });
});
invoicesRouter.post("/:id/payments", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const input = z
    .strictObject({
      method: z.enum(["CASH", "UPI"]),
      amountRupees: moneySchema.refine((value) => value > 0),
      paidAt: timestampSchema
        .refine(
          (value) => value <= new Date(),
          "Payment date cannot be in the future.",
        )
        .optional(),
      externalReference: z.string().trim().max(100).optional(),
    })
    .parse(req.body);
  const idempotencyKey = z.string().uuid().parse(req.get("Idempotency-Key"));
  const result = await prisma.$transaction(
    async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id },
        include: {
          payments: true,
          reservation: { select: { pickupAt: true } },
        },
      });
      if (!invoice)
        throw new ApiError(404, "Invoice was not found.", "INVOICE_NOT_FOUND");
      const duplicate = invoice.payments.find(
        (payment) => payment.idempotencyKey === idempotencyKey,
      );
      if (duplicate) {
        if (
          duplicate.amountRupees !== input.amountRupees ||
          duplicate.method !== input.method ||
          duplicate.externalReference !== (input.externalReference ?? null) ||
          (input.paidAt &&
            duplicate.paidAt.getTime() !== input.paidAt.getTime())
        )
          throw new ApiError(
            409,
            "Idempotency key was already used with different payment data.",
            "IDEMPOTENCY_CONFLICT",
          );
        return { payment: duplicate, invoice };
      }
      if (invoice.status === "VOID")
        throw new ApiError(
          409,
          "A void invoice cannot accept payments.",
          "INVOICE_VOID",
        );
      const alreadyPaid = invoice.payments.reduce(
        (sum, payment) => sum + payment.amountRupees,
        0,
      );
      if (alreadyPaid + input.amountRupees > invoice.totalRupees)
        throw new ApiError(
          400,
          "Payment exceeds the remaining invoice balance.",
          "PAYMENT_EXCEEDS_BALANCE",
        );
      const paidAt = input.paidAt ?? new Date();
      const payment = await tx.invoicePayment.create({
        data: {
          invoiceId: id,
          idempotencyKey,
          method: input.method,
          amountRupees: input.amountRupees,
          paidAt,
          externalReference: input.externalReference,
          reference: await allocatePaymentReference(
            tx,
            paidAt,
            invoice.reservation.pickupAt,
          ),
        },
      });
      const updatedInvoice = await tx.invoice.update({
        where: { id },
        data: {
          status:
            alreadyPaid + input.amountRupees === invoice.totalRupees
              ? "PAID"
              : invoice.dueAt && invoice.dueAt < new Date()
                ? "OVERDUE"
                : "PENDING",
        },
      });
      return { payment, invoice: updatedInvoice };
    },
    { isolationLevel: "Serializable" },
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
    .strictObject({ reason: z.string().trim().min(1).max(300) })
    .parse(req.body);
  const item = await prisma.$transaction(
    async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id },
        include: { payments: true },
      });
      if (!invoice)
        throw new ApiError(404, "Invoice was not found.", "INVOICE_NOT_FOUND");
      if (invoice.status === "VOID" || invoice.payments.length)
        throw new ApiError(
          409,
          "Only unpaid, non-void invoices can be voided.",
          "INVOICE_CANNOT_BE_VOIDED",
        );
      return tx.invoice.update({
        where: { id },
        data: { status: "VOID", voidReason: reason, voidedAt: new Date() },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.json({ data: item });
});
