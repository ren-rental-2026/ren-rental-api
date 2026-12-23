/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { plainText } from "../../lib/input-validation.js";
import { prisma } from "../../lib/prisma.js";
import { idSchema, pageQuerySchema } from "../../lib/admin/schemas.js";
import { ApiError } from "../../middleware/errors.js";
// Drafts preserve incomplete UI input. Final submission uses the stricter intake schemas.
const shared = [
  "customerName",
  "customerPhone",
  "customerEmail",
  "pickupDate",
  "pickupTime",
  "returnDate",
  "returnTime",
  "billingScheme",
  "dailyRate",
  "extraHourRate",
  "perKmRate",
  "packageAmount",
  "advancePaid",
  "securityDeposit",
];
const reservationFields = [
  ...shared,
  "governmentId",
  "emergencyContact",
  "pickupLocation",
  "destination",
  "terrain",
  "vehicleName",
  "vehicleRegistration",
  "plannedDistance",
  "paymentMode",
  "reservationId",
];
const billingFields = [
  ...shared,
  "bookingId",
  "vehicle",
  "vehicleVariant",
  "odometerStart",
  "odometerReturn",
  "includedDistance",
  "tollCharges",
  "fuelCharges",
  "driverCharges",
  "cleaningCharges",
  "lateReturnCharges",
  "damageCharges",
  "discount",
  "gstRate",
  "returnPaid",
];
const formSchema = (fields: string[]) =>
  z.strictObject(
    Object.fromEntries(
      fields.map((key) => [
        key,
        z
          .union([
            plainText().max(500),
            z.number().finite().min(0).max(2_000_000_000),
          ])
          .optional(),
      ]),
    ),
  );
export const draftSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("reservation"),
    form: formSchema(reservationFields),
    dispatchChecks: z
      .array(
        z.enum(["driving-license-kyc-uploaded", "advance-deposit-secured"]),
      )
      .max(2)
      .default([]),
  }),
  z.strictObject({
    kind: z.literal("billing"),
    form: formSchema(billingFields),
    dispatchChecks: z
      .array(
        z.enum([
          "vehicle-physical-key-logged",
          "fuel-level-verified",
          "odometer-verified",
        ]),
      )
      .max(3)
      .default([]),
    customCharges: z
      .array(
        z.strictObject({
          id: z.union([plainText().max(100), z.number().finite()]),
          label: plainText().max(200),
          amount: z.union([
            plainText().max(20),
            z.number().min(0).max(2_000_000_000),
          ]),
        }),
      )
      .max(50)
      .default([]),
  }),
]);
export const draftsRouter = Router();
draftsRouter.get("/", async (req, res) => {
  const q = pageQuerySchema.omit({ sort: true, order: true }).parse(req.query);
  const where = { ownerId: res.locals.actorId as string };
  const [data, total] = await prisma.$transaction([
    prisma.intakeDraft.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    prisma.intakeDraft.count({ where }),
  ]);
  res.json({
    data,
    pagination: { ...q, total, totalPages: Math.ceil(total / q.pageSize) },
  });
});
draftsRouter.post("/", async (req, res) => {
  const payload = draftSchema.parse(req.body);
  res.status(201).json({
    data: await prisma.intakeDraft.create({
      data: { ownerId: res.locals.actorId, kind: payload.kind, payload },
    }),
  });
});
draftsRouter.get("/:id", async (req, res) => {
  const data = await prisma.intakeDraft.findFirst({
    where: { id: idSchema.parse(req.params.id), ownerId: res.locals.actorId },
  });
  if (!data) throw new ApiError(404, "Draft was not found.", "DRAFT_NOT_FOUND");
  res.json({ data });
});
draftsRouter.put("/:id", async (req, res) => {
  const payload = draftSchema.parse(req.body);
  res.json({
    data: await prisma.intakeDraft.update({
      where: { id: idSchema.parse(req.params.id), ownerId: res.locals.actorId },
      data: { kind: payload.kind, payload },
    }),
  });
});
draftsRouter.delete("/:id", async (req, res) => {
  await prisma.intakeDraft.delete({
    where: { id: idSchema.parse(req.params.id), ownerId: res.locals.actorId },
  });
  res.status(204).end();
});
