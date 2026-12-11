/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../middleware/errors.js";
import { allocatePaymentReference } from "../lib/business-references.js";

const ACCOUNT_ID = "primary";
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
  .positive()
  .max(20_000_000)
  .refine((amount) => Math.abs(amount * 100 - Math.round(amount * 100)) < 1e-6);
const transactionFields = {
  date: dateSchema,
  type: z.enum(["Credit", "Debit"]),
  category: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(120),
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

function toRupees(paisa: number) {
  return paisa / 100;
}

function toPaisa(rupees: number) {
  return Math.round(rupees * 100);
}

function nextMonthKey(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year!, monthNumber!, 1));
  return (
    next.getUTCFullYear() +
    "-" +
    String(next.getUTCMonth() + 1).padStart(2, "0")
  );
}

function transactionView(transaction: {
  id: string;
  reference: string;
  date: Date;
  type: "CREDIT" | "DEBIT";
  category: string;
  description: string;
  amountPaisa: number;
}) {
  return {
    id: transaction.id,
    reference: transaction.reference,
    date: transaction.date.toISOString().slice(0, 10),
    type: transaction.type === "CREDIT" ? "Credit" : "Debit",
    category: transaction.category,
    usage: transaction.description,
    amountRupees: toRupees(transaction.amountPaisa),
  };
}

function summarize(
  transactions: { type: "CREDIT" | "DEBIT"; amountPaisa: number }[],
  openingBalancePaisa: number,
) {
  const totals = transactions.reduce(
    (result, transaction) => {
      result[transaction.type] += transaction.amountPaisa;
      return result;
    },
    { CREDIT: 0, DEBIT: 0 },
  );
  return {
    totalCreditPaisa: totals.CREDIT,
    totalDebitPaisa: totals.DEBIT,
    netFlowPaisa: totals.CREDIT - totals.DEBIT,
    closingBalancePaisa: openingBalancePaisa + totals.CREDIT - totals.DEBIT,
  };
}

function assertDateInMonth(date: string, month: string) {
  if (date.slice(0, 7) !== month)
    throw new ApiError(
      422,
      "The transaction date must be inside the selected month.",
      "FINANCE_DATE_OUTSIDE_MONTH",
    );
}

