import { Router } from "express";
import { z } from "zod";
import { plainText } from "../../lib/input-validation.js";
import {
  changePendingMoney,
  createPendingMoneyEntry,
  listPendingMoney,
  markPendingMoneyPaid,
} from "../../services/admin/pending-money-service.js";
import { pageQuerySchema } from "../../lib/admin/schemas.js";

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return (
      !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
    );
  });
const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const amountSchema = z.number().int().positive().max(2_000_000_000);
const createSchema = z.strictObject({
  name: plainText().trim().min(1).max(120),
  partyType: z.enum(["CUSTOMER", "OWNER"]),
  pendingSince: dateSchema,
  details: plainText().trim().min(1).max(240),
  amountRupees: amountSchema,
});

export const pendingMoneyRouter = Router();

pendingMoneyRouter.get("/", async (req, res) => {
  const query = pageQuerySchema
    .omit({ sort: true, order: true })
    .extend({
      month: monthSchema.optional(),
      partyType: z.enum(["CUSTOMER", "OWNER"]).optional(),
      status: z.enum(["PENDING", "PAID"]).optional(),
      search: plainText().trim().max(100).optional(),
    })
    .parse(req.query);
  res.json(await listPendingMoney(query));
});

pendingMoneyRouter.post("/", async (req, res) => {
  const input = createSchema.parse(req.body);
  const key = req.get("Idempotency-Key");
  res.status(201).json({
    data: await createPendingMoneyEntry(
      input,
      String(res.locals.actorId),
      key ? z.uuid().parse(key) : undefined,
    ),
  });
});

pendingMoneyRouter.patch("/:id/paid", async (req, res) => {
  z.strictObject({}).optional().parse(req.body);
  const id = z.uuid().parse(req.params.id);
  res.json({
    data: await markPendingMoneyPaid(id, String(res.locals.actorId)),
  });
});

pendingMoneyRouter.patch("/:id", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const input = createSchema.parse(req.body);
  res.json({
    data: await changePendingMoney(id, String(res.locals.actorId), input),
  });
});

pendingMoneyRouter.delete("/:id", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  await changePendingMoney(id, String(res.locals.actorId));
  res.json({ data: { id } });
});
