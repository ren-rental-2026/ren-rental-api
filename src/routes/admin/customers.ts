/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { ApiError } from "../../middleware/errors.js";
import {
  customerSchema,
  idSchema,
  pageQuerySchema,
} from "../../lib/admin/schemas.js";
export const customersRouter = Router();

customersRouter.get("/", async (req, res) => {
  const query = pageQuerySchema
    .omit({ sort: true, order: true })
    .extend({ search: z.string().trim().max(100).optional() })
    .parse(req.query);
  const where = query.search
    ? {
        OR: [
          {
            fullName: { contains: query.search, mode: "insensitive" as const },
          },
          { phoneNumber: { contains: query.search } },
          { email: { contains: query.search, mode: "insensitive" as const } },
        ],
      }
    : {};
  const [items, total] = await prisma.$transaction([
    prisma.customer.findMany({
      where,
      orderBy: { fullName: "asc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.customer.count({ where }),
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
customersRouter.post("/", async (req, res) => {
  const input = customerSchema.parse(req.body);
  const existing = await prisma.customer.findUnique({
    where: { phoneNumber: input.phoneNumber },
  });
  if (existing)
    throw new ApiError(
      409,
      "A customer with this phone number already exists.",
      "CUSTOMER_ALREADY_EXISTS",
    );
  res.status(201).json({ data: await prisma.customer.create({ data: input }) });
});

customersRouter.get("/:id", async (req, res) => {
  const item = await prisma.customer.findUnique({
    where: { id: idSchema.parse(req.params.id) },
  });
  if (!item)
    throw new ApiError(404, "Customer was not found.", "CUSTOMER_NOT_FOUND");
  res.json({ data: item });
});
customersRouter.patch("/:id", async (req, res) => {
  const data = customerSchema
    .partial()
    .refine(
      (value) => Object.keys(value).length > 0,
      "At least one field is required.",
    )
    .parse(req.body);
  res.json({
    data: await prisma.customer.update({
      where: { id: idSchema.parse(req.params.id) },
      data,
    }),
  });
});
