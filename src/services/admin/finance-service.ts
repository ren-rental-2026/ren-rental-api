/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { allocatePaymentReference } from "../../lib/admin/business-references.js";
import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { recordFinancialActivity } from "./financial-activity.js";
import {
  assertNewIdempotentRequest,
  idempotentTransaction,
} from "../../lib/admin/idempotency.js";
import { ApiError } from "../../middleware/errors.js";

const ACCOUNT_ID = "primary";

export type FinanceTransactionInput = {
  requestId: string;
  month: string;
  date: string;
  type: "Credit" | "Debit";
  category: string;
  description: string;
  amountRupees: number;
};

export type FinanceTransactionUpdate = Partial<
  Omit<FinanceTransactionInput, "requestId" | "month">
>;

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

function financeAuditView(row: Parameters<typeof transactionView>[0]) {
  const { date, type, category, amountRupees } = transactionView(row);
  return { date, type, category, amountRupees };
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

export async function getFinanceLedger(
  month?: string,
  requestedPage?: number,
  requestedPageSize?: number,
  filters: { type?: "CREDIT" | "DEBIT"; search?: string } = {},
) {
  const isPaginated =
    requestedPage !== undefined || requestedPageSize !== undefined;
  const page = requestedPage ?? 1;
  const pageSize = requestedPageSize ?? 20;
  return prisma.$transaction(
    async (tx) => {
      const account = await tx.financeAccount.findUnique({
        where: { id: ACCOUNT_ID },
        include: {
          months: {
            orderBy: { month: "asc" },
          },
        },
      });
      if (!account || account.months.length === 0)
        throw new ApiError(
          404,
          "Finance ledger has not been initialized.",
          "FINANCE_NOT_INITIALIZED",
        );

      const activeMonth =
        account.months.find(({ isClosed }) => !isClosed) ?? null;
      const latestMonth = account.months.at(-1)!;
      const selectedMonthKey = month ?? activeMonth?.month ?? latestMonth.month;
      const selectedMonth = account.months.find(
        ({ month: monthValue }) => monthValue === selectedMonthKey,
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

      const monthIds = account.months
        .filter(
          (month) => !month.isClosed || month.closingBalancePaisa === null,
        )
        .map(({ id }) => id);
      if (!monthIds.includes(selectedMonth.id)) monthIds.push(selectedMonth.id);
      const grouped = await tx.financeTransaction.groupBy({
        by: ["monthId", "type"],
        where: { monthId: { in: monthIds } },
        _sum: { amountPaisa: true },
      });
      const monthTotals = new Map<string, { CREDIT: number; DEBIT: number }>();
      for (const row of grouped) {
        const totals = monthTotals.get(row.monthId) ?? {
          CREDIT: 0,
          DEBIT: 0,
        };
        totals[row.type] = row._sum.amountPaisa ?? 0;
        monthTotals.set(row.monthId, totals);
      }
      const summarizeMonth = (monthId: string, openingBalancePaisa: number) =>
        summarize(
          Object.entries(monthTotals.get(monthId) ?? {}).map(
            ([type, amountPaisa]) => ({
              type: type as "CREDIT" | "DEBIT",
              amountPaisa,
            }),
          ),
          openingBalancePaisa,
        );
      const selectedSummary = summarizeMonth(
        selectedMonth.id,
        selectedMonth.openingBalancePaisa,
      );
      const activeSummary = activeMonth
        ? summarizeMonth(activeMonth.id, activeMonth.openingBalancePaisa)
        : null;
      const months = account.months.map((financeMonth) => {
        const summary = summarizeMonth(
          financeMonth.id,
          financeMonth.openingBalancePaisa,
        );
        return {
          month: financeMonth.month,
          openingBalanceRupees: toRupees(financeMonth.openingBalancePaisa),
          closingBalanceRupees: toRupees(
            financeMonth.isClosed && financeMonth.closingBalancePaisa != null
              ? financeMonth.closingBalancePaisa
              : summary.closingBalancePaisa,
          ),
          isClosed: financeMonth.isClosed,
        };
      });
      const currentBalancePaisa =
        activeSummary?.closingBalancePaisa ??
        latestMonth.closingBalancePaisa ??
        summarizeMonth(latestMonth.id, latestMonth.openingBalancePaisa)
          .closingBalancePaisa;

      const conditions: Prisma.Sql[] = [
        Prisma.sql`"monthId" = ${selectedMonth.id}::uuid`,
      ];
      if (filters.type)
        conditions.push(Prisma.sql`"type"::text = ${filters.type}`);
      if (filters.search) {
        const term = "%" + filters.search.replace(/[\\%_]/g, "\\$&") + "%";
        conditions.push(
          Prisma.sql`("reference" || ' ' || "description" || ' ' || "category" || ' ' || to_char("date", 'FMMM/FMDD/YY')) ILIKE ${term}`,
        );
      }
      const where = Prisma.join(conditions, " AND ");
      const transactions = await tx.$queryRaw<
        Parameters<typeof transactionView>[0][]
      >`
    SELECT "id", "reference", "date", "type", "category", "description", "amountPaisa"
    FROM "FinanceTransaction" WHERE ${where} ORDER BY "date" ASC, "id" ASC
    ${isPaginated ? Prisma.sql`LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}` : Prisma.empty}`;
      const total = isPaginated
        ? Number(
            (
              await tx.$queryRaw<
                { count: bigint }[]
              >`SELECT count(*) FROM "FinanceTransaction" WHERE ${where}`
            )[0]?.count ?? 0,
          )
        : transactions.length;

      return {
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
          currentBalanceRupees: toRupees(currentBalancePaisa),
          availableBalanceRupees: toRupees(
            Math.max(0, currentBalancePaisa - account.minimumBalancePaisa),
          ),
          lastMonthClosingBalanceRupees: toRupees(
            selectedMonth.openingBalancePaisa,
          ),
          summary: {
            totalCreditRupees: toRupees(selectedSummary.totalCreditPaisa),
            totalDebitRupees: toRupees(selectedSummary.totalDebitPaisa),
            netFlowRupees: toRupees(selectedSummary.netFlowPaisa),
            closingBalanceRupees: toRupees(
              selectedMonth.isClosed &&
                selectedMonth.closingBalancePaisa != null
                ? selectedMonth.closingBalancePaisa
                : selectedSummary.closingBalancePaisa,
            ),
          },
          transactions: transactions.map(transactionView),
        },
        pagination: {
          page,
          pageSize: isPaginated ? pageSize : total,
          total,
          totalPages: isPaginated ? Math.ceil(total / pageSize) : 1,
        },
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 10_000 },
  );
}

const MAX_BALANCE_PAISA = 2_147_483_647;

function signedAmount(type: "CREDIT" | "DEBIT", amount: number) {
  return type === "CREDIT" ? amount : -amount;
}

async function assertBalanceChange(
  tx: Prisma.TransactionClient,
  month: { id: string; openingBalancePaisa: number },
  delta: number,
) {
  const totals = await tx.financeTransaction.groupBy({
    by: ["type"],
    where: { monthId: month.id },
    _sum: { amountPaisa: true },
  });
  const before = totals.reduce(
    (balance, row) =>
      balance + signedAmount(row.type, row._sum.amountPaisa ?? 0),
    month.openingBalancePaisa,
  );
  const after = before + delta;
  if (
    (after < 0 && after < before) ||
    (after > MAX_BALANCE_PAISA && after > before)
  )
    throw new ApiError(
      409,
      "This change would move the ledger balance outside the supported range. Correct the open month balance first.",
      "FINANCE_BALANCE_OUT_OF_RANGE",
    );
}

export async function createFinanceTransaction(
  input: FinanceTransactionInput,
  actorId: string,
) {
  assertDateInMonth(input.date, input.month);
  const { requestId, ...requestData } = input;
  const transaction = await idempotentTransaction(
    "finance-transaction",
    requestId,
    requestData,
    async (tx, replay) => {
      const existing = await tx.financeTransaction.findUnique({
        where: { intakeRequestId: input.requestId },
      });
      if (existing) return { result: existing, created: false };
      assertNewIdempotentRequest(replay);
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
      const type = input.type === "Credit" ? "CREDIT" : "DEBIT";
      await assertBalanceChange(
        tx,
        month,
        signedAmount(type, toPaisa(input.amountRupees)),
      );
      const transactionDate = new Date(input.date + "T00:00:00.000Z");
      const result = await tx.financeTransaction.create({
        data: {
          reference: await allocatePaymentReference(
            tx,
            transactionDate,
            transactionDate,
          ),
          intakeRequestId: input.requestId,
          monthId: month.id,
          date: transactionDate,
          type,
          category: input.category,
          description: input.description,
          amountPaisa: toPaisa(input.amountRupees),
          createdBy: actorId,
          updatedBy: actorId,
        },
      });
      await recordFinancialActivity(tx, {
        actorId,
        module: "finance",
        action: "created",
        entityId: result.id,
        reference: result.reference,
        details: { current: financeAuditView(result) },
      });
      return { result, created: true, resultId: result.id };
    },
    actorId,
  );
  return transactionView(transaction);
}

export async function updateFinanceTransaction(
  id: string,
  input: FinanceTransactionUpdate,
  actorId: string,
) {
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
      const type =
        input.type === undefined
          ? current.type
          : input.type === "Credit"
            ? "CREDIT"
            : "DEBIT";
      const amount =
        input.amountRupees === undefined
          ? current.amountPaisa
          : toPaisa(input.amountRupees);
      await assertBalanceChange(
        tx,
        current.month,
        signedAmount(type, amount) -
          signedAmount(current.type, current.amountPaisa),
      );
      const updated = await tx.financeTransaction.update({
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
      await recordFinancialActivity(tx, {
        actorId,
        module: "finance",
        action: "updated",
        entityId: id,
        reference: updated.reference,
        details: {
          previous: financeAuditView(current),
          current: financeAuditView(updated),
        },
      });
      return updated;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
  return transactionView(transaction);
}

export async function deleteFinanceTransaction(id: string, actorId: string) {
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
      await assertBalanceChange(
        tx,
        current.month,
        -signedAmount(current.type, current.amountPaisa),
      );
      await tx.financeTransaction.delete({ where: { id } });
      await recordFinancialActivity(tx, {
        actorId,
        module: "finance",
        action: "deleted",
        entityId: id,
        reference: current.reference,
        details: { previous: financeAuditView(current) },
      });
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}

export async function completeFinanceMonth(monthKey: string, actorId: string) {
  return prisma.$transaction(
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
      if (
        summary.closingBalancePaisa < 0 ||
        summary.closingBalancePaisa > MAX_BALANCE_PAISA
      )
        throw new ApiError(
          409,
          "Correct the open month balance before closing it.",
          "FINANCE_BALANCE_OUT_OF_RANGE",
        );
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
      await recordFinancialActivity(tx, {
        actorId,
        module: "finance",
        action: "month closed",
        entityId: month.month,
        details: {
          previous: { isClosed: false },
          current: {
            isClosed: true,
            closingBalanceRupees: toRupees(summary.closingBalancePaisa),
            nextMonth: nextMonth.month,
          },
        },
      });
      return { completedMonth: month.month, nextMonth: nextMonth.month };
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}
