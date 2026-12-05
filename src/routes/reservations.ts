/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../middleware/errors.js";
import {
  idSchema,
  reservationCreateSchema,
  reservationQuoteSchema,
  reservationUpdateSchema,
} from "../lib/schemas.js";
import { reservationTotal } from "../lib/pricing.js";
import type { Prisma } from "../generated/prisma/client.js";
export const reservationsRouter = Router();
reservationsRouter.get("/", async (_req, res) => {
  const items = await prisma.reservation.findMany({
    include: { customer: true, vehicle: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  res.json({
    data: items,
    pagination: {
      page: 1,
      pageSize: items.length,
      total: items.length,
      totalPages: 1,
    },
  });
});
reservationsRouter.post("/quote", (req, res) => {
  const input = reservationQuoteSchema.parse(req.body);
  res.json({ data: { totalAmountRupees: reservationTotal(input) } });
});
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
      status: { in: ["PENDING", "CONFIRMED", "ACTIVE"] },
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
reservationsRouter.post("/", async (req, res) => {
  const input = reservationCreateSchema.parse(req.body);
  const totalAmountRupees = reservationTotal(input);
  const item = await prisma.$transaction(
    async (tx) => {
      await assertVehicleAvailable(tx, input);
      return tx.reservation.create({
        data: { ...input, totalAmountRupees },
        include: { customer: true, vehicle: true },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.status(201).json({ data: item });
});
reservationsRouter.get("/:id", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const item = await prisma.reservation.findUnique({
    where: { id },
    include: {
      customer: true,
      vehicle: true,
      invoices: { include: { lineItems: true, payments: true } },
    },
  });
  if (!item)
    throw new ApiError(
      404,
      "Reservation was not found.",
      "RESERVATION_NOT_FOUND",
    );
  res.json({ data: item });
});
reservationsRouter.patch("/:id", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const input = reservationUpdateSchema.parse(req.body);
  const item = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.reservation.findUnique({ where: { id } });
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
      const fields = Object.fromEntries(
        Object.keys(reservationCreateSchema.shape).map((key) => [
          key,
          existing[key as keyof typeof existing],
        ]),
      );
      const merged = reservationCreateSchema.parse({
        ...fields,
        dailyRateRupees: existing.dailyRateRupees ?? undefined,
        extraHourRateRupees: existing.extraHourRateRupees ?? undefined,
        perKmRateRupees: existing.perKmRateRupees ?? undefined,
        packageAmountRupees: existing.packageAmountRupees ?? undefined,
        ...input,
        pickupAt: (input.pickupAt ?? existing.pickupAt).toISOString(),
        returnAt: (input.returnAt ?? existing.returnAt).toISOString(),
        totalAmountRupees: input.totalAmountRupees,
      });
      const totalAmountRupees = reservationTotal(merged);
      await assertVehicleAvailable(tx, merged, id);
      return tx.reservation.update({
        where: { id },
        data: { ...input, totalAmountRupees },
        include: { customer: true, vehicle: true },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.json({ data: item });
});
reservationsRouter.patch("/:id/status", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const { status } = z
    .strictObject({ status: z.enum(["CONFIRMED", "ACTIVE", "COMPLETED"]) })
    .parse(req.body);
  const data = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.reservation.findUnique({ where: { id } });
      if (!existing)
        throw new ApiError(
          404,
          "Reservation was not found.",
          "RESERVATION_NOT_FOUND",
        );
      const allowed: Record<string, string[]> = {
        PENDING: ["CONFIRMED"],
        CONFIRMED: ["ACTIVE"],
        ACTIVE: ["COMPLETED"],
      };
      if (!allowed[existing.status]?.includes(status))
        throw new ApiError(
          409,
          "This status change is not allowed.",
          "INVALID_STATUS_TRANSITION",
        );
      if (status === "ACTIVE") {
        const active = await tx.reservation.findFirst({
          where: {
            vehicleId: existing.vehicleId,
            status: "ACTIVE",
            id: { not: id },
          },
        });
        if (active)
          throw new ApiError(
            409,
            "Vehicle is still on another active trip.",
            "VEHICLE_ALREADY_ACTIVE",
          );
      }
      return tx.reservation.update({
        where: { id, status: existing.status, updatedAt: existing.updatedAt },
        data: { status },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.json({ data });
});
reservationsRouter.patch("/:id/cancellation", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const reason = z
    .strictObject({ reason: z.string().trim().min(1).max(300) })
    .parse(req.body).reason;
  const existing = await prisma.reservation.findUnique({ where: { id } });
  if (!existing)
    throw new ApiError(
      404,
      "Reservation was not found.",
      "RESERVATION_NOT_FOUND",
    );
  if (["COMPLETED", "CANCELLED"].includes(existing.status))
    throw new ApiError(
      409,
      "This reservation cannot be cancelled in its current status.",
      "INVALID_STATUS_TRANSITION",
    );
  res.json({
    data: await prisma.reservation.update({
      where: { id, status: existing.status, updatedAt: existing.updatedAt },
      data: { status: "CANCELLED", cancellationReason: reason },
    }),
  });
});
