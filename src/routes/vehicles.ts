/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { prisma } from "../lib/prisma.js";
import { pageQuerySchema } from "../lib/schemas.js";
export const vehiclesRouter = Router();
vehiclesRouter.get("/", async (req, res) => {
  const query = pageQuerySchema
    .omit({ sort: true, order: true })
    .parse(req.query);
  const where = { active: true };
  const [items, total] = await prisma.$transaction([
    prisma.vehicle.findMany({
      where,
      orderBy: { make: "asc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.vehicle.count({ where }),
  ]);
  res.json({
    data: items,
    pagination: {
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.ceil(total / query.pageSize),
    },
  });
});
