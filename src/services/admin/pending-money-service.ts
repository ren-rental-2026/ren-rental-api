import {
  idempotentTransaction,
  assertNewIdempotentRequest,
} from "../../lib/admin/idempotency.js";
import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { ApiError } from "../../middleware/errors.js";
import { recordFinancialActivity } from "./financial-activity.js";

type ListInput = {
  month?: string;
  partyType?: "CUSTOMER" | "OWNER";
  status?: "PENDING" | "PAID";
  search?: string;
  page?: number;
  pageSize?: number;
};

function entryView(entry: {
  id: string;
  name: string;
  partyType: "CUSTOMER" | "OWNER";
  pendingSince: Date;
  details: string;
  amountRupees: number;
  status: "PENDING" | "PAID";
  paidAt: Date | null;
}) {
  return {
    id: entry.id,
    name: entry.name,
    partyType: entry.partyType === "CUSTOMER" ? "Customer" : "Owner",
    pendingSince: entry.pendingSince.toISOString().slice(0, 10),
    details: entry.details,
    amount: entry.amountRupees,
    status: entry.status === "PENDING" ? "Pending" : "Paid",
    paidAt: entry.paidAt?.toISOString() ?? null,
  };
}

export async function listPendingMoney(input: ListInput) {
  const dateFilter = input.month
    ? (() => {
        const [year, month] = input.month!.split("-").map(Number);
        return {
          gte: new Date(Date.UTC(year!, month! - 1, 1)),
          lt: new Date(Date.UTC(year!, month!, 1)),
        };
      })()
    : undefined;
  const baseWhere = {
    deletedAt: null,
    ...(dateFilter ? { pendingSince: dateFilter } : {}),
  };
  const isPaginated = input.page !== undefined || input.pageSize !== undefined;
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  // Retain the combined name/details search, including phrases spanning both fields.
  const search = input.search?.replace(/[\\%_]/g, "\\$&");
  const base = Prisma.sql`"deletedAt" IS NULL ${dateFilter ? Prisma.sql`AND "pendingSince" >= ${dateFilter.gte.toISOString().slice(0, 10)}::date AND "pendingSince" < ${dateFilter.lt.toISOString().slice(0, 10)}::date` : Prisma.empty}`;
  const filtered = Prisma.sql`${base}
    ${input.partyType ? Prisma.sql`AND "partyType" = ${input.partyType}::"ResponsibleParty"` : Prisma.empty}
    ${input.status ? Prisma.sql`AND "status" = ${input.status}::"PendingMoneyStatus"` : Prisma.empty}
    ${search ? Prisma.sql`AND ("name" || ' ' || "details") ILIKE ${"%" + search + "%"}` : Prisma.empty}`;
  const [rows, [filteredCount], groups, monthRows] = await prisma.$transaction(
    [
      prisma.$queryRaw<Parameters<typeof entryView>[0][]>(Prisma.sql`
      SELECT "id", "name", "partyType", "pendingSince", "details", "amountRupees", "status", "paidAt"
      FROM "PendingMoneyEntry" WHERE ${filtered}
      ORDER BY "pendingSince" DESC, "createdAt" DESC, "id" DESC
      ${isPaginated ? Prisma.sql`LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}` : Prisma.empty}`),
      prisma.$queryRaw<
        [{ total: bigint }]
      >`SELECT COUNT(*) AS "total" FROM "PendingMoneyEntry" WHERE ${filtered}`,
      prisma.pendingMoneyEntry.groupBy({
        by: ["partyType", "status"],
        where: baseWhere,
        _count: { _all: true },
        _sum: { amountRupees: true },
      }),
      prisma.$queryRaw<
        { month: string }[]
      >`SELECT DISTINCT to_char("pendingSince", 'YYYY-MM') AS "month" FROM "PendingMoneyEntry" WHERE ${base} ORDER BY "month" DESC`,
    ],
    { isolationLevel: "RepeatableRead" },
  );
  const counts = { all: 0, customer: 0, owner: 0, pending: 0, paid: 0 };
  const summary = {
    pendingAmount: 0,
    pendingCount: 0,
    customerAmount: 0,
    customerCount: 0,
    ownerAmount: 0,
    ownerCount: 0,
    paidAmount: 0,
    paidCount: 0,
  };
  for (const group of groups) {
    const count = group._count._all;
    const amount = group._sum.amountRupees ?? 0;
    const party = group.partyType === "CUSTOMER" ? "customer" : "owner";
    const status = group.status === "PENDING" ? "pending" : "paid";
    counts.all += count;
    counts[party] += count;
    counts[status] += count;
    summary[`${status}Count`] += count;
    summary[`${status}Amount`] += amount;
    if (status === "pending") {
      summary[`${party}Count`] += count;
      summary[`${party}Amount`] += amount;
    }
  }
  const total = Number(filteredCount.total);
  return {
    data: rows.map(entryView),
    counts,
    summary,
    months: monthRows.map(({ month }) => month),
    pagination: {
      page,
      pageSize: isPaginated ? pageSize : total,
      total,
      totalPages: isPaginated ? Math.ceil(total / pageSize) : 1,
    },
  };
}

