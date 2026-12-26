/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { plainText } from "../../lib/input-validation.js";
import {
  completeFinanceMonth,
  createFinanceTransaction,
  deleteFinanceTransaction,
  getFinanceLedger,
  updateFinanceTransaction,
} from "../../services/admin/finance-service.js";
import { optionalPageQuerySchema } from "../../lib/admin/schemas.js";

const monthKeySchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(value + "T00:00:00.000Z");
    return (
      !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
    );
  });
const amountRupeesSchema = z
  .number()
  .finite()
  .min(0.01)
  .max(20_000_000)
  .refine((amount) => Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6);
const transactionFields = {
  date: dateSchema,
  type: z.enum(["Credit", "Debit"]),
  category: plainText().trim().min(1).max(60),
  description: plainText().trim().min(1).max(120),
  amountRupees: amountRupeesSchema,
};
const createTransactionSchema = z.strictObject({
  requestId: z.uuid(),
  month: monthKeySchema,
  ...transactionFields,
});
const updateTransactionSchema = z
  .strictObject(transactionFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0);

export const financeRouter = Router();

financeRouter.get("/", async (req, res) => {
  const query = optionalPageQuerySchema
    .extend({
      month: monthKeySchema.optional(),
      type: z.enum(["CREDIT", "DEBIT"]).optional(),
      search: plainText().trim().max(120).optional(),
    })
    .parse(req.query);
  const result = await getFinanceLedger(
    query.month,
    query.page,
    query.pageSize,
    { type: query.type, search: query.search },
  );
  res.json(result);
});

financeRouter.post("/transactions", async (req, res) => {
  const input = createTransactionSchema.parse(req.body);
  const transaction = await createFinanceTransaction(
    input,
    String(res.locals.actorId),
  );
  res.status(201).json({ data: transaction });
});

financeRouter.patch("/transactions/:id", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = updateTransactionSchema.parse(req.body);
  const transaction = await updateFinanceTransaction(
    id,
    input,
    String(res.locals.actorId),
  );
  res.json({ data: transaction });
});

financeRouter.delete("/transactions/:id", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await deleteFinanceTransaction(id, String(res.locals.actorId));
  res.status(204).end();
});

financeRouter.post("/months/:month/complete", async (req, res) => {
  z.strictObject({}).optional().parse(req.body);
  const monthKey = monthKeySchema.parse(req.params.month);
  const result = await completeFinanceMonth(
    monthKey,
    String(res.locals.actorId),
  );
  res.json({ data: result });
});