export const financeRouter = Router();
financeRouter.get("/", async (req, res) => {
  const query = z.object({ month: monthKeySchema.optional() }).parse(req.query);
  const account = await prisma.financeAccount.findUnique({
    where: { id: ACCOUNT_ID },
    include: {
      months: {
        orderBy: { month: "asc" },
        include: {
          transactions: { orderBy: [{ date: "asc" }, { id: "asc" }] },
        },
      },
    },
  });
  if (!account || account.months.length === 0)
    throw new ApiError(
      404,
      "Finance ledger has not been initialized.",
      "FINANCE_NOT_INITIALIZED",
    );

  const activeMonth = account.months.find(({ isClosed }) => !isClosed) ?? null;
  const latestMonth = account.months.at(-1)!;
  const selectedMonthKey =
    query.month ?? activeMonth?.month ?? latestMonth.month;
  const selectedMonth = account.months.find(
    ({ month }) => month === selectedMonthKey,
  );
  if (!selectedMonth)
    throw new ApiError(
      404,
      "The selected finance month is unavailable.",
      "FINANCE_MONTH_NOT_FOUND",
    );
  if (activeMonth && selectedMonth.month > activeMonth.month)
    throw new ApiError(
      409,
      "Future finance months are unavailable until the active month is completed.",
      "FINANCE_FUTURE_MONTH_UNAVAILABLE",
    );

  const selectedSummary = summarize(
    selectedMonth.transactions,
    selectedMonth.openingBalancePaisa,
  );
  const activeSummary = activeMonth
    ? summarize(activeMonth.transactions, activeMonth.openingBalancePaisa)
    : null;
  const months = account.months.map((month) => {
    const summary = summarize(month.transactions, month.openingBalancePaisa);
    return {
      month: month.month,
      openingBalanceRupees: toRupees(month.openingBalancePaisa),
      closingBalanceRupees: toRupees(
        month.isClosed && month.closingBalancePaisa != null
          ? month.closingBalancePaisa
          : summary.closingBalancePaisa,
      ),
      isClosed: month.isClosed,
    };
  });

  res.json({
    data: {
      account: {
        holderName: account.holderName,
        bankName: account.bankName,
        accountLabel: account.accountLabel,
        minimumBalanceRupees: toRupees(account.minimumBalancePaisa),
      },
      activeMonth: activeMonth?.month ?? null,
      selectedMonth: selectedMonth.month,
      months,
      isMonthClosed: selectedMonth.isClosed,
      canCompleteMonth: Boolean(
        activeMonth && selectedMonth.id === activeMonth.id,
      ),
      currentBalanceRupees: toRupees(
        activeSummary?.closingBalancePaisa ??
          latestMonth.closingBalancePaisa ??
          summarize(latestMonth.transactions, latestMonth.openingBalancePaisa)
            .closingBalancePaisa,
      ),
      availableBalanceRupees: toRupees(
        Math.max(
          0,
          (activeSummary?.closingBalancePaisa ??
            latestMonth.closingBalancePaisa ??
            summarize(latestMonth.transactions, latestMonth.openingBalancePaisa)
              .closingBalancePaisa) - account.minimumBalancePaisa,
        ),
      ),
      lastMonthClosingBalanceRupees: toRupees(
        selectedMonth.openingBalancePaisa,
      ),
      summary: {
        totalCreditRupees: toRupees(selectedSummary.totalCreditPaisa),
        totalDebitRupees: toRupees(selectedSummary.totalDebitPaisa),
        netFlowRupees: toRupees(selectedSummary.netFlowPaisa),
        closingBalanceRupees: toRupees(
          selectedMonth.isClosed && selectedMonth.closingBalancePaisa != null
            ? selectedMonth.closingBalancePaisa
            : selectedSummary.closingBalancePaisa,
        ),
      },
      transactions: selectedMonth.transactions.map(transactionView),
    },
  });
});