export async function createPendingMoneyEntry(
  input: {
    name: string;
    partyType: "CUSTOMER" | "OWNER";
    pendingSince: string;
    details: string;
    amountRupees: number;
  },
  actorId: string,
  requestId?: string,
) {
  const create = async (
    tx: import("../../generated/prisma/client.js").Prisma.TransactionClient,
    replay: boolean,
    resultId: string | null,
  ) => {
    if (replay) {
      const result = resultId
        ? await tx.pendingMoneyEntry.findUnique({ where: { id: resultId } })
        : null;
      assertNewIdempotentRequest(!result || Boolean(result.deletedAt));
      return { result: result!, created: false };
    }
    const result = await tx.pendingMoneyEntry.create({
      data: {
        ...input,
        pendingSince: new Date(input.pendingSince + "T00:00:00.000Z"),
        status: "PENDING",
        recordedBy: actorId,
      },
    });
    await recordFinancialActivity(tx, {
      actorId,
      module: "finance",
      action: "pending entry created",
      entityId: result.id,
      details: { current: pendingAuditView(result) },
    });
    return { result, created: true, resultId: result.id };
  };
  const entry = requestId
    ? await idempotentTransaction(
        "pending-money-create",
        requestId,
        input,
        create,
        actorId,
      )
    : (await prisma.$transaction((tx) => create(tx, false, null))).result;
  return entryView(entry);
}

export async function markPendingMoneyPaid(id: string, actorId: string) {
  return prisma.$transaction(
    async (tx) => {
      const previous = await tx.pendingMoneyEntry.findFirst({
        where: { id, deletedAt: null },
      });
      const changed = await tx.pendingMoneyEntry.updateMany({
        where: { id, status: "PENDING", deletedAt: null },
        data: { status: "PAID", paidAt: new Date(), paidBy: actorId },
      });
      const entry = await tx.pendingMoneyEntry.findFirst({
        where: { id, deletedAt: null },
      });
      if (!entry)
        throw new ApiError(
          404,
          "Pending entry was not found.",
          "PENDING_ENTRY_NOT_FOUND",
        );
      // Repeated clicks are safe and return the already-paid record.
      if (changed.count === 0 && entry.status !== "PAID")
        throw new ApiError(
          409,
          "Pending entry could not be marked paid.",
          "PENDING_ENTRY_CONFLICT",
        );
      if (changed.count)
        await recordFinancialActivity(tx, {
          actorId,
          module: "finance",
          action: "marked paid",
          entityId: id,
          details: {
            previous: previous ? pendingAuditView(previous) : null,
            current: pendingAuditView(entry),
          },
        });
      return entryView(entry);
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}

function pendingAuditView(entry: { amountRupees: number; status: string }) {
  return { amountRupees: entry.amountRupees, status: entry.status };
}

type PendingInput = {
  name: string;
  partyType: "CUSTOMER" | "OWNER";
  pendingSince: string;
  details: string;
  amountRupees: number;
};

export async function changePendingMoney(
  id: string,
  actorId: string,
  input?: PendingInput,
) {
  return prisma.$transaction(
    async (tx) => {
      const previous = await tx.pendingMoneyEntry.findFirst({
        where: { id, deletedAt: null },
      });
      if (!previous)
        throw new ApiError(
          404,
          "Pending entry was not found.",
          "PENDING_ENTRY_NOT_FOUND",
        );
      if (previous.status !== "PENDING")
        throw new ApiError(
          409,
          "Paid entries cannot be changed.",
          "PENDING_ENTRY_CONFLICT",
        );
      const changed = await tx.pendingMoneyEntry.updateMany({
        where: {
          id,
          status: "PENDING",
          deletedAt: null,
          updatedAt: previous.updatedAt,
        },
        data: input
          ? {
              ...input,
              pendingSince: new Date(input.pendingSince + "T00:00:00.000Z"),
            }
          : { deletedAt: new Date(), deletedBy: actorId },
      });
      if (changed.count !== 1)
        throw new ApiError(
          409,
          "Entry changed. Refresh and try again.",
          "PENDING_ENTRY_CONFLICT",
        );
      const before = entryView(previous);
      const after = input
        ? {
            ...before,
            name: input.name,
            partyType: input.partyType === "CUSTOMER" ? "Customer" : "Owner",
            pendingSince: input.pendingSince,
            details: input.details,
            amount: input.amountRupees,
          }
        : null;
      await tx.pendingMoneyAudit.create({
        data: {
          entryId: id,
          actorId,
          action: input ? "EDIT" : "DELETE",
          before,
          ...(after ? { after } : {}),
        },
      });
      await recordFinancialActivity(tx, {
        actorId,
        module: "finance",
        action: input ? "pending entry updated" : "pending entry deleted",
        entityId: id,
        details: {
          previous: pendingAuditView(previous),
          current: input
            ? {
                ...pendingAuditView(previous),
                amountRupees: input.amountRupees,
              }
            : null,
        },
      });
      return after;
    },
    { isolationLevel: "Serializable", timeout: 10_000 },
  );
}
