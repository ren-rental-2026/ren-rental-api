/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { Prisma } from "../../generated/prisma/client.js";
import { allocateReservationReference } from "../../lib/admin/business-references.js";
import { reservationTotal } from "../../lib/admin/pricing.js";
import {
  reservationCreateSchema,
  reservationIntakeSchema,
  reservationQuoteSchema,
  reservationUpdateSchema,
} from "../../lib/admin/schemas.js";
import { indiaMonthRange } from "../../lib/dates.js";
import { prisma } from "../../lib/prisma.js";
import {
  assertNewIdempotentRequest,
  idempotentTransaction,
} from "../../lib/admin/idempotency.js";
import { ApiError } from "../../middleware/errors.js";
import { recordFinancialActivity } from "./financial-activity.js";

export type ReservationListQuery = {
  page?: number;
  pageSize?: number;
  sort?: "createdAt" | "pickupAt" | "totalAmountRupees";
  order?: "asc" | "desc";
  status?: "CONFIRMED" | "COMPLETED" | "CANCELLED";
  search?: string;
  year?: number;
  month?: number;
  history?: boolean;
  unbilled?: boolean;
};

export function withDisplayReference<T extends { reference: string }>(
  reservation: T,
) {
  return {
    ...reservation,
    displayReference: reservation.reference.replace(
      /^(\d{8}_\d{8})_\d+$/,
      "$1",
    ),
  };
}

export function quoteReservation(input: typeof reservationQuoteSchema._output) {
  return reservationTotal(input);
}

