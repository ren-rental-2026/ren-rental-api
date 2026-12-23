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
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { optionalPageQuerySchema } from "../../lib/admin/schemas.js";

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
  const query = optionalPageQuerySchema.parse(req.query);
  const isPaginated = query.page !== undefined || query.pageSize !== undefined;
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? 20;
  const where = { active: true };
  const findManyArgs = {
    where,
    orderBy: [{ make: "asc" }, { model: "asc" }, { id: "asc" }],
    include: fleetVehicleInclude(new Date()),
    ...(isPaginated ? { skip: (page - 1) * pageSize, take: pageSize } : {}),
  } satisfies Prisma.VehicleFindManyArgs;
  const items = await prisma.vehicle.findMany(findManyArgs);
  const total = isPaginated
    ? await prisma.vehicle.count({ where })
    : items.length;
  res.json({
    data: items.map(fleetVehicleView),
    pagination: {
      page,
      pageSize: isPaginated ? pageSize : items.length,
      total,
      totalPages: isPaginated ? Math.ceil(total / pageSize) : 1,
    },
  });
});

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
