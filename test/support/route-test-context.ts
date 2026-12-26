/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { beforeEach, vi } from "vitest";
import type { RequestHandler } from "express";
const mocks = vi.hoisted(() => {
  const model = () =>
    Object.fromEntries(
      [
        "findUnique",
        "findUniqueOrThrow",
        "findFirst",
        "findMany",
        "count",
        "aggregate",
        "groupBy",
        "create",
        "upsert",
        "update",
        "updateMany",
        "delete",
      ].map((method) => [method, vi.fn()]),
    );
  return {
    actorId: "staff" as string | undefined,
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    adminActivity: model(),
    idempotencyRecord: model(),
    reservation: model(),
    invoice: model(),
    customer: model(),
    vehicle: model(),
    invoicePayment: model(),
    intakeDraft: model(),
    customerInquiry: model(),
    financeAccount: model(),
    financeMonth: model(),
    financeTransaction: model(),
    pendingMoneyEntry: model(),
    pendingMoneyAudit: model(),
    adminThemePreference: model(),
  };
});
vi.mock("../../src/lib/prisma.js", () => ({
  prisma: mocks,
  databaseRequestContext: (_req, _res, next) => next(),
}));
vi.mock("../../src/middleware/access.js", () => ({
  requireAccess: ((_req, res, next) => {
    res.locals.actorId = mocks.actorId;
    res.locals.actorRole = "staff";
    res.locals.permissions = [
      "admin:read",
      "dashboard:read",
      "reservations:read",
      "reservations:write",
      "fleet:read",
      "fleet:write",
      "billing:read",
      "billing:write",
      "finance:read",
      "finance:write",
      "settings:read",
      "settings:write",
      "activity:read",
      "customers:read",
      "customers:write",
      "drafts:read",
      "drafts:write",
    ];
    next();
  }) satisfies RequestHandler,
  requirePermission: () =>
    ((_req, _res, next) => next()) satisfies RequestHandler,
  requirePermissionForMethod: () =>
    ((_req, _res, next) => next()) satisfies RequestHandler,
}));
export const db = mocks;
export const { app } = await import("../../src/app.js");
export const id = "11111111-1111-4111-8111-111111111111",
  key = "22222222-2222-4222-8222-222222222222";
export const rental = {
  pickupAt: "2027-01-01T00:00:00Z",
  returnAt: "2027-01-02T00:00:00Z",
  billingScheme: "PACKAGE",
  packageAmountRupees: 1000,
  paymentMethod: "CASH",
};
export const booking = {
  ...rental,
  id,
  reference: "RR-1",
  customerId: id,
  vehicleId: key,
  terrain: "highway",
  plannedDistanceKm: 100,
  pickupLocation: "Komarapalayam",
  destination: "Salem",
  advancePaidRupees: 0,
  securityDepositRupees: 0,
  dispatchChecks: [],
  currency: "INR",
  status: "CONFIRMED",
  pickupAt: new Date(rental.pickupAt),
  returnAt: new Date(rental.returnAt),
  updatedAt: new Date(),
  customer: { fullName: "Person", phoneNumber: "9876543210", email: null },
  vehicle: { id: key },
};
export const billedRental = {
  ...rental,
  createdBy: "9432",
  referredBy: "booked-from-web",
};
export const invoiceBody = {
  reservationId: id,
  subtotalRupees: 1000,
  lineItems: [{ description: "Rental", quantity: 1, unitAmountRupees: 1000 }],
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.actorId = "staff";
  db.$transaction.mockImplementation(async (work) =>
    typeof work === "function" ? work(db) : Promise.all(work),
  );
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    if (sql.includes("lastNumber") || sql.includes("BusinessReference"))
      return [{ lastNumber: 1 }];
    if (sql.includes("FinanceTransaction")) {
      if (sql.includes("count(*)")) return [{ count: 0n }];
      return [];
    }
    if (sql.includes("PendingMoneyEntry")) {
      if (sql.includes("COUNT(*)")) return [{ total: 0n }];
      return [];
    }
    return [{ lastNumber: 1 }];
  });
  db.$executeRaw.mockResolvedValue(1);
  for (const name of [
    "adminActivity",
    "idempotencyRecord",
    "reservation",
    "invoice",
    "customer",
    "vehicle",
    "invoicePayment",
    "intakeDraft",
    "customerInquiry",
    "financeAccount",
    "financeMonth",
    "financeTransaction",
    "pendingMoneyEntry",
  ] as const) {
    db[name].findMany.mockResolvedValue([]);
    db[name].groupBy.mockResolvedValue([]);
    db[name].count.mockResolvedValue(0);
    db[name].findUnique.mockResolvedValue(null);
    db[name].findFirst.mockResolvedValue(null);
    db[name].create.mockImplementation(async ({ data }) => ({ id, ...data }));
    db[name].upsert.mockImplementation(async ({ create }) => ({
      id,
      ...create,
    }));
    db[name].update.mockImplementation(async ({ data }) => ({ id, ...data }));
    db[name].updateMany.mockResolvedValue({ count: 1 });
    db[name].aggregate.mockResolvedValue({
      _sum: {
        totalRupees: null,
        amountRupees: null,
        securityDepositRupees: null,
      },
      _count: 0,
    });
  }
  db.reservation.findUnique.mockResolvedValue(booking);
  db.vehicle.findUnique.mockResolvedValue({ active: true });
  db.invoice.findUnique.mockImplementation(async ({ where }) => {
    if (where.intakeRequestId) return null;
    return {
      id,
      status: "PENDING",
      dueAt: null,
      totalRupees: 1000,
      payments: [],
      reservation: { pickupAt: booking.pickupAt },
    };
  });
});

