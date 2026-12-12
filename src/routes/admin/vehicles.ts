/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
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
