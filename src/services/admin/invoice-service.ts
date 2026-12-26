/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { Prisma } from "../../generated/prisma/client.js";
import {
  allocatePaymentReference,
  indiaDateKey,
} from "../../lib/admin/business-references.js";
import {
  invoiceStatusWhere,
  withCurrentInvoiceStatus,
} from "../../lib/admin/invoice-status.js";
import { calculateBilling } from "../../lib/admin/pricing.js";
import { invoiceCreateSchema } from "../../lib/admin/schemas.js";
import { indiaMonthRange } from "../../lib/dates.js";
import { prisma } from "../../lib/prisma.js";
import {
  assertNewIdempotentRequest,
  idempotentTransaction,
} from "../../lib/admin/idempotency.js";
import { ApiError } from "../../middleware/errors.js";

export type InvoiceListQuery = {
  page?: number;
  pageSize?: number;
  sort?: "createdAt" | "issuedAt";
  order?: "asc" | "desc";
  status?: "PENDING" | "PAID" | "VOID";
  reservationId?: string;
  search?: string;
  year?: number;
  month?: number;
};

type InvoiceIntake = {
  requestId: string;
  reservationId: string;
  dueAt?: Date;
  intake: unknown;
  recordedById?: string | null;
};

type InvoicePaymentInput = {
  method: "CASH" | "UPI";
  collection: "AT_RETURN" | "AFTER_RETURN";
  amountRupees: number;
  paidAt?: Date;
  externalReference?: string;
  recordedById?: string | null;
};

type InvoiceReservationSnapshotSource = {
  id: string;
  reference: string;
  customerId: string;
  vehicleId: string;
  vehicleName: string | null;
  vehicleRegistrationNumber: string | null;
  createdBy: string | null;
  referredBy: string | null;
  takenBy: string;
  selfDrive: boolean;
  status: string;
  pickupAt: Date;
  returnAt: Date;
  pickupLocation: string;
  destination: string;
  terrain: string;
  plannedDistanceKm: number;
  billingScheme: string;
  dailyRateRupees: number | null;
  extraHourRateRupees: number | null;
  perKmRateRupees: number | null;
  packageAmountRupees: number | null;
  totalAmountRupees: number;
  advancePaidRupees: number;
  securityDepositRupees: number;
  paymentMethod: string | null;
  paymentCollection: string | null;
  currency: string;
  dispatchChecks: string[];
  createdAt: Date;
  updatedAt: Date;
};

function createInvoiceReservationSnapshot(
  reservation: InvoiceReservationSnapshotSource,
) {
  return {
    id: reservation.id,
    reference: reservation.reference,
    customerId: reservation.customerId,
    vehicleId: reservation.vehicleId,
    vehicleName: reservation.vehicleName,
    vehicleRegistrationNumber: reservation.vehicleRegistrationNumber,
    createdBy: reservation.createdBy,
    referredBy: reservation.referredBy,
    takenBy: reservation.takenBy,
    selfDrive: reservation.selfDrive,
    status: reservation.status,
    pickupAt: reservation.pickupAt,
    returnAt: reservation.returnAt,
    pickupLocation: reservation.pickupLocation,
    destination: reservation.destination,
    terrain: reservation.terrain,
    plannedDistanceKm: reservation.plannedDistanceKm,
    billingScheme: reservation.billingScheme,
    dailyRateRupees: reservation.dailyRateRupees,
    extraHourRateRupees: reservation.extraHourRateRupees,
    perKmRateRupees: reservation.perKmRateRupees,
    packageAmountRupees: reservation.packageAmountRupees,
    totalAmountRupees: reservation.totalAmountRupees,
    advancePaidRupees: reservation.advancePaidRupees,
    securityDepositRupees: reservation.securityDepositRupees,
    paymentMethod: reservation.paymentMethod,
    paymentCollection: reservation.paymentCollection,
    currency: reservation.currency,
    dispatchChecks: reservation.dispatchChecks,
    createdAt: reservation.createdAt,
    updatedAt: reservation.updatedAt,
  };
}

export function quoteInvoice(raw: unknown) {
  return calculateBilling(raw);
}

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

export async function listInvoices(query: InvoiceListQuery) {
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
  return {
    data: items.map(withCurrentInvoiceStatus),
    pagination: {
      page,
      pageSize: isPaginated ? pageSize : items.length,
      total,
      totalPages: isPaginated ? Math.ceil(total / pageSize) : 1,
    },
  };
}

