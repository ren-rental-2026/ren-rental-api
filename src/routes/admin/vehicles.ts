import {
  idempotentTransaction,
  assertNewIdempotentRequest,
} from "../../lib/admin/idempotency.js";
/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { plainText } from "../../lib/input-validation.js";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { pageQuerySchema } from "../../lib/admin/schemas.js";

const fleetVehicleInclude = (now: Date) =>
  ({
    _count: {
      select: {
        reservations: {
          where: {
            status: "CONFIRMED",
            pickupAt: { lte: now },
            returnAt: { gt: now },
          },
        },
      },
    },
    reservations: {
      where: {
        billingScheme: "DAY",
        status: { in: ["CONFIRMED", "COMPLETED"] },
        dailyRateRupees: { not: null },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 1,
      select: { dailyRateRupees: true },
    },
  }) satisfies Prisma.VehicleInclude;

function fleetVehicleView({
  _count,
  reservations,
  ...vehicle
}: Prisma.VehicleGetPayload<{
  include: ReturnType<typeof fleetVehicleInclude>;
}>) {
  return {
    ...vehicle,
    availability: _count.reservations > 0 ? "ON_RENT" : "AVAILABLE",
    dailyRateRupees:
      vehicle.dailyRateRupees ?? reservations[0]?.dailyRateRupees ?? null,
  };
}

export const vehiclesRouter = Router();
vehiclesRouter.get("/", async (req, res) => {
  const query = pageQuerySchema
    .extend({
      history: z.literal("1").optional(),
      status: z.enum(["AVAILABLE", "ON_RENT"]).optional(),
      search: plainText().trim().max(100).optional(),
    })
    .parse(req.query);
  const { page, pageSize } = query;
  const where = { active: true };
  if (query.history) return res.json(await fleetPage(query));
  const findManyArgs = {
    where,
    orderBy: [{ make: "asc" }, { model: "asc" }, { id: "asc" }],
    include: fleetVehicleInclude(new Date()),
    skip: (page - 1) * pageSize,
    take: pageSize,
  } satisfies Prisma.VehicleFindManyArgs;
  const items = await prisma.vehicle.findMany(findManyArgs);
  const total = await prisma.vehicle.count({ where });
  res.json({
    data: items.map(fleetVehicleView),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize),
    },
  });
});

