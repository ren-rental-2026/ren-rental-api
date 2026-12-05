/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { pageQuerySchema } from "../lib/schemas.js";

const fleetVehicleInclude = {
  _count: { select: { reservations: { where: { status: "ACTIVE" } } } },
  reservations: {
    where: {
      billingScheme: "DAY",
      status: { in: ["CONFIRMED", "ACTIVE", "COMPLETED"] },
      dailyRateRupees: { not: null },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { dailyRateRupees: true },
  },
} satisfies Prisma.VehicleInclude;

function fleetVehicleView({
  _count,
  reservations,
  ...vehicle
}: Prisma.VehicleGetPayload<{ include: typeof fleetVehicleInclude }>) {
  return {
    ...vehicle,
    availability: _count.reservations > 0 ? "ON_RENT" : "AVAILABLE",
    dailyRateRupees: reservations[0]?.dailyRateRupees ?? null,
  };
}

export const vehiclesRouter = Router();
vehiclesRouter.get("/", async (req, res) => {
  const query = pageQuerySchema
    .omit({ sort: true, order: true })
    .parse(req.query);
  const where = { active: true };
  const [items, total] = await prisma.$transaction([
    prisma.vehicle.findMany({
      where,
      orderBy: [{ make: "asc" }, { model: "asc" }, { id: "asc" }],
      include: fleetVehicleInclude,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.vehicle.count({ where }),
  ]);
  res.json({
    data: items.map(fleetVehicleView),
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    },
  });
});