export async function listReservations(query: ReservationListQuery) {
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
    ...(query.unbilled
      ? { invoices: { none: { status: { not: "VOID" as const } } } }
      : {}),
    ...(monthRange ? { pickupAt: monthRange } : {}),
    ...(query.search
      ? {
          OR: [
            { customer: { phoneNumber: { contains: query.search } } },
            ...(query.history
              ? [
                  {
                    vehicleName: {
                      contains: query.search,
                      mode: "insensitive" as const,
                    },
                  },
                  {
                    vehicleRegistrationNumber: {
                      contains: query.search,
                      mode: "insensitive" as const,
                    },
                  },
                  ...(/^\d{1,10}$/.test(query.search) &&
                  Number(query.search) <= 2_147_483_647
                    ? [{ totalAmountRupees: Number(query.search) }]
                    : []),
                  ...(["CONFIRMED", "COMPLETED", "CANCELLED"] as const)
                    .filter((status) =>
                      status
                        .toLowerCase()
                        .includes(query.search!.toLowerCase()),
                    )
                    .map((status) => ({ status })),
                ]
              : []),
            {
              reference: {
                contains: query.search,
                mode: "insensitive" as const,
              },
            },
            {
              customer: {
                fullName: {
                  contains: query.search,
                  mode: "insensitive" as const,
                },
              },
            },
          ],
        }
      : {}),
  };
  const findManyArgs = {
    where: { ...where, ...(query.status ? { status: query.status } : {}) },
    select: {
      id: true,
      reference: true,
      vehicleName: true,
      vehicleRegistrationNumber: true,
      status: true,
      pickupAt: true,
      returnAt: true,
      totalAmountRupees: true,
      currency: true,
      vehicleId: true,
      pickupLocation: true,
      securityDepositRupees: true,
      customer: {
        select: { fullName: true, phoneNumber: true },
      },
      vehicle: {
        select: {
          make: true,
          model: true,
          variant: true,
          modelYear: true,
          registrationNumber: true,
        },
      },
      invoices: {
        where: { status: { not: "VOID" } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, reference: true, status: true },
      },
    },
    orderBy: [
      { [query.sort ?? "createdAt"]: query.order ?? "desc" },
      { id: "asc" },
    ],
    ...(isPaginated ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
  } satisfies Prisma.ReservationFindManyArgs;
  const confirmedWhere =
    query.status === "CONFIRMED"
      ? { ...where, status: "CONFIRMED" as const }
      : query.status
        ? undefined
        : ({
            ...where,
            status: "CONFIRMED",
          } satisfies Prisma.ReservationWhereInput);
  const summaryWhere = query.history
    ? { status: "CONFIRMED" as const }
    : (confirmedWhere ??
      ({
        id: "00000000-0000-0000-0000-000000000000",
      } satisfies Prisma.ReservationWhereInput));
  let items;
  let total;
  let confirmedCount: number;
  let depositsHeldInRupees: number;
  let vehicleCount: number;
  let pickupLocations: string[];
  let deposits: {
    _sum: { securityDepositRupees: number | null };
  };
  let vehicleRows: { vehicleId: string }[];
  let pickupRows: { pickupLocation: string }[];
  let history:
    | {
        months: string[];
        counts: Partial<
          Record<"CONFIRMED" | "COMPLETED" | "CANCELLED", number>
        >;
        totalCount: number;
      }
    | undefined;
  if (isPaginated) {
    [items, total, confirmedCount, deposits, vehicleRows, pickupRows, history] =
      await prisma.$transaction(
        async (tx) => {
          const result = await Promise.all([
            tx.reservation.findMany(findManyArgs),
            tx.reservation.count({ where: findManyArgs.where }),
            tx.reservation.count({ where: summaryWhere }),
            tx.reservation.aggregate({
              where: summaryWhere,
              _sum: { securityDepositRupees: true },
            }),
            tx.reservation.groupBy({
              by: ["vehicleId"],
              where: summaryWhere,
            }),
            tx.reservation.findMany({
              where: summaryWhere,
              distinct: ["pickupLocation"],
              select: { pickupLocation: true },
            }),
          ] as const);
          if (!query.history) return [...result, undefined] as const;
          const [groups, months, totalCount] = await Promise.all([
            tx.reservation.groupBy({
              by: ["status"],
              where,
              _count: { _all: true },
            }),
            tx.$queryRaw<
              { month: string }[]
            >`SELECT DISTINCT to_char("pickupAt" AT TIME ZONE 'UTC', 'YYYY-MM') AS month FROM "Reservation" ORDER BY month DESC`,
            tx.reservation.count(),
          ]);
          return [
            ...result,
            {
              months: months.map((row) => row.month),
              counts: Object.fromEntries(
                groups.map((row) => [row.status, row._count._all]),
              ),
              totalCount,
            },
          ] as const;
        },
        { isolationLevel: "RepeatableRead", timeout: 10_000 },
      );
    depositsHeldInRupees = deposits._sum.securityDepositRupees ?? 0;
    vehicleCount = vehicleRows.length;
    pickupLocations = pickupRows.map((row) => row.pickupLocation);
  } else {
    items = await prisma.reservation.findMany(findManyArgs);
    total = items.length;
    const summaryRows = await prisma.reservation.findMany({
      where: summaryWhere,
      select: {
        vehicleId: true,
        pickupLocation: true,
        securityDepositRupees: true,
      },
    });
    confirmedCount = summaryRows.length;
    depositsHeldInRupees = summaryRows.reduce(
      (sum, item) => sum + item.securityDepositRupees,
      0,
    );
    vehicleCount = new Set(summaryRows.map((item) => item.vehicleId)).size;
    pickupLocations = [
      ...new Set(summaryRows.map((item) => item.pickupLocation)),
    ];
  }
  const summary = {
    totalCount: history?.totalCount ?? total,
    vehicleCount,
    confirmedCount,
    depositsHeldInRupees,
    pickupLocations,
  };
  return {
    data: items.map((item) => {
      const {
        vehicleId: _vehicleId,
        pickupLocation: _pickupLocation,
        securityDepositRupees: _securityDepositRupees,
        ...row
      } = item;
      void _vehicleId;
      void _pickupLocation;
      void _securityDepositRupees;
      return withDisplayReference(row);
    }),
    summary,
    ...(history ? { history } : {}),
    pagination: {
      page,
      pageSize: isPaginated ? pageSize : items.length,
      total,
      totalPages: isPaginated ? Math.ceil(total / pageSize) : 1,
    },
  };
}