async function fleetPage({
  page,
  pageSize,
  search,
  status,
}: {
  page: number;
  pageSize: number;
  search?: string;
  status?: "AVAILABLE" | "ON_RENT";
}) {
  const now = new Date();
  const term =
    "%" + (search ?? "").replace(/\s/g, "").replace(/[\\%_]/g, "\\$&") + "%";
  return prisma.$transaction(
    async (tx) => {
      const matching = Prisma.sql`
      SELECT v.id, v.make, v.model, EXISTS (
        SELECT 1 FROM "Reservation" r WHERE r."vehicleId" = v.id
          AND r.status = 'CONFIRMED' AND r."pickupAt" <= ${now} AND r."returnAt" > ${now}
      ) AS rented
      FROM "Vehicle" v WHERE v.active AND regexp_replace(concat_ws(' ', v.make, v.model, v.variant, '(' || v."modelYear" || ')', v."registrationNumber"), '[[:space:]]', '', 'g') ILIKE ${term}`;
      const selected =
        status === undefined
          ? Prisma.empty
          : Prisma.sql`WHERE rented = ${status === "ON_RENT"}`;
      const [ids, counts] = await Promise.all([
        tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM (${matching}) AS fleet ${selected} ORDER BY make, model, id LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
        tx.$queryRaw<
          { rented: boolean; count: bigint }[]
        >`SELECT rented, count(*) FROM (${matching}) AS fleet GROUP BY rented`,
      ]);
      const rows = await tx.vehicle.findMany({
        where: { id: { in: ids.map((row) => row.id) } },
        include: fleetVehicleInclude(now),
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      const rented = Number(counts.find((row) => row.rented)?.count ?? 0);
      const available = Number(counts.find((row) => !row.rented)?.count ?? 0);
      const total =
        status === "ON_RENT"
          ? rented
          : status === "AVAILABLE"
            ? available
            : rented + available;
      return {
        data: ids.map(({ id }) => fleetVehicleView(byId.get(id)!)),
        history: {
          counts: {
            ON_RENT: rented,
            AVAILABLE: available,
            ALL: rented + available,
          },
        },
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(total / pageSize),
        },
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 10_000 },
  );
}

const optionalSpec = (max: number) =>
  plainText().trim().max(max).nullable().optional();
const vehicleCreateSchema = z.strictObject({
  make: plainText().trim().min(1).max(80),
  model: plainText().trim().min(1).max(80),
  variant: optionalSpec(80),
  modelYear: z
    .number()
    .int()
    .min(1900)
    .max(new Date().getFullYear() + 1),
  registrationNumber: plainText()
    .trim()
    .toUpperCase()
    .transform((value) => value.replace(/\s/g, ""))
    .pipe(
      z
        .string()
        .regex(/^[A-Z0-9-]+$/)
        .min(4)
        .max(20),
    ),
  seatCount: z.number().int().min(1).max(100),
  engine: optionalSpec(120),
  transmission: z.enum(["Manual", "Automatic", "AMT", "CVT", "DCT"]),
  fuelType: z.enum(["Petrol", "Diesel", "CNG", "Electric", "Hybrid"]),
  imageUrl: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .refine(
      (value) =>
        URL.canParse(value) &&
        !new URL(value).username &&
        !new URL(value).password,
      "Image URL must not contain credentials.",
    )
    .nullable()
    .optional(),
  power: optionalSpec(40),
  torque: optionalSpec(40),
  dailyRateRupees: z.number().int().min(1).max(2_000_000_000),
});

vehiclesRouter.post("/", async (req, res) => {
  const data = vehicleCreateSchema.parse(req.body);
  const key = req.get("Idempotency-Key");
  const vehicle = key
    ? await idempotentTransaction(
        "vehicle-create",
        z.uuid().parse(key),
        data,
        async (tx, replay, resultId) => {
          if (replay) {
            const result = resultId
              ? await tx.vehicle.findUnique({ where: { id: resultId } })
              : null;
            assertNewIdempotentRequest(!result || !result.active);
            return { result: result!, created: false };
          }
          const result = await tx.vehicle.create({ data });
          return { result, created: true, resultId: result.id };
        },
        String(res.locals.actorId),
      )
    : await prisma.vehicle.create({ data });
  res.status(201).json({ data: { ...vehicle, availability: "AVAILABLE" } });
});

const vehicleIdSchema = z.uuid();

vehiclesRouter.get("/:id", async (req, res) => {
  const id = vehicleIdSchema.parse(req.params.id);
  const vehicle = await prisma.vehicle.findUnique({
    where: { id },
    include: fleetVehicleInclude(new Date()),
  });
  if (!vehicle)
    return res.status(404).json({ error: { message: "Vehicle not found." } });
  res.json({ data: fleetVehicleView(vehicle) });
});

vehiclesRouter.patch("/:id", async (req, res) => {
  const id = vehicleIdSchema.parse(req.params.id);
  const data = vehicleCreateSchema
    .partial()
    .refine(
      (value) => Object.keys(value).length > 0,
      "Provide at least one change.",
    )
    .parse(req.body);
  const existing = await prisma.vehicle.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing)
    return res.status(404).json({ error: { message: "Vehicle not found." } });
  const vehicle = await prisma.vehicle.update({
    where: { id },
    data,
    include: fleetVehicleInclude(new Date()),
  });
  res.json({ data: fleetVehicleView(vehicle) });
});

vehiclesRouter.delete("/:id", async (req, res) => {
  const id = vehicleIdSchema.parse(req.params.id);
  const result = await prisma.vehicle.updateMany({
    where: {
      id,
      active: true,
      reservations: {
        none: { status: "CONFIRMED", returnAt: { gt: new Date() } },
      },
    },
    data: { active: false },
  });
  if (!result.count) {
    const vehicle = await prisma.vehicle.findUnique({
      where: { id },
      select: { active: true },
    });
    if (!vehicle)
      return res.status(404).json({ error: { message: "Vehicle not found." } });
    if (vehicle.active)
      return res.status(409).json({
        error: {
          message: "This vehicle has an upcoming or active reservation.",
        },
      });
  }
  res.status(204).end();
});
