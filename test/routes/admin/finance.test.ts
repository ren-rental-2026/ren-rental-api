import { expect, it } from "vitest";
import request from "supertest";
import {
  app,
  db,
  id,
  key,
  financeTransaction,
  financeMonth,
  financeAccount,
  seedFinance,
} from "../../support/route-test-context.js";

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

it("handles empty finance aggregates and preserves the transaction type", async () => {
  seedFinance();
  db.financeTransaction.groupBy.mockResolvedValue([
    { monthId: financeMonth.id, type: "CREDIT", _sum: { amountPaisa: null } },
  ]);
  db.$queryRaw.mockResolvedValue([]);
  const ledger = await request(app).get("/api/v1/finance?page=1&pageSize=20");
  expect(ledger.status).toBe(200);
  expect(ledger.body.data.summary.totalCreditRupees).toBe(0);
  expect(ledger.body.pagination.total).toBe(0);
  db.financeTransaction.findUnique.mockResolvedValue(financeTransaction);
  const updated = await request(app)
    .patch(`/api/v1/finance/transactions/${id}`)
    .send({ description: "Changed" });
  expect(updated.status).toBe(200);
  expect(updated.body.data.type).toBe("Credit");
});

it("rejects credits that exceed the ledger balance limit", async () => {
  seedFinance();
  db.financeTransaction.groupBy.mockResolvedValue([
    { type: "CREDIT", _sum: { amountPaisa: 2146983600 } },
  ]);
  const response = await request(app)
    .post("/api/v1/finance/transactions")
    .send({
      requestId: "33333333-3333-4333-8333-333333333333",
      month: "2026-12",
      date: "2026-12-15",
      type: "Credit",
      category: "Fuel",
      description: "Credit",
      amountRupees: 1,
    });
  expect(response.status).toBe(409);
  expect(db.financeTransaction.create).not.toHaveBeenCalled();
});
