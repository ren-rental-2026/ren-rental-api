import { prisma } from "../../lib/prisma.js";

type FinanceAccount = {
  minimumBalancePaisa: number;
  months: {
    month: string;
    openingBalancePaisa: number;
    closingBalancePaisa: number | null;
    isClosed: boolean;
    transactions: {
      date: Date;
      type: "CREDIT" | "DEBIT";
      amountPaisa: number;
    }[];
  }[];
};

export function dashboardFinance(account: FinanceAccount | null) {
  const months = [...(account?.months ?? [])].sort((a, b) =>
    a.month.localeCompare(b.month),
  );
  const active = months.find((month) => !month.isClosed);
  const selected = active ?? months.at(-1);
  const available = selected
    ? months.filter((month) => month.month <= selected.month)
    : [];
  const history = available.map((month) => {
    const totals = month.transactions.reduce(
      (sum, transaction) => {
        sum[transaction.type] += transaction.amountPaisa;
        return sum;
      },
      { CREDIT: 0, DEBIT: 0 },
    );
    return {
      month: month.month,
      credit: totals.CREDIT / 100,
      debit: totals.DEBIT / 100,
    };
  });
  const selectedTotals = history.find(
    (month) => month.month === selected?.month,
  );
  const balance = selected
    ? !active && selected.closingBalancePaisa != null
      ? selected.closingBalancePaisa / 100
      : selected.openingBalancePaisa / 100 +
        selectedTotals!.credit -
        selectedTotals!.debit
    : null;
  const transactions = available.flatMap((month) =>
    month.transactions.map((transaction) => ({
      date: transaction.date.toISOString().slice(0, 10),
      type: transaction.type === "CREDIT" ? "Credit" : "Debit",
      amountRupees: transaction.amountPaisa / 100,
    })),
  );
  return {
    selectedMonth: selected?.month ?? null,
    currentBalanceRupees: balance,
    history,
    transactions,
  };
}

export async function getDashboardOverview(now: Date) {
  const [
    vehicleCount,
    recentReservations,
    activeReservations,
    invoiceRows,
    account,
    transactionTotals,
    customers,
    owners,
  ] = await prisma.$transaction(
    [
      prisma.vehicle.count(),
      prisma.reservation.findMany({
        take: 5,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          reference: true,
          createdAt: true,
          status: true,
          totalAmountRupees: true,
          customerSnapshot: true,
          customer: { select: { fullName: true } },
        },
      }),
      prisma.reservation.findMany({
        where: {
          status: "CONFIRMED",
          pickupAt: { lte: now },
          returnAt: { gt: now },
        },
        orderBy: [{ pickupAt: "asc" }, { id: "asc" }],
        select: {
          vehicleId: true,
          returnAt: true,
          customerSnapshot: true,
          customer: { select: { fullName: true } },
          vehicle: {
            select: {
              id: true,
              make: true,
              model: true,
              variant: true,
              modelYear: true,
              registrationNumber: true,
            },
          },
        },
      }),
      prisma.invoice.findMany({
        take: 5,
        orderBy: [{ issuedAt: "desc" }, { id: "desc" }],
        select: {
          reference: true,
          status: true,
          issuedAt: true,
          totalRupees: true,
        },
      }),
      prisma.financeAccount.findUnique({
        where: { id: "primary" },
        select: {
          minimumBalancePaisa: true,
          months: {
            select: {
              id: true,
              month: true,
              openingBalancePaisa: true,
              closingBalancePaisa: true,
              isClosed: true,
            },
          },
        },
      }),
      prisma.financeTransaction.groupBy({
        by: ["monthId", "date", "type"],
        orderBy: { date: "asc" },
        where: { month: { accountId: "primary" } },
        _sum: { amountPaisa: true },
      }),
      prisma.pendingMoneyEntry.aggregate({
        where: { status: "PENDING", deletedAt: null, partyType: "CUSTOMER" },
        _sum: { amountRupees: true },
      }),
      prisma.pendingMoneyEntry.aggregate({
        where: { status: "PENDING", deletedAt: null, partyType: "OWNER" },
        _sum: { amountRupees: true },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  const customerAmount = customers._sum.amountRupees ?? 0;
  const ownerAmount = owners._sum.amountRupees ?? 0;
  const snapshotName = (snapshot: unknown, fallback: string) =>
    snapshot &&
    typeof snapshot === "object" &&
    "fullName" in snapshot &&
    typeof snapshot.fullName === "string"
      ? snapshot.fullName
      : fallback;
  const finance = dashboardFinance(
    account
      ? {
          ...account,
          months: account.months.map((month) => ({
            ...month,
            transactions: transactionTotals
              .filter((total) => total.monthId === month.id)
              .map((total) => ({
                date: total.date,
                type: total.type,
                amountPaisa: total._sum?.amountPaisa ?? 0,
              })),
          })),
        }
      : null,
  );
  return {
    vehicleCount,
    rentedCount: new Set(
      activeReservations.map((reservation) => reservation.vehicleId),
    ).size,
    currentRental: activeReservations[0]
      ? {
          vehicle: activeReservations[0].vehicle,
          returnAt: activeReservations[0].returnAt,
          customerName: snapshotName(
            activeReservations[0].customerSnapshot,
            activeReservations[0].customer.fullName,
          ),
        }
      : null,
    recentReservations: recentReservations.map((reservation) => ({
      reservationId: reservation.reference,
      createdAt: reservation.createdAt,
      status: reservation.status,
      customerSnapshot: {
        fullName: snapshotName(
          reservation.customerSnapshot,
          reservation.customer.fullName,
        ),
      },
      pricing: { totalAmountInRupees: reservation.totalAmountRupees },
    })),
    invoices: invoiceRows.map((invoice) => ({
      invoiceId: invoice.reference,
      status: invoice.status,
      issuedAt: invoice.issuedAt,
      totalAmountInRupees: invoice.totalRupees,
    })),
    finance: {
      selectedMonth: finance.selectedMonth,
      currentBalanceRupees: finance.currentBalanceRupees,
    },
    history: finance.history,
    transactions: finance.transactions,
    pending: {
      summary: {
        customerAmount,
        ownerAmount,
        pendingAmount: customerAmount + ownerAmount,
      },
    },
  };
}