async function assertVehicleAvailable(
  tx: Prisma.TransactionClient,
  input: { vehicleId: string; pickupAt: Date; returnAt: Date },
  excludeId?: string,
) {
  const vehicle = await tx.vehicle.findUnique({
    where: { id: input.vehicleId },
  });
  if (!vehicle?.active)
    throw new ApiError(
      409,
      "Vehicle is not available for rental.",
      "VEHICLE_UNAVAILABLE",
    );
  const overlap = await tx.reservation.findFirst({
    where: {
      vehicleId: input.vehicleId,
      id: excludeId ? { not: excludeId } : undefined,
      status: "CONFIRMED",
      pickupAt: { lt: input.returnAt },
      returnAt: { gt: input.pickupAt },
    },
  });
  if (overlap)
    throw new ApiError(
      409,
      "Vehicle is already booked during this period.",
      "RESERVATION_OVERLAP",
    );
}

function reservationAuditView(row: {
  status: string;
  totalAmountRupees: number;
  advancePaidRupees: number;
  securityDepositRupees: number;
  paymentMethod: string | null;
  paymentCollection: string | null;
}) {
  const {
    status,
    totalAmountRupees,
    advancePaidRupees,
    securityDepositRupees,
    paymentMethod,
    paymentCollection,
  } = row;
  return {
    status,
    totalAmountRupees,
    advancePaidRupees,
    securityDepositRupees,
    paymentMethod,
    paymentCollection,
  };
}

async function recordReservationCreated(
  tx: Prisma.TransactionClient,
  actorId: string | undefined,
  reservation: Parameters<typeof reservationAuditView>[0] & {
    id: string;
    reference: string;
  },
) {
  if (!actorId) return;
  await recordFinancialActivity(tx, {
    actorId,
    module: "reservations",
    action: "created",
    entityId: reservation.id,
    reference: reservation.reference,
    financial:
      reservation.advancePaidRupees > 0 ||
      reservation.securityDepositRupees > 0,
    details: { current: reservationAuditView(reservation) },
  });
}

