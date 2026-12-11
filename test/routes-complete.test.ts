/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import type { RequestHandler } from "express";
const db = vi.hoisted(() => {
  const model = () =>
    Object.fromEntries(
      [
        "findUnique",
        "findFirst",
        "findMany",
        "count",
        "aggregate",
        "create",
        "upsert",
        "update",
        "delete",
      ].map((method) => [method, vi.fn()]),
    );
  return {
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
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
  };
});
vi.mock("../src/lib/prisma.js", () => ({
  prisma: db,
  databaseRequestContext: (_req, _res, next) => next(),
}));
vi.mock("../src/middleware/access.js", () => ({
  requireAccess: ((_req, res, next) => {
    res.locals.actorId = "staff";
    next();
  }) satisfies RequestHandler,
}));
import { app } from "../src/app.js";
const id = "11111111-1111-4111-8111-111111111111",
  key = "22222222-2222-4222-8222-222222222222";
const rental = {
  pickupAt: "2027-01-01T00:00:00Z",
  returnAt: "2027-01-02T00:00:00Z",
  billingScheme: "PACKAGE",
  packageAmountRupees: 1000,
  paymentMethod: "CASH",
};
const booking = {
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
const billedRental = {
  ...rental,
  createdBy: "9432",
  referredBy: "booked-from-web",
};
const invoiceBody = {
  reservationId: id,
  subtotalRupees: 1000,
  lineItems: [{ description: "Rental", quantity: 1, unitAmountRupees: 1000 }],
};
beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (work) =>
    typeof work === "function" ? work(db) : Promise.all(work),
  );
  db.$queryRaw.mockResolvedValue([{ lastNumber: 1 }]);
  for (const name of [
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
  ] as const) {
    db[name].findMany.mockResolvedValue([]);
    db[name].count.mockResolvedValue(0);
    db[name].findUnique.mockResolvedValue(null);
    db[name].findFirst.mockResolvedValue(null);
    db[name].create.mockImplementation(async ({ data }) => ({ id, ...data }));
    db[name].upsert.mockImplementation(async ({ create }) => ({
      id,
      ...create,
    }));
    db[name].update.mockImplementation(async ({ data }) => ({ id, ...data }));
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

const financeTransaction = {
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
const financeMonth = {
  id,
  month: "2026-12",
  openingBalancePaisa: 500000,
  closingBalancePaisa: null,
  isClosed: false,
  transactions: [financeTransaction],
};
const financeAccount = {
  holderName: "Staff",
  bankName: "IOB",
  accountLabel: "Primary",
  minimumBalancePaisa: 51000,
  months: [financeMonth],
};

function seedFinance(months = [financeMonth]) {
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

it("reads initialized finance ledgers, closed months and validation errors", async () => {
  seedFinance();
  const active = await request(app).get("/api/v1/finance");
  expect(active.status).toBe(200);
  expect(active.body.data).toMatchObject({
    selectedMonth: "2026-12",
    activeMonth: "2026-12",
    currentBalanceRupees: 7500,
    availableBalanceRupees: 6990,
    summary: {
      totalCreditRupees: 2500,
      totalDebitRupees: 0,
      closingBalanceRupees: 7500,
    },
  });
  expect(active.body.data.transactions[0]).toMatchObject({
    date: "2026-12-02",
    type: "Credit",
    usage: "Customer rent",
  });
  expect((await request(app).get("/api/v1/finance?month=broken")).status).toBe(
    400,
  );

  const closed = {
    ...financeMonth,
    id: key,
    month: "2026-11",
    isClosed: true,
    closingBalancePaisa: 450000,
    transactions: [],
  };
  seedFinance([closed, financeMonth]);
  const history = await request(app).get("/api/v1/finance?month=2026-11");
  expect(history.body.data).toMatchObject({
    currentBalanceRupees: 7500,
    lastMonthClosingBalanceRupees: 5000,
    summary: { closingBalanceRupees: 4500 },
    canCompleteMonth: false,
  });

  seedFinance([]);
  expect((await request(app).get("/api/v1/finance")).status).toBe(404);
  seedFinance([
    financeMonth,
    { ...financeMonth, id: key, month: "2027-01", transactions: [] },
  ]);
  expect((await request(app).get("/api/v1/finance?month=2026-10")).status).toBe(
    404,
  );
  expect((await request(app).get("/api/v1/finance?month=2027-01")).status).toBe(
    409,
  );
  seedFinance([
    { ...financeMonth, isClosed: true, closingBalancePaisa: 750000 },
  ]);
  const noActive = await request(app).get("/api/v1/finance");
  expect(noActive.body.data).toMatchObject({
    activeMonth: null,
    currentBalanceRupees: 7500,
  });
  seedFinance([
    {
      ...financeMonth,
      isClosed: true,
      closingBalancePaisa: null,
      transactions: [],
    },
  ]);
  db.financeAccount.findUnique.mockImplementation(async () => ({
    ...financeAccount,
    minimumBalancePaisa: 600000,
    months: [
      {
        ...financeMonth,
        isClosed: true,
        closingBalancePaisa: null,
        transactions: [],
      },
    ],
  }));
  const derivedClosed = await request(app).get("/api/v1/finance");
  expect(derivedClosed.body.data).toMatchObject({
    currentBalanceRupees: 5000,
    availableBalanceRupees: 0,
  });
});

it("creates finance transactions idempotently and rejects invalid or inactive writes", async () => {
  seedFinance();
  const payload = {
    requestId: "33333333-3333-4333-8333-333333333333",
    month: "2026-12",
    date: "2026-12-15",
    type: "Debit",
    category: "Fuel",
    description: "Fuel purchase",
    amountRupees: 125.5,
  };
  expect(
    (
      await request(app)
        .post("/api/v1/finance/transactions")
        .send({ ...payload, date: "2026-02-30" })
    ).status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .post("/api/v1/finance/transactions")
        .send({ ...payload, date: "2026-11-15" })
    ).status,
  ).toBe(422);
  expect(
    (
      await request(app)
        .post("/api/v1/finance/transactions")
        .send({ ...payload, amountRupees: 0.001 })
    ).status,
  ).toBe(400);

  const created = await request(app)
    .post("/api/v1/finance/transactions")
    .send(payload);
  expect(created.status).toBe(201);
  expect(created.body.data).toMatchObject({
    type: "Debit",
    category: "Fuel",
    usage: "Fuel purchase",
    amountRupees: 125.5,
  });
  expect(db.financeTransaction.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ type: "DEBIT", amountPaisa: 12550 }),
    }),
  );

  db.financeTransaction.findUnique.mockResolvedValue(financeTransaction);
  const repeated = await request(app)
    .post("/api/v1/finance/transactions")
    .send(payload);
  expect(repeated.status).toBe(201);
  expect(repeated.body.data.id).toBe(id);

  db.financeTransaction.findUnique.mockResolvedValue(null);
  const credit = await request(app)
    .post("/api/v1/finance/transactions")
    .send({
      ...payload,
      requestId: "44444444-4444-4444-8444-444444444444",
      type: "Credit",
    });
  expect(credit.status).toBe(201);
  expect(db.financeTransaction.create).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ type: "CREDIT" }),
    }),
  );

  db.financeTransaction.findUnique.mockResolvedValue(null);
  db.financeMonth.findUnique.mockResolvedValue(null);
  expect(
    (await request(app).post("/api/v1/finance/transactions").send(payload))
      .status,
  ).toBe(409);
  db.financeMonth.findUnique.mockResolvedValue({
    ...financeMonth,
    isClosed: true,
  });
  db.financeMonth.findFirst.mockResolvedValue(financeMonth);
  expect(
    (await request(app).post("/api/v1/finance/transactions").send(payload))
      .status,
  ).toBe(409);
  db.financeMonth.findUnique.mockResolvedValue(financeMonth);
  db.$queryRaw.mockResolvedValue([]);
  expect(
    (await request(app).post("/api/v1/finance/transactions").send(payload))
      .status,
  ).toBe(500);
});