financeRouter.post("/transactions", async (req, res) => {
  const input = createTransactionSchema.parse(req.body);
  assertDateInMonth(input.date, input.month);
  const actorId = String(res.locals.actorId);
  const transaction = await prisma.$transaction(
    async (tx) => {
      const existing = await tx.financeTransaction.findUnique({
        where: { intakeRequestId: input.requestId },
      });
      if (existing) return existing;
      const month = await tx.financeMonth.findUnique({
        where: {
          accountId_month: { accountId: ACCOUNT_ID, month: input.month },
        },
      });
      const activeMonth = await tx.financeMonth.findFirst({
        where: { accountId: ACCOUNT_ID, isClosed: false },
        orderBy: { month: "asc" },
      });
      if (!month || month.isClosed || activeMonth?.id !== month.id)
        throw new ApiError(
          409,
          "Transactions can only be added to the active open month.",
          "FINANCE_MONTH_NOT_ACTIVE",
        );
      const transactionDate = new Date(input.date + "T00:00:00.000Z");
      return tx.financeTransaction.create({
        data: {
          reference: await allocatePaymentReference(
            tx,
            transactionDate,
            transactionDate,
          ),
          intakeRequestId: input.requestId,
          monthId: month.id,
          date: transactionDate,
          type: input.type === "Credit" ? "CREDIT" : "DEBIT",
          category: input.category,
          description: input.description,
          amountPaisa: toPaisa(input.amountRupees),
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.status(201).json({ data: transactionView(transaction) });
});

financeRouter.patch("/transactions/:id", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = updateTransactionSchema.parse(req.body);
  const actorId = String(res.locals.actorId);
  const transaction = await prisma.$transaction(
    async (tx) => {
      const current = await tx.financeTransaction.findUnique({
        where: { id },
        include: { month: true },
      });
      if (!current)
        throw new ApiError(
          404,
          "Finance transaction was not found.",
          "FINANCE_TRANSACTION_NOT_FOUND",
        );
      const activeMonth = await tx.financeMonth.findFirst({
        where: { accountId: ACCOUNT_ID, isClosed: false },
        orderBy: { month: "asc" },
      });
      if (current.month.isClosed || activeMonth?.id !== current.monthId)
        throw new ApiError(
          409,
          "Transactions in closed months cannot be changed.",
          "FINANCE_MONTH_CLOSED",
        );
      const date = input.date ?? current.date.toISOString().slice(0, 10);
      assertDateInMonth(date, current.month.month);
      return tx.financeTransaction.update({
        where: { id },
        data: {
          ...(input.date && { date: new Date(input.date + "T00:00:00.000Z") }),
          ...(input.type && {
            type: input.type === "Credit" ? "CREDIT" : "DEBIT",
          }),
          ...(input.category && { category: input.category }),
          ...(input.description && { description: input.description }),
          ...(input.amountRupees != null && {
            amountPaisa: toPaisa(input.amountRupees),
          }),
          updatedBy: actorId,
        },
      });
    },
    { isolationLevel: "Serializable" },
  );
  res.json({ data: transactionView(transaction) });
});

financeRouter.delete("/transactions/:id", async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await prisma.$transaction(
    async (tx) => {
      const current = await tx.financeTransaction.findUnique({
        where: { id },
        include: { month: true },
      });
      if (!current)
        throw new ApiError(
          404,
          "Finance transaction was not found.",
          "FINANCE_TRANSACTION_NOT_FOUND",
        );
      const activeMonth = await tx.financeMonth.findFirst({
        where: { accountId: ACCOUNT_ID, isClosed: false },
        orderBy: { month: "asc" },
      });
      if (current.month.isClosed || activeMonth?.id !== current.monthId)
        throw new ApiError(
          409,
          "Transactions in closed months cannot be deleted.",
          "FINANCE_MONTH_CLOSED",
        );
      await tx.financeTransaction.delete({ where: { id } });
    },
    { isolationLevel: "Serializable" },
  );
  res.status(204).end();
});

financeRouter.post("/months/:month/complete", async (req, res) => {
  const monthKey = monthKeySchema.parse(req.params.month);
  const actorId = String(res.locals.actorId);
  const result = await prisma.$transaction(
    async (tx) => {
      const month = await tx.financeMonth.findFirst({
        where: { accountId: ACCOUNT_ID, month: monthKey },
        include: {
          transactions: { select: { type: true, amountPaisa: true } },
        },
      });
      const activeMonth = await tx.financeMonth.findFirst({
        where: { accountId: ACCOUNT_ID, isClosed: false },
        orderBy: { month: "asc" },
      });
      if (!month || month.isClosed || activeMonth?.id !== month.id)
        throw new ApiError(
          409,
          "Only the active open month can be completed.",
          "FINANCE_MONTH_NOT_ACTIVE",
        );
      const summary = summarize(month.transactions, month.openingBalancePaisa);
      const closedAt = new Date();
      await tx.financeMonth.update({
        where: { id: month.id },
        data: {
          isClosed: true,
          closingBalancePaisa: summary.closingBalancePaisa,
          closedAt,
          closedBy: actorId,
        },
      });
      const nextKey = nextMonthKey(month.month);
      const nextMonth = await tx.financeMonth.create({
        data: {
          accountId: ACCOUNT_ID,
          month: nextKey,
          openingBalancePaisa: summary.closingBalancePaisa,
          isClosed: false,
        },
      });
      return { completedMonth: month.month, nextMonth: nextMonth.month };
    },
    { isolationLevel: "Serializable" },
  );
  res.json({ data: result });
});
