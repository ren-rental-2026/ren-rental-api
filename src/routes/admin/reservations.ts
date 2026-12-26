/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { plainText, queryInteger } from "../../lib/input-validation.js";
import {
  idSchema,
  pageQuerySchema,
  reservationCreateSchema,
  reservationIntakeSchema,
  reservationQuoteSchema,
  reservationUpdateSchema,
} from "../../lib/admin/schemas.js";

import {
  cancelReservation,
  completeReservation,
  createReservation,
  createReservationIntake,
  getReservation,
  listReservations,
  quoteReservation,
  updateReservation,
  withDisplayReference,
} from "../../services/admin/reservation-service.js";

export const reservationsRouter = Router();

reservationsRouter.get("/", async (req, res) => {
  const query = pageQuerySchema
    .extend({
      sort: z.enum(["createdAt", "pickupAt", "totalAmountRupees"]).optional(),
      order: z.enum(["asc", "desc"]).optional(),
      status: z.enum(["CONFIRMED", "COMPLETED", "CANCELLED"]).optional(),
      search: plainText().trim().max(100).optional(),
      history: z
        .literal("1")
        .transform(() => true)
        .optional(),
      year: queryInteger(2000, 2200).optional(),
      month: queryInteger(1, 12).optional(),
    })
    .refine((value) => (value.year == null) === (value.month == null), {
      message: "Provide both year and month, or neither.",
    })
    .parse(req.query);
  res.json(await listReservations(query));
});

reservationsRouter.post("/quote", (req, res) => {
  const input = reservationQuoteSchema.parse(req.body);
  res.json({ data: { totalAmountRupees: quoteReservation(input) } });
});

reservationsRouter.post("/intake", async (req, res) => {
  const input = reservationIntakeSchema.parse(req.body);
  const item = await createReservationIntake(input, String(res.locals.actorId));
  res.status(201).json({ data: withDisplayReference(item) });
});

reservationsRouter.post("/", async (req, res) => {
  const input = reservationCreateSchema.parse(req.body);
  const item = await createReservation(input, String(res.locals.actorId));
  res.status(201).json({ data: withDisplayReference(item) });
});

reservationsRouter.get("/:id", async (req, res) => {
  const id = z
    .string()
    .regex(/^[a-z0-9_-]{1,40}$/i)
    .parse(req.params.id);
  res.json({ data: await getReservation(id) });
});

reservationsRouter.patch("/:id", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const input = reservationUpdateSchema.parse(req.body);
  res.json({
    data: await updateReservation(id, input, String(res.locals.actorId)),
  });
});

reservationsRouter.patch("/:id/status", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  z.strictObject({ status: z.literal("COMPLETED") }).parse(req.body);
  res.json({ data: await completeReservation(id, String(res.locals.actorId)) });
});

reservationsRouter.patch("/:id/cancellation", async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const { reason } = z
    .strictObject({ reason: plainText().trim().min(1).max(300) })
    .parse(req.body);
  res.json({
    data: await cancelReservation(id, reason, String(res.locals.actorId)),
  });
});