it("updates only transactions in the active month and completes the month", async () => {
  seedFinance();
  const endpoint = `/api/v1/finance/transactions/${id}`;
  expect(
    (
      await request(app)
        .patch("/api/v1/finance/transactions/nope")
        .send({ category: "X" })
    ).status,
  ).toBe(400);
  expect((await request(app).patch(endpoint).send({})).status).toBe(400);

  db.financeTransaction.findUnique.mockResolvedValue(null);
  expect(
    (await request(app).patch(endpoint).send({ description: "Changed" }))
      .status,
  ).toBe(404);
  db.financeTransaction.findUnique.mockResolvedValue({
    ...financeTransaction,
    month: { ...financeMonth, isClosed: true },
  });
  expect(
    (await request(app).patch(endpoint).send({ description: "Changed" }))
      .status,
  ).toBe(409);
  db.financeTransaction.findUnique.mockResolvedValue(financeTransaction);
  expect(
    (await request(app).patch(endpoint).send({ date: "2026-11-15" })).status,
  ).toBe(422);
  const updated = await request(app).patch(endpoint).send({
    type: "Debit",
    category: "Fuel",
    description: "  Fuel  ",
    amountRupees: 10,
  });
  expect(updated.status).toBe(200);
  expect(updated.body.data).toMatchObject({
    type: "Debit",
    usage: "Fuel",
    amountRupees: 10,
  });
  const editedCredit = await request(app)
    .patch(endpoint)
    .send({ date: "2026-12-20", type: "Credit" });
  expect(editedCredit.status).toBe(200);
  expect(db.financeTransaction.update).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        date: new Date("2026-12-20T00:00:00.000Z"),
        type: "CREDIT",
      }),
    }),
  );

  expect(
    (
      await request(app)
        .post("/api/v1/finance/months/invalid/complete")
        .send({})
    ).status,
  ).toBe(400);
  db.financeMonth.findFirst.mockResolvedValue(null);
  expect(
    (
      await request(app)
        .post("/api/v1/finance/months/2026-12/complete")
        .send({})
    ).status,
  ).toBe(409);
  db.financeMonth.findFirst.mockResolvedValue({
    ...financeMonth,
    isClosed: true,
  });
  expect(
    (
      await request(app)
        .post("/api/v1/finance/months/2026-12/complete")
        .send({})
    ).status,
  ).toBe(409);
  db.financeMonth.findFirst.mockResolvedValue(financeMonth);
  const completed = await request(app)
    .post("/api/v1/finance/months/2026-12/complete")
    .send({});
  expect(completed.status).toBe(200);
  expect(completed.body.data).toEqual({
    completedMonth: "2026-12",
    nextMonth: "2027-01",
  });
  expect(db.financeMonth.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        isClosed: true,
        closingBalancePaisa: 750000,
      }),
    }),
  );
});