export async function createReservationIntake(
  input: typeof reservationIntakeSchema._output,
  actorId?: string,
) {
  const {
    customer: customerInput,
    vehicleRegistrationNumber,
    requestId,
    ...reservationInput
  } = input;
  const totalAmountRupees = reservationTotal(input);
  return idempotentTransaction(
    "reservation",
    requestId,
    { customer: customerInput, vehicleRegistrationNumber, ...reservationInput },
    async (tx, replay) => {
      const existing = await tx.reservation.findUnique({
        where: { intakeRequestId: requestId },
        include: { customer: true, vehicle: true },
      });
      if (existing) return { result: existing, created: false };
      assertNewIdempotentRequest(replay);

      let vehicle = await tx.vehicle.findUnique({
        where: { registrationNumber: vehicleRegistrationNumber },
      });
      if (!vehicle) {
        const registration = vehicleRegistrationNumber
          .replace(/\s/g, "")
          .toUpperCase();
        const [match, duplicate] = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Vehicle"
          WHERE regexp_replace(upper("registrationNumber"), '[[:space:]]', '', 'g') = ${registration}
          LIMIT 2
        `;
        if (match && !duplicate) {
          vehicle = await tx.vehicle.findUnique({
            where: { id: match.id },
          });
        }
      }
      if (!vehicle?.active)
        throw new ApiError(
          409,
          "The selected vehicle is not active in the fleet.",
          "VEHICLE_UNAVAILABLE",
        );

      const customer = await tx.customer.upsert({
        where: { phoneNumber: customerInput.phoneNumber },
        create: customerInput,
        update: {
          fullName: customerInput.fullName,
          ...(customerInput.email !== undefined
            ? { email: customerInput.email }
            : {}),
          ...(customerInput.governmentId !== undefined
            ? { governmentId: customerInput.governmentId }
            : {}),
          ...(customerInput.emergencyPhone !== undefined
            ? { emergencyPhone: customerInput.emergencyPhone }
            : {}),
        },
      });

      await assertVehicleAvailable(tx, {
        vehicleId: vehicle.id,
        pickupAt: reservationInput.pickupAt,
        returnAt: reservationInput.returnAt,
      });
      const reference = await allocateReservationReference(
        tx,
        reservationInput.pickupAt,
      );
      const result = await tx.reservation.create({
        data: {
          ...reservationInput,
          reference,
          intakeRequestId: requestId,
          status: "CONFIRMED",
          customerId: customer.id,
          customerSnapshot: customerInput,
          vehicleId: vehicle.id,
          vehicleRegistrationNumber: vehicle.registrationNumber,
          vehicleName: [
            vehicle.make,
            vehicle.model,
            vehicle.variant,
            `(${vehicle.modelYear})`,
          ]
            .filter(Boolean)
            .join(" ")
            .slice(0, 160),
          totalAmountRupees,
        },
        include: { customer: true, vehicle: true },
      });
      await recordReservationCreated(tx, actorId, result);
      return { result, created: true, resultId: result.id };
    },
    actorId,
  );
}

export async function createReservation(
  input: typeof reservationCreateSchema._output,
  actorId?: string,
) {
  const totalAmountRupees = reservationTotal(input);
  return prisma.$transaction(
    async (tx) => {
      await assertVehicleAvailable(tx, input);
      const reference = await allocateReservationReference(tx, input.pickupAt);
      const result = await tx.reservation.create({
        data: { ...input, reference, totalAmountRupees, status: "CONFIRMED" },
        include: { customer: true, vehicle: true },
      });
      await recordReservationCreated(tx, actorId, result);
      return result;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}

export async function getReservation(
  id: string,
  { forBilling = false, canCreateInvoice = false } = {},
) {
  const item = await prisma.reservation.findUnique({
    where: {
      ...(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)
        ? { id }
        : { reference: id }),
      ...(forBilling && {
        OR: [
          ...(canCreateInvoice ? [{ status: "COMPLETED" as const }] : []),
          { invoices: { some: {} } },
        ],
      }),
    },
    select: {
      id: true,
      reference: true,
      vehicleName: true,
      vehicleRegistrationNumber: true,
      intakeRequestId: !forBilling,
      selfDrive: true,
      dispatchChecks: true,
      createdBy: true,
      referredBy: true,
      takenBy: true,
      status: true,
      cancellationReason: !forBilling,
      pickupAt: true,
      returnAt: true,
      pickupLocation: true,
      destination: true,
      terrain: true,
      plannedDistanceKm: true,
      billingScheme: true,
      dailyRateRupees: true,
      extraHourRateRupees: true,
      perKmRateRupees: true,
      packageAmountRupees: true,
      totalAmountRupees: true,
      advancePaidRupees: true,
      securityDepositRupees: true,
      paymentMethod: true,
      paymentCollection: true,
      currency: true,
      createdAt: true,
      updatedAt: true,
      customer: {
        select: {
          id: true,
          fullName: true,
          phoneNumber: true,
          email: true,
          governmentId: !forBilling,
          emergencyPhone: !forBilling,
        },
      },
      vehicle: {
        select: {
          id: true,
          make: true,
          model: true,
          variant: true,
          modelYear: true,
          registrationNumber: true,
          seatCount: true,
        },
      },
      invoices: {
        where: { status: { not: "VOID" } },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, reference: true, status: true },
      },
    },
  });
  if (!item)
    throw new ApiError(
      404,
      "Reservation was not found.",
      "RESERVATION_NOT_FOUND",
    );
  return withDisplayReference(item);
}

export async function updateReservation(
  id: string,
  input: typeof reservationUpdateSchema._output,
  actorId?: string,
) {
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.reservation.findUnique({
        where: { id },
        include: { customer: true, vehicle: true },
      });
      if (!existing)
        throw new ApiError(
          404,
          "Reservation was not found.",
          "RESERVATION_NOT_FOUND",
        );
      if (["COMPLETED", "CANCELLED"].includes(existing.status))
        throw new ApiError(
          409,
          "A closed reservation cannot be edited.",
          "RESERVATION_CLOSED",
        );
      const {
        customer: customerInput,
        vehicleRegistrationNumber,
        takenBy,
        selfDrive,
        createdBy,
        referredBy,
        paymentCollection,
        paymentMethod: requestedPaymentMethod,
        ...reservationInput
      } = input;
      const fields = Object.fromEntries(
        Object.keys(reservationCreateSchema.shape).map((key) => [
          key,
          reservationInput[key as keyof typeof reservationInput] !== undefined
            ? reservationInput[key as keyof typeof reservationInput]
            : existing[key as keyof typeof existing],
        ]),
      );
      const merged = reservationCreateSchema.parse({
        ...fields,
        dailyRateRupees: existing.dailyRateRupees ?? undefined,
        extraHourRateRupees: existing.extraHourRateRupees ?? undefined,
        perKmRateRupees: existing.perKmRateRupees ?? undefined,
        packageAmountRupees: existing.packageAmountRupees ?? undefined,
        ...reservationInput,
        paymentMethod:
          requestedPaymentMethod === null
            ? (existing.paymentMethod ?? "CASH")
            : (requestedPaymentMethod ?? existing.paymentMethod ?? "CASH"),
        pickupAt: (input.pickupAt ?? existing.pickupAt).toISOString(),
        returnAt: (input.returnAt ?? existing.returnAt).toISOString(),
      });
      const totalAmountRupees = reservationTotal(merged);
      const advancePaidRupees =
        reservationInput.advancePaidRupees ?? existing.advancePaidRupees;
      const securityDepositRupees =
        reservationInput.securityDepositRupees ??
        existing.securityDepositRupees;
      const resolvedPaymentMethod =
        requestedPaymentMethod !== undefined
          ? requestedPaymentMethod
          : existing.paymentMethod;
      const resolvedPaymentCollection =
        paymentCollection ?? existing.paymentCollection ?? "AT_PICKUP";
      const amountCollected = advancePaidRupees + securityDepositRupees;
      if (
        (resolvedPaymentMethod == null && amountCollected > 0) ||
        (resolvedPaymentCollection === "AT_BOOKING" && amountCollected === 0)
      )
        throw new ApiError(
          400,
          "Payment method and collection details do not match the amount received.",
          "INVALID_PAYMENT_DETAILS",
        );

      let vehicle: typeof existing.vehicle | null = existing.vehicle;
      if (vehicleRegistrationNumber) {
        const normalizedRegistration = vehicleRegistrationNumber
          .replace(/\s/g, "")
          .toUpperCase();
        const matches = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "Vehicle"
          WHERE regexp_replace(upper("registrationNumber"), '[[:space:]]', '', 'g') = ${normalizedRegistration}
          LIMIT 2
        `;
        if (matches.length > 1)
          throw new ApiError(
            409,
            "More than one vehicle matches this registration number.",
            "AMBIGUOUS_VEHICLE",
          );
        vehicle = matches[0]
          ? await tx.vehicle.findUnique({ where: { id: matches[0].id } })
          : null;
      }
      if (!vehicle)
        throw new ApiError(
          409,
          "The selected vehicle is not active in the fleet.",
          "VEHICLE_UNAVAILABLE",
        );
      await assertVehicleAvailable(
        tx,
        { ...merged, vehicleId: vehicle.id },
        id,
      );

      let customerId = existing.customerId;
      if (customerInput) {
        const customer = await tx.customer.upsert({
          where: { phoneNumber: customerInput.phoneNumber },
          create: customerInput,
          update: {
            fullName: customerInput.fullName,
            email: customerInput.email,
            governmentId: customerInput.governmentId,
            emergencyPhone: customerInput.emergencyPhone,
          },
        });
        customerId = customer.id;
      }

      const updateData: Prisma.ReservationUncheckedUpdateInput = {
        ...reservationInput,
        totalAmountRupees,
        ...(customerInput
          ? { customerId, customerSnapshot: customerInput }
          : {}),
        ...(vehicleRegistrationNumber
          ? {
              vehicleId: vehicle.id,
              vehicleName: [
                vehicle.make,
                vehicle.model,
                vehicle.variant,
                `(${vehicle.modelYear})`,
              ]
                .filter(Boolean)
                .join(" ")
                .slice(0, 160),
              vehicleRegistrationNumber: vehicle.registrationNumber,
            }
          : {}),
        ...(takenBy !== undefined ? { takenBy } : {}),
        ...(selfDrive !== undefined ? { selfDrive } : {}),
        ...(createdBy !== undefined ? { createdBy } : {}),
        ...(referredBy !== undefined ? { referredBy } : {}),
        ...(requestedPaymentMethod !== undefined
          ? { paymentMethod: resolvedPaymentMethod }
          : {}),
        ...(paymentCollection !== undefined
          ? { paymentCollection: resolvedPaymentCollection }
          : {}),
      };
      const result = await tx.reservation.update({
        where: { id, status: existing.status, updatedAt: existing.updatedAt },
        data: updateData,
        include: { customer: true, vehicle: true },
      });
      if (actorId) {
        const previous = reservationAuditView(existing);
        const current = reservationAuditView(result);
        const financial = JSON.stringify(previous) !== JSON.stringify(current);
        await recordFinancialActivity(tx, {
          actorId,
          module: "reservations",
          action: "updated",
          entityId: id,
          reference: result.reference,
          financial,
          details: {
            changedFields: Object.keys(input),
            ...(financial && { previous, current }),
          },
        });
      }
      return result;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}

export async function completeReservation(id: string, actorId?: string) {
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.reservation.findUnique({ where: { id } });
      if (!existing)
        throw new ApiError(
          404,
          "Reservation was not found.",
          "RESERVATION_NOT_FOUND",
        );
      if (existing.status !== "CONFIRMED")
        throw new ApiError(
          409,
          "This status change is not allowed.",
          "INVALID_STATUS_TRANSITION",
        );
      const result = await tx.reservation.update({
        where: { id, status: existing.status, updatedAt: existing.updatedAt },
        data: { status: "COMPLETED" },
      });
      if (actorId)
        await recordFinancialActivity(tx, {
          actorId,
          module: "reservations",
          action: "completed",
          entityId: id,
          reference: result.reference,
          financial: false,
          details: {},
        });
      return result;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}

export async function cancelReservation(
  id: string,
  reason: string,
  actorId?: string,
) {
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.reservation.findUnique({ where: { id } });
      if (!existing)
        throw new ApiError(
          404,
          "Reservation was not found.",
          "RESERVATION_NOT_FOUND",
        );
      if (existing.status !== "CONFIRMED")
        throw new ApiError(
          409,
          "This reservation cannot be cancelled in its current status.",
          "INVALID_STATUS_TRANSITION",
        );
      const result = await tx.reservation.update({
        where: { id, status: existing.status, updatedAt: existing.updatedAt },
        data: { status: "CANCELLED", cancellationReason: reason },
      });
      if (actorId)
        await recordFinancialActivity(tx, {
          actorId,
          module: "reservations",
          action: "cancelled",
          entityId: id,
          reference: result.reference,
          financial: false,
          details: { reason },
        });
      return result;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}
