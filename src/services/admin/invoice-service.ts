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
import { recordFinancialActivity } from "./financial-activity.js";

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
  history?: boolean;
  excludeVoid?: boolean;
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
  const monthRange =
    query.history && query.year !== undefined && query.month !== undefined
      ? {
          gte: new Date(Date.UTC(query.year, query.month - 1, 1)),
          lt: new Date(Date.UTC(query.year, query.month, 1)),
        }
      : indiaMonthRange(query.year, query.month);
  const where = {
    ...(query.reservationId ? { reservationId: query.reservationId } : {}),
    ...(monthRange
      ? query.history
        ? { createdAt: monthRange }
        : { issuedAt: monthRange }
      : {}),
    ...(query.search
      ? {
          OR: [
            ...(query.history
              ? [
                  ...(["PENDING", "PAID", "VOID"] as const)
                    .filter((status) =>
                      status
                        .toLowerCase()
                        .includes(query.search!.toLowerCase()),
                    )
                    .map((status) => ({ status })),
                  ...(/^\d{1,10}$/.test(query.search) &&
                  Number(query.search) <= 2_147_483_647
                    ? [{ totalRupees: Number(query.search) }]
                    : []),
                  {
                    customerSnapshot: {
                      path: ["fullName"],
                      string_contains: query.search,
                      mode: "insensitive" as const,
                    },
                  },
                  {
                    customerSnapshot: {
                      path: ["phoneNumber"],
                      string_contains: query.search,
                    },
                  },
                ]
              : []),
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
  const statusWhere = query.excludeVoid
    ? { status: { not: "VOID" as const } }
    : invoiceStatusWhere(query.status);
  const findManyArgs = {
    where: { ...where, AND: [statusWhere] },
    include: {
      reservation: {
        include: { customer: { select: billingCustomerFields }, vehicle: true },
      },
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
  let history;
  if (isPaginated) {
    [items, total, history] = await prisma.$transaction(
      async (tx) => {
        const [items, total] = await Promise.all([
          tx.invoice.findMany(findManyArgs),
          tx.invoice.count({ where: findManyArgs.where }),
        ]);
        if (!query.history) return [items, total, undefined] as const;
        const [counts, months, stats] = await Promise.all([
          tx.invoice.groupBy({ by: ["status"], where, _count: { _all: true } }),
          tx.$queryRaw<
            { month: string }[]
          >`SELECT DISTINCT to_char("createdAt" AT TIME ZONE 'UTC', 'YYYY-MM') AS month FROM "Invoice" ORDER BY month DESC`,
          tx.$queryRaw<
            {
              invoiceCount: bigint;
              customerCount: bigint;
              totalInvoiced: bigint;
              paidTotal: bigint;
              pendingCount: bigint;
              balance: bigint;
            }[]
          >`
          SELECT count(*) AS "invoiceCount", count(DISTINCT r."customerId") AS "customerCount",
              coalesce(sum(i."totalRupees"), 0) AS "totalInvoiced", coalesce(sum(p.paid), 0) AS "paidTotal",
              count(*) FILTER (WHERE i.status = 'PENDING') AS "pendingCount",
              coalesce(sum(greatest(i."totalRupees" - p.paid, 0)) FILTER (WHERE i.status = 'PENDING'), 0) AS balance
          FROM "Invoice" i JOIN "Reservation" r ON i."reservationId" = r.id
          LEFT JOIN LATERAL (SELECT coalesce(sum("amountRupees"), 0) AS paid FROM "InvoicePayment" WHERE "invoiceId" = i.id) p ON true
          WHERE i.status <> 'VOID'`,
        ]);
        return [
          items,
          total,
          {
            counts: Object.fromEntries(
              counts.map((row) => [row.status, row._count._all]),
            ),
            months: months.map((row) => row.month),
            stats: Object.fromEntries(
              Object.entries(stats[0] ?? {}).map(([key, value]) => [
                key,
                Number(value),
              ]),
            ),
          },
        ] as const;
      },
      { isolationLevel: "RepeatableRead", timeout: 10_000 },
    );
  } else {
    items = await prisma.invoice.findMany(findManyArgs);
    total = items.length;
  }
  return {
    data: items.map(billingInvoiceView),
    ...(history ? { history } : {}),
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

const billingCustomerFields = {
  id: true,
  fullName: true,
  phoneNumber: true,
  email: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CustomerSelect;

export function redactBillingData<T>(value: T): T {
  if (Array.isArray(value)) return value.map(redactBillingData) as T;
  if (!value || typeof value !== "object" || value instanceof Date)
    return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) =>
          ![
            "governmentid",
            "governmentidnumber",
            "emergencyphone",
            "emergencycontact",
            "emergencycontactnumber",
          ].includes(key.replace(/[^a-z]/gi, "").toLowerCase()),
      )
      .map(([key, item]) => [key, redactBillingData(item)]),
  ) as T;
}

function billingInvoiceView<
  T extends Parameters<typeof withCurrentInvoiceStatus>[0],
>(invoice: T): T {
  return redactBillingData(withCurrentInvoiceStatus(invoice));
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
      await recordFinancialActivity(tx, {
        actorId: envelope.recordedById ?? "",
        module: "billing",
        action: "issued",
        entityId: result.id,
        reference: result.reference,
        details: {
          current: {
            status: result.status,
            totalRupees: result.totalRupees,
            paidAmountRupees: payments.reduce(
              (sum, payment) => sum + payment.amountRupees,
              0,
            ),
          },
        },
      });
      return { result, created: true, resultId: result.id };
    },
    envelope.recordedById ?? undefined,
  );
}

export async function createInvoice(
  input: typeof invoiceCreateSchema._output,
  actorId?: string,
) {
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
      const result = await tx.invoice.create({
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
      if (actorId)
        await recordFinancialActivity(tx, {
          actorId,
          module: "billing",
          action: "issued",
          entityId: result.id,
          reference: result.reference,
          details: { current: { status: result.status, totalRupees } },
        });
      return result;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}

export async function getInvoice(identifier: string) {
  const where = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(identifier)
    ? { id: identifier }
    : { reference: identifier };
  const item = await prisma.invoice.findUnique({
    where,
    include: {
      reservation: {
        include: { customer: { select: billingCustomerFields }, vehicle: true },
      },
      lineItems: true,
      payments: true,
    },
  });
  if (!item)
    throw new ApiError(404, "Invoice was not found.", "INVOICE_NOT_FOUND");
  return billingInvoiceView(item);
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
      await recordFinancialActivity(tx, {
        actorId: input.recordedById ?? "",
        module: "billing",
        action: "payment recorded",
        entityId: payment.id,
        reference: payment.reference,
        details: {
          invoiceId: id,
          previous: { paidAmountRupees: alreadyPaid, status: invoice.status },
          current: {
            paidAmountRupees: alreadyPaid + input.amountRupees,
            status: updatedInvoice.status,
          },
          amountRupees: payment.amountRupees,
        },
      });
      return {
        result: { payment, invoice: updatedInvoice },
        created: true,
        resultId: payment.id,
      };
    },
    input.recordedById ?? undefined,
  );
}

export async function voidInvoice(
  id: string,
  reason: string,
  actorId?: string,
) {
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
      const updated = await tx.invoice.update({
        where: { id },
        data: { status: "VOID", voidReason: reason, voidedAt: new Date() },
      });
      if (actorId)
        await recordFinancialActivity(tx, {
          actorId,
          module: "billing",
          action: "voided",
          entityId: id,
          reference: updated.reference,
          details: {
            reason,
            previous: { status: invoice.status },
            current: { status: updated.status },
          },
        });
      return updated;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}