it("deletes finance transactions only from the active open month", async () => {
  seedFinance();
  app.set("trust proxy", true);
  const endpoint = `/api/v1/finance/transactions/${id}`;
  const deleteRequest = () =>
    request(app).delete(endpoint).set("X-Forwarded-For", "198.51.100.17");

  expect(
    (
      await request(app)
        .delete("/api/v1/finance/transactions/nope")
        .set("X-Forwarded-For", "198.51.100.17")
    ).status,
  ).toBe(400);

  db.financeTransaction.findUnique.mockResolvedValue(null);
  expect((await deleteRequest()).status).toBe(404);
  expect(db.financeTransaction.delete).not.toHaveBeenCalled();

  db.financeTransaction.findUnique.mockResolvedValue({
    ...financeTransaction,
    month: { ...financeMonth, isClosed: true },
  });
  expect((await deleteRequest()).status).toBe(409);
  expect(db.financeTransaction.delete).not.toHaveBeenCalled();

  db.financeTransaction.findUnique.mockResolvedValue(financeTransaction);
  db.financeMonth.findFirst.mockResolvedValue(null);
  expect((await deleteRequest()).status).toBe(409);

  db.financeMonth.findFirst.mockResolvedValue({ ...financeMonth, id: key });
  expect((await deleteRequest()).status).toBe(409);
  expect(db.financeTransaction.delete).not.toHaveBeenCalled();

  db.financeMonth.findFirst.mockResolvedValue(financeMonth);
  const deleted = await deleteRequest();
  expect(deleted.status).toBe(204);
  expect(deleted.text).toBe("");
  expect(db.financeTransaction.delete).toHaveBeenCalledWith({ where: { id } });
});

