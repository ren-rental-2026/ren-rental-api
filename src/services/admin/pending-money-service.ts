import { prisma } from "../../lib/prisma.js";
import { ApiError } from "../../middleware/errors.js";

type ListInput = {
  month?: string;
  partyType?: "CUSTOMER" | "OWNER";
  status?: "PENDING" | "PAID";
  search?: string;
  page: number;
  pageSize: number;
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
  const baseWhere = dateFilter ? { pendingSince: dateFilter } : {};
  const entries = await prisma.pendingMoneyEntry.findMany({
    where: baseWhere,
    orderBy: [{ pendingSince: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });
  const pending = entries.filter((entry) => entry.status === "PENDING");
  const paid = entries.filter((entry) => entry.status === "PAID");
  const byParty = (type: "CUSTOMER" | "OWNER") =>
    pending.filter((entry) => entry.partyType === type);
  const sum = (rows: typeof pending) =>
    rows.reduce((total, entry) => total + entry.amountRupees, 0);
  const search = input.search?.toLocaleLowerCase();
  const filtered = entries.filter((entry) => {
    if (input.partyType && entry.partyType !== input.partyType) return false;
    if (input.status && entry.status !== input.status) return false;
    return (
      !search ||
      `${entry.name} ${entry.details}`.toLocaleLowerCase().includes(search)
    );
  });
  const start = (input.page - 1) * input.pageSize;
  return {
    data: filtered.slice(start, start + input.pageSize).map(entryView),
    pagination: {
      page: input.page,
      pageSize: input.pageSize,
      total: filtered.length,
      pageCount: Math.max(1, Math.ceil(filtered.length / input.pageSize)),
    },
    counts: {
      all: entries.length,
      customer: entries.filter((entry) => entry.partyType === "CUSTOMER")
        .length,
      owner: entries.filter((entry) => entry.partyType === "OWNER").length,
      pending: pending.length,
      paid: entries.filter((entry) => entry.status === "PAID").length,
    },
    summary: {
      pendingAmount: sum(pending),
      pendingCount: pending.length,
      customerAmount: sum(byParty("CUSTOMER")),
      customerCount: byParty("CUSTOMER").length,
      ownerAmount: sum(byParty("OWNER")),
      ownerCount: byParty("OWNER").length,
      paidAmount: sum(paid),
      paidCount: paid.length,
    },
    months: [
      ...new Set(
        entries.map((entry) => entry.pendingSince.toISOString().slice(0, 7)),
      ),
    ]
      .sort()
      .reverse(),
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
) {
  const entry = await prisma.pendingMoneyEntry.create({
    data: {
      ...input,
      pendingSince: new Date(`${input.pendingSince}T00:00:00.000Z`),
      status: "PENDING",
      recordedBy: actorId,
    },
  });
  return entryView(entry);
}

export async function markPendingMoneyPaid(id: string, actorId: string) {
  const changed = await prisma.pendingMoneyEntry.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "PAID", paidAt: new Date(), paidBy: actorId },
  });
  const entry = await prisma.pendingMoneyEntry.findUnique({ where: { id } });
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
  return entryView(entry);
}