async function getCompletedReservationForInvoice(
  tx: Prisma.TransactionClient,
  reservationId: string,
) {
  const reservation = await tx.reservation.findUnique({
    where: { id: reservationId },
    include: { customer: true, vehicle: true },
  });
  if (!reservation)
    throw new ApiError(
      409,
      "A valid reservation is required for billing.",
      "INVALID_RESERVATION",
    );
  if (reservation.status !== "COMPLETED")
    throw new ApiError(
      409,
      "The reservation must be marked completed before a final bill can be created.",
      "RESERVATION_NOT_COMPLETED",
    );

  const existingInvoice = await tx.invoice.findFirst({
    where: { reservationId, status: { not: "VOID" } },
    select: { id: true, reference: true },
  });
  if (existingInvoice)
    throw new ApiError(
      409,
      `An active bill (${existingInvoice.reference}) already exists for this reservation.`,
      "INVOICE_ALREADY_EXISTS",
    );

  return reservation;
}

export async function createInvoiceIntake(envelope: InvoiceIntake) {
  const totals = calculateBilling(envelope.intake);
  return idempotentTransaction(
    "invoice",
    envelope.requestId,
    {
      reservationId: envelope.reservationId,
      dueAt: envelope.dueAt,
      intake: totals.input,
    },
    async (tx, replay) => {
      const existing = await tx.invoice.findUnique({
        where: { intakeRequestId: envelope.requestId },
        include: { lineItems: true, payments: true },
      });
      if (existing) return { result: existing, created: false };
      assertNewIdempotentRequest(replay);
      const reservation = await getCompletedReservationForInvoice(
        tx,
        envelope.reservationId,
      );
      const reference = await allocateInvoiceReference(
        tx,
        reservation.pickupAt,
      );
      const paymentAmounts = [
        {
          amountRupees: totals.input.advancePaidRupees,
          collection: "AT_BOOKING" as const,
        },
        {
          amountRupees: totals.input.returnPaidRupees,
          collection: "AT_RETURN" as const,
        },
      ].filter(({ amountRupees }) => amountRupees > 0);
      const payments = [];
      for (const { amountRupees, collection } of paymentAmounts) {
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
          collection,
          recordedById: envelope.recordedById,
        });
      }
      const result = await tx.invoice.create({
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
          status: totals.balanceRupees === 0 ? "PAID" : "PENDING",
          intakeSnapshot: JSON.parse(
            JSON.stringify({
              ...totals.input,
              reservationSnapshot:
                createInvoiceReservationSnapshot(reservation),
            }),
          ),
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
      return { result, created: true };
    },
  );
}

export async function createInvoice(input: typeof invoiceCreateSchema._output) {
  const totalRupees =
    input.subtotalRupees + input.taxRupees - input.discountRupees;
  return prisma.$transaction(
    async (tx) => {
      const reservation = await getCompletedReservationForInvoice(
        tx,
        input.reservationId,
      );
      const reference = await allocateInvoiceReference(
        tx,
        reservation.pickupAt,
      );
      return tx.invoice.create({
        data: {
          customerSnapshot: {
            fullName: reservation.customer.fullName,
            phoneNumber: reservation.customer.phoneNumber,
            email: reservation.customer.email,
          },
          vehicleSnapshot: JSON.parse(JSON.stringify(reservation.vehicle)),
          intakeSnapshot: JSON.parse(
            JSON.stringify({
              reservationSnapshot:
                createInvoiceReservationSnapshot(reservation),
            }),
          ),
          status: totalRupees === 0 ? "PAID" : "PENDING",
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
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}

export async function getInvoice(id: string) {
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
  return withCurrentInvoiceStatus(item);
}

export async function recordInvoicePayment(
  id: string,
  input: InvoicePaymentInput,
  idempotencyKey: string,
) {
  return idempotentTransaction(
    `invoice-payment:${id.toLowerCase()}`,
    idempotencyKey,
    {
      method: input.method,
      collection: input.collection,
      amountRupees: input.amountRupees,
      paidAt: input.paidAt,
      externalReference: input.externalReference,
    },
    async (tx, replay) => {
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
          duplicate.collection !== input.collection ||
          duplicate.externalReference !== (input.externalReference ?? null) ||
          (input.paidAt &&
            duplicate.paidAt.getTime() !== input.paidAt.getTime())
        )
          throw new ApiError(
            409,
            "Idempotency key was already used with different payment data.",
            "IDEMPOTENCY_CONFLICT",
          );
        return { result: { payment: duplicate, invoice }, created: false };
      }
      assertNewIdempotentRequest(replay);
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
          collection: input.collection,
          amountRupees: input.amountRupees,
          paidAt,
          externalReference: input.externalReference,
          recordedById: input.recordedById,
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
              : "PENDING",
        },
      });
      return { result: { payment, invoice: updatedInvoice }, created: true };
    },
  );
}

export async function voidInvoice(id: string, reason: string) {
  return prisma.$transaction(
    async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id },
        include: { payments: true },
      });
      if (!invoice)
        throw new ApiError(404, "Invoice was not found.", "INVOICE_NOT_FOUND");
      if (invoice.status !== "PENDING" || invoice.payments.length)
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
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}