it.each(["customers", "vehicles", "reservations", "invoices", "drafts"])(
  "lists %s with pagination",
  async (route) => {
    const response = await request(app).get("/api/v1/" + route);
    expect(response.status).toBe(200);
    expect(response.body.pagination.total).toBe(0);
  },
);
it("lists active fleet vehicles with availability derived from active trips", async () => {
  db.vehicle.findMany.mockResolvedValue([
    {
      id,
      make: "Renault",
      model: "Triber",
      _count: { reservations: 1 },
      reservations: [{ dailyRateRupees: 2500 }],
    },
    {
      id: key,
      make: "Tata",
      model: "Punch",
      _count: { reservations: 0 },
      reservations: [],
    },
  ]);
  db.vehicle.count.mockResolvedValue(2);
  const response = await request(app).get("/api/v1/vehicles");
  expect(response.status).toBe(200);
  expect(response.body.data).toEqual([
    {
      id,
      make: "Renault",
      model: "Triber",
      availability: "ON_RENT",
      dailyRateRupees: 2500,
    },
    {
      id: key,
      make: "Tata",
      model: "Punch",
      availability: "AVAILABLE",
      dailyRateRupees: null,
    },
  ]);
  expect(response.body.pagination.total).toBe(2);
  expect(db.vehicle.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { active: true },
      include: {
        _count: {
          select: {
            reservations: {
              where: {
                status: "CONFIRMED",
                pickupAt: { lte: expect.any(Date) },
                returnAt: { gt: expect.any(Date) },
              },
            },
          },
        },
        reservations: {
          where: {
            billingScheme: "DAY",
            status: { in: ["CONFIRMED", "COMPLETED"] },
            dailyRateRupees: { not: null },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { dailyRateRupees: true },
        },
      },
    }),
  );
});
it("paginates the vehicle collection only when pagination is requested", async () => {
  db.vehicle.count.mockResolvedValue(41);

  const secondPage = await request(app)
    .get("/api/v1/vehicles")
    .query({ page: 2 });
  expect(secondPage.status).toBe(200);
  expect(secondPage.body.pagination).toEqual({
    page: 2,
    pageSize: 20,
    total: 41,
    totalPages: 3,
  });
  expect(db.vehicle.findMany.mock.calls[0][0]).toEqual(
    expect.objectContaining({ skip: 20, take: 20 }),
  );

  const firstPage = await request(app)
    .get("/api/v1/vehicles")
    .query({ pageSize: 10 });
  expect(firstPage.status).toBe(200);
  expect(firstPage.body.pagination).toEqual({
    page: 1,
    pageSize: 10,
    total: 41,
    totalPages: 5,
  });
  expect(db.vehicle.findMany.mock.calls[1][0]).toEqual(
    expect.objectContaining({ skip: 0, take: 10 }),
  );
});
it("keeps vehicle records read-only", async () => {
  const response = await request(app)
    .patch("/api/v1/vehicles/" + id)
    .send({ seatCount: 7 });
  expect(response.status).toBe(404);
  expect(db.vehicle.update).not.toHaveBeenCalled();
});
it("uses search, status, month and sorting criteria", async () => {
  for (const route of ["reservations", "invoices"]) {
    const response = await request(app)
      .get("/api/v1/" + route)
      .query({
        search: "Person",
        year: 2027,
        month: 1,
        status: route === "invoices" ? "PENDING" : "CONFIRMED",
        sort: route === "invoices" ? "issuedAt" : "totalAmountRupees",
        order: "asc",
        page: 2,
      });
    expect(response.status).toBe(200);
    const args =
      db[route === "invoices" ? "invoice" : "reservation"].findMany.mock
        .calls[0][0];
    expect(args.skip).toBe(20);
    expect(args.where.OR).toHaveLength(route === "invoices" ? 4 : 3);
    expect(
      (
        await request(app)
          .get("/api/v1/" + route)
          .query({ year: 2027 })
      ).status,
    ).toBe(400);
  }
  expect(
    (await request(app).get("/api/v1/invoices").query({ reservationId: id }))
      .status,
  ).toBe(200);
  expect(
    (await request(app).get("/api/v1/customers").query({ search: "987" }))
      .status,
  ).toBe(200);
  expect(db.customer.findMany.mock.calls[0][0].where.OR).toHaveLength(3);
});
it("creates, reads and edits customers while rejecting duplicates and empty edits", async () => {
  const body = { fullName: "Person", phoneNumber: "9876543210" };
  expect((await request(app).post("/api/v1/customers").send(body)).status).toBe(
    201,
  );
  expect((await request(app).get("/api/v1/customers/" + id)).status).toBe(404);
  db.customer.findUnique.mockResolvedValue({ id, ...body });
  expect((await request(app).post("/api/v1/customers").send(body)).status).toBe(
    409,
  );
  expect(
    (await request(app).get("/api/v1/customers/" + id)).body.data.fullName,
  ).toBe("Person");
  expect(
    (
      await request(app)
        .patch("/api/v1/customers/" + id)
        .send({ fullName: "Updated" })
    ).body.data.fullName,
  ).toBe("Updated");
  expect(
    (
      await request(app)
        .patch("/api/v1/customers/" + id)
        .send({})
    ).status,
  ).toBe(400);
});
it("returns session identity and protected content", async () => {
  expect((await request(app).get("/api/v1/session")).body.data.subject).toBe(
    "staff",
  );
  for (const name of [
    "reservation",
    "billing",
    "admin",
    "reservationUi",
    "billingUi",
  ]) {
    const response = await request(app).get("/api/v1/content/" + name);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
  }
  const admin = await request(app).get("/api/v1/content/admin");
  expect(admin.body.data.content).toMatchObject({
    navigation: {
      breadcrumbTrails: { billing: ["dashboard", "rentals", "billing"] },
    },
    shared: { formControls: { datePicker: { placeholder: "Select date" } } },
    screens: {
      reservation: { displayText: { actions: { saveDraft: "Save Draft" } } },
      billing: { displayText: { actions: { saveDraft: "Save Draft" } } },
      reservationHistory: { header: { title: expect.anything() } },
      billingHistory: { header: { title: expect.anything() } },
    },
  });
  expect(admin.body.data.content.navigationItems).toContainEqual(
    expect.objectContaining({ id: "finance", path: "/admin/finance" }),
  );
  expect(admin.body.data.content.pages).toMatchObject({
    dashboard: {
      description: expect.any(String),
      headerStatus: "Operations Overview",
      headerIcon: "space_dashboard",
    },
    settings: {
      description: expect.any(String),
      headerStatus: "System Settings",
      headerIcon: "tune",
    },
  });
  expect(admin.body.data.content.screens).toMatchObject({
    billing: { displayText: { page: { headerStatus: "BILLING INTAKE" } } },
    reservationHistory: {
      header: { title: "Reservations", description: expect.any(String) },
    },
    billingHistory: { header: { description: expect.any(String) } },
    finance: {
      header: {
        title: "Finance",
        description: expect.any(String),
        primaryActionLabel: "Register Payment",
      },
      paymentModal: {
        categories: {
          Credit: expect.arrayContaining(["Customer", "Interest"]),
          Debit: expect.arrayContaining(["Petrol", "Services"]),
        },
      },
    },
  });
  expect((await request(app).get("/missing")).status).toBe(404);
});
it.each([null, 200])(
  "calculates dashboard totals with aggregate %s",
  async (amount) => {
    const aggregate = {
      _sum: {
        totalRupees: amount,
        amountRupees: amount,
        securityDepositRupees: amount,
      },
      _count: 1,
    };
    db.reservation.aggregate.mockResolvedValue(aggregate);
    db.invoice.aggregate.mockResolvedValue(aggregate);
    db.invoicePayment.aggregate.mockResolvedValue(aggregate);
    const response = await request(app).get("/api/v1/dashboard/summary");
    expect(response.status).toBe(200);
    expect(response.body.data.depositsHeldRupees).toBe(amount ?? 0);
    expect(response.body.data.invoices.pendingAmountRupees).toBe(0);
  },
);
it("captures callback details and optional values", async () => {
  for (const extras of [{}, { name: "Person", email: "p@example.com" }]) {
    const response = await request(app)
      .post("/api/v1/inquiries/callback")
      .send({ mobile: "9876543210", travelDate: "2099-01-01", ...extras });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe("RECEIVED");
  }
  expect(db.customerInquiry.create.mock.calls[0][0].data.name).toBeNull();
});
it("creates, reads and deletes own drafts", async () => {
  expect(
    (
      await request(app)
        .post("/api/v1/drafts")
        .send({ kind: "reservation", form: {} })
    ).status,
  ).toBe(201);
  db.intakeDraft.findFirst.mockResolvedValue({ id, kind: "reservation" });
  expect((await request(app).get("/api/v1/drafts/" + id)).body.data.id).toBe(
    id,
  );
  expect((await request(app).delete("/api/v1/drafts/" + id)).status).toBe(204);
  expect(db.intakeDraft.delete).toHaveBeenCalledWith({
    where: { id, ownerId: "staff" },
  });
});
it("quotes, previews and updates reservation dates and optional rates", async () => {
  const quote = {
    ...rental,
    terrain: "urban",
    plannedDistanceKm: 0,
    pickupLocation: "Town",
    destination: "Town",
  };
  expect(
    (await request(app).post("/api/v1/reservations/quote").send(quote)).body
      .data.totalAmountRupees,
  ).toBe(1000);
  expect(
    (await request(app).get("/api/v1/reservations/" + id)).body.data.reference,
  ).toBe("RR-1");
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    dailyRateRupees: 1,
    extraHourRateRupees: 1,
    perKmRateRupees: 1,
    packageAmountRupees: null,
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ ...rental, packageAmountRupees: 500 });
  expect(response.status).toBe(200);
  expect(response.body.data.totalAmountRupees).toBe(500);
});
it("creates reservation intake with customer, vehicle and attribution in one transaction", async () => {
  db.reservation.findUnique.mockResolvedValueOnce(null);
  db.vehicle.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
    id: key,
    active: true,
    make: "Renault",
    model: "Triber",
    variant: "RXT",
    modelYear: 2026,
    registrationNumber: "TN 34 MC 7845",
  });
  db.$queryRaw.mockResolvedValueOnce([{ id: key }]);
  const response = await request(app)
    .post("/api/v1/reservations/intake")
    .send({
      requestId: "22222222-2222-4222-8222-222222222222",
      customer: { fullName: "Person", phoneNumber: "9876543210" },
      vehicleRegistrationNumber: "TN34MC7845",
      takenBy: "OWNER",
      createdBy: "9432",
      referredBy: "booked-from-web",
      selfDrive: false,
      pickupAt: "2027-01-01T00:00:00Z",
      returnAt: "2027-01-02T00:00:00Z",
      billingScheme: "PACKAGE",
      packageAmountRupees: 1000,
      pickupLocation: "Komarapalayam",
      destination: "Salem",
      terrain: "highway",
      plannedDistanceKm: 100,
      paymentCollection: "AT_PICKUP",
      dispatchChecks: ["driving-license-kyc-uploaded"],
    });
  expect(response.status).toBe(201);
  expect(response.body.data).toMatchObject({
    displayReference: expect.stringMatching(/^RES-\d{8}-01012027-01$/),
    reference: expect.stringMatching(/^RES-\d{8}-01012027-01$/),
    customerSnapshot: { fullName: "Person", phoneNumber: "9876543210" },
    vehicleName: "Renault Triber RXT (2026)",
    vehicleRegistrationNumber: "TN 34 MC 7845",
    createdBy: "9432",
    referredBy: "booked-from-web",
    takenBy: "OWNER",
    selfDrive: false,
    terrain: "highway",
    paymentCollection: "AT_PICKUP",
    dispatchChecks: ["driving-license-kyc-uploaded"],
  });
  expect(db.customer.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { phoneNumber: "9876543210" },
      create: { fullName: "Person", phoneNumber: "9876543210" },
    }),
  );
  expect(db.reservation.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        vehicleId: key,
        createdBy: "9432",
        referredBy: "booked-from-web",
        selfDrive: false,
        paymentCollection: "AT_PICKUP",
        takenBy: "OWNER",
        intakeRequestId: "22222222-2222-4222-8222-222222222222",
        reference: expect.stringMatching(/^RES-\d{8}-01012027-01$/),
        totalAmountRupees: 1000,
      }),
    }),
  );
});
it("fails safely when the database cannot allocate a reservation number", async () => {
  db.reservation.findUnique.mockResolvedValueOnce(null);
  db.vehicle.findUnique.mockResolvedValueOnce({ id: key, active: true });
  db.$queryRaw.mockResolvedValueOnce([]);
  const response = await request(app)
    .post("/api/v1/reservations/intake")
    .send({
      requestId: "44444444-4444-4444-8444-444444444444",
      createdBy: "9432",
      referredBy: "booked-from-web",
      customer: { fullName: "Person", phoneNumber: "9876543210" },
      vehicleRegistrationNumber: "TN 01 AA 1234",
      takenBy: "CUSTOMER",
      pickupAt: "2027-01-01T00:00:00Z",
      returnAt: "2027-01-02T00:00:00Z",
      billingScheme: "PACKAGE",
      packageAmountRupees: 1000,
      pickupLocation: "Komarapalayam",
      destination: "Salem",
      terrain: "highway",
      plannedDistanceKm: 100,
      paymentCollection: "AT_PICKUP",
    });
  expect(response.status).toBe(500);
  expect(db.reservation.create).not.toHaveBeenCalled();
});
it("returns an idempotent retry and rejects an inactive intake vehicle", async () => {
  const path = "/api/v1/reservations/intake";
  const body = {
    createdBy: "9432",
    referredBy: "booked-from-web",
    requestId: "22222222-2222-4222-8222-222222222222",
    customer: { fullName: "Person", phoneNumber: "9876543210" },
    vehicleRegistrationNumber: "TN 01 AA 1234",
    takenBy: "CUSTOMER",
    pickupAt: "2027-01-01T00:00:00Z",
    returnAt: "2027-01-02T00:00:00Z",
    billingScheme: "PACKAGE",
    packageAmountRupees: 1000,
    pickupLocation: "Komarapalayam",
    destination: "Salem",
    terrain: "highway",
    plannedDistanceKm: 100,
    paymentCollection: "AT_PICKUP",
  };
  db.reservation.findUnique.mockResolvedValueOnce(booking);
  expect((await request(app).post(path).send(body)).status).toBe(201);
  expect(db.vehicle.findUnique).not.toHaveBeenCalled();
  db.reservation.findUnique.mockResolvedValueOnce(null);
  db.vehicle.findUnique.mockResolvedValueOnce({ id: key, active: false });
  expect((await request(app).post(path).send(body)).status).toBe(409);
  db.reservation.findUnique.mockResolvedValueOnce(null);
  db.vehicle.findUnique.mockResolvedValueOnce(null);
  db.$queryRaw.mockResolvedValueOnce([]);
  expect((await request(app).post(path).send(body)).status).toBe(409);
  db.reservation.findUnique.mockResolvedValueOnce(null);
  db.vehicle.findUnique.mockResolvedValueOnce(null);
  db.$queryRaw.mockResolvedValueOnce([{ id }, { id: key }]);
  expect((await request(app).post(path).send(body)).status).toBe(409);
});
it("updates the matching customer with supplied contact and attribution fields", async () => {
  db.reservation.findUnique.mockResolvedValueOnce(null);
  db.vehicle.findUnique.mockResolvedValueOnce({ id: key, active: true });
  const response = await request(app)
    .post("/api/v1/reservations/intake")
    .send({
      requestId: "33333333-3333-4333-8333-333333333333",
      customer: {
        fullName: "Person Updated",
        phoneNumber: "9876543210",
        email: "person@example.com",
        governmentId: "ID-123",
        emergencyPhone: "9876543211",
      },
      vehicleRegistrationNumber: "TN 01 AA 1234",
      createdBy: "4648",
      referredBy: "1901",
      takenBy: "CUSTOMER",
      advancePaidRupees: 100,
      paymentCollection: "AT_BOOKING",
      pickupAt: "2027-01-01T00:00:00Z",
      returnAt: "2027-01-02T00:00:00Z",
      billingScheme: "PACKAGE",
      packageAmountRupees: 1000,
      pickupLocation: "Komarapalayam",
      destination: "Salem",
      terrain: "highway",
      plannedDistanceKm: 100,
      paymentMethod: "CASH",
    });
  expect(response.status).toBe(201);
  expect(db.customer.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      update: {
        fullName: "Person Updated",
        email: "person@example.com",
        governmentId: "ID-123",
        emergencyPhone: "9876543211",
      },
    }),
  );
});
it.each(["", "/status", "/cancellation"])(
  "handles missing reservation on edit %s",
  async (suffix) => {
    db.reservation.findUnique.mockResolvedValue(null);
    expect(
      (
        await request(app)
          .patch("/api/v1/reservations/" + id + suffix)
          .send(
            suffix === "/status"
              ? { status: "COMPLETED" }
              : suffix
                ? { reason: "Change" }
                : { destination: "Town" },
          )
      ).status,
    ).toBe(404);
    expect((await request(app).get("/api/v1/reservations/" + id)).status).toBe(
      404,
    );
  },
);
it("cancels open bookings and rejects closed lifecycle operations", async () => {
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id + "/cancellation")
        .send({ reason: "Changed plans" })
    ).body.data.status,
  ).toBe("CANCELLED");
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id + "/status")
        .send({ status: "COMPLETED" })
    ).status,
  ).toBe(200);
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "COMPLETED",
  });
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id + "/cancellation")
        .send({ reason: "Changed" })
    ).status,
  ).toBe(409);
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id + "/status")
        .send({ status: "COMPLETED" })
    ).status,
  ).toBe(409);
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "CONFIRMED",
  });
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id + "/status")
        .send({ status: "ACTIVE" })
    ).status,
  ).toBe(400);
});
it("quotes billing and creates generic invoices with each initial status", async () => {
  expect(
    (await request(app).post("/api/v1/invoices/quote").send(billedRental)).body
      .data.totalRupees,
  ).toBe(1000);
  for (const [extras, status] of [
    [{}, "PENDING"],
    [{ dueAt: "2020-01-01T00:00:00Z" }, "OVERDUE"],
    [{ dueAt: "2099-01-01T00:00:00Z" }, "PENDING"],
    [{ discountRupees: 1000 }, "PAID"],
  ] as const) {
    const response = await request(app)
      .post("/api/v1/invoices")
      .send({ ...invoiceBody, ...extras });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe(status);
  }
  expect((await request(app).get("/api/v1/invoices/" + id)).status).toBe(200);
  expect((await request(app).delete("/api/v1/invoices/" + id)).status).toBe(
    405,
  );
});
it.each([undefined, "2020-01-01T00:00:00Z", "2099-01-01T00:00:00Z"])(
  "creates an unpaid intake with due date %s",
  async (dueAt) => {
    const response = await request(app)
      .post("/api/v1/invoices/intake")
      .send({
        requestId: "33333333-3333-4333-8333-333333333333",
        reservationId: id,
        dueAt,
        intake: { ...billedRental, paymentMethod: undefined },
      });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe(
      dueAt?.startsWith("2020") ? "OVERDUE" : "PENDING",
    );
  },
);
it("returns an existing invoice intake on retry and handles invoice reference allocation failure", async () => {
  const intake = {
    requestId: "55555555-5555-4555-8555-555555555555",
    reservationId: id,
    intake: { ...billedRental, paymentMethod: undefined },
  };
  db.$queryRaw.mockResolvedValueOnce([]);
  expect(
    (await request(app).post("/api/v1/invoices/intake").send(intake)).status,
  ).toBe(500);

  db.invoice.findUnique.mockResolvedValue({
    id,
    reference: "BILL-11122026-01012027-01",
    lineItems: [],
    payments: [],
  });
  const retry = await request(app).post("/api/v1/invoices/intake").send(intake);
  expect(retry.status).toBe(201);
  expect(retry.body.data.id).toBe(id);
});
it.each([null, { status: "CANCELLED" }])(
  "rejects billing against unavailable reservation %j",
  async (value) => {
    db.reservation.findUnique.mockResolvedValue(value);
    expect(
      (await request(app).post("/api/v1/invoices").send(invoiceBody)).status,
    ).toBe(409);
    expect(
      (
        await request(app).post("/api/v1/invoices/intake").send({
          requestId: "33333333-3333-4333-8333-333333333333",
          reservationId: id,
          intake: billedRental,
        })
      ).status,
    ).toBe(409);
  },
);
it("handles missing and void invoices", async () => {
  db.invoice.findUnique.mockResolvedValue(null);
  expect((await request(app).get("/api/v1/invoices/" + id)).status).toBe(404);
  expect(
    (
      await request(app)
        .post("/api/v1/invoices/" + id + "/void")
        .send({ reason: "Error" })
    ).status,
  ).toBe(404);
  expect(
    (
      await request(app)
        .post("/api/v1/invoices/" + id + "/payments")
        .set("Idempotency-Key", key)
        .send({ method: "CASH", amountRupees: 1 })
    ).status,
  ).toBe(404);
  db.invoice.findUnique.mockResolvedValue({ status: "VOID", payments: [] });
  expect(
    (
      await request(app)
        .post("/api/v1/invoices/" + id + "/void")
        .send({ reason: "Error" })
    ).status,
  ).toBe(409);
  expect(
    (
      await request(app)
        .post("/api/v1/invoices/" + id + "/payments")
        .set("Idempotency-Key", key)
        .send({ method: "CASH", amountRupees: 1 })
    ).status,
  ).toBe(409);
});
it.each([null, new Date("2099-01-01"), new Date(0)])(
  "settles invoices and calculates partial status for dueAt %s",
  async (dueAt) => {
    db.invoice.findUnique.mockResolvedValue({
      status: "PENDING",
      totalRupees: 1000,
      dueAt,
      payments: [{ amountRupees: 100 }],
      reservation: { pickupAt: booking.pickupAt },
    });
    for (const amountRupees of [100, 900]) {
      const response = await request(app)
        .post("/api/v1/invoices/" + id + "/payments")
        .set("Idempotency-Key", key)
        .send({ method: "CASH", amountRupees, paidAt: "2020-01-01T00:00:00Z" });
      expect(response.status).toBe(201);
      expect(response.body.data.invoice.status).toBe(
        amountRupees === 900
          ? "PAID"
          : dueAt?.getTime() === 0
            ? "OVERDUE"
            : "PENDING",
      );
    }
  },
);
it.each([
  { method: "UPI" },
  { externalReference: "new" },
  { paidAt: "2020-01-02T00:00:00Z" },
  { paidAt: "2020-01-01T00:00:00Z" },
])("checks every payment retry attribute %j", async (override) => {
  db.invoice.findUnique.mockResolvedValue({
    payments: [
      {
        idempotencyKey: key,
        amountRupees: 100,
        method: "CASH",
        externalReference: "old",
        paidAt: new Date("2020-01-01"),
      },
    ],
  });
  const response = await request(app)
    .post("/api/v1/invoices/" + id + "/payments")
    .set("Idempotency-Key", key)
    .send({
      method: "CASH",
      amountRupees: 100,
      externalReference: "old",
      ...override,
    });
  expect(response.status).toBe(
    override.paidAt === "2020-01-01T00:00:00Z" ? 201 : 409,
  );
});

it("preserves nullable day rates when editing a package reservation", async () => {
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    dailyRateRupees: null,
    extraHourRateRupees: null,
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ destination: "Erode" });
  expect(response.status).toBe(200);
  expect(response.body.data.totalAmountRupees).toBe(1000);
});