export function setRouteTestActorId(actorId: string | undefined) {
  mocks.actorId = actorId;
}

export const financeTransaction = {
  id,
  reference: "PAY-11122026-11122026-01",
  date: new Date("2026-12-02T00:00:00.000Z"),
  type: "CREDIT" as const,
  category: "Rent",
  description: "Customer rent",
  amountPaisa: 250000,
  monthId: id,
  month: { id, month: "2026-12", isClosed: false },
};
export const financeMonth = {
  id,
  month: "2026-12",
  openingBalancePaisa: 500000,
  closingBalancePaisa: null,
  isClosed: false,
  transactions: [financeTransaction],
};
export const financeAccount = {
  holderName: "Staff",
  bankName: "IOB",
  accountLabel: "Primary",
  minimumBalancePaisa: 51000,
  months: [financeMonth],
};

export function seedFinance(months = [financeMonth]) {
  db.financeAccount.findUnique.mockResolvedValue({
    ...financeAccount,
    months,
  });
  db.financeMonth.findUnique.mockResolvedValue(financeMonth);
  db.financeMonth.findFirst.mockResolvedValue(financeMonth);
  db.financeMonth.create.mockImplementation(async ({ data }) => ({
    ...financeMonth,
    ...data,
  }));
  db.financeMonth.update.mockImplementation(async ({ data }) => ({
    ...financeMonth,
    ...data,
  }));
  db.financeTransaction.groupBy.mockImplementation(async () =>
    months.flatMap((month) =>
      month.transactions.map((t) => ({
        monthId: month.id,
        type: t.type,
        _sum: { amountPaisa: t.amountPaisa },
      })),
    ),
  );
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    if (sql.includes("FinanceTransaction")) {
      if (sql.includes("count(*)"))
        return [{ count: BigInt(months[0]?.transactions.length ?? 0) }];
      const values = Array.isArray(query) ? [] : (query?.values ?? []);
      const selected =
        months.find((month) => values.includes(month.id)) ??
        months.find((month) => !month.isClosed) ??
        months[0];
      return selected?.transactions ?? [];
    }
    if (sql.includes("PendingMoneyEntry")) {
      if (sql.includes("COUNT(*)")) return [{ total: 0n }];
      return [];
    }
    return [{ lastNumber: 1 }];
  });
  db.financeTransaction.findUnique.mockResolvedValue(null);
  db.financeTransaction.create.mockImplementation(async ({ data }) => ({
    ...financeTransaction,
    ...data,
  }));
  db.financeTransaction.update.mockImplementation(async ({ data }) => ({
    ...financeTransaction,
    ...data,
  }));
}
