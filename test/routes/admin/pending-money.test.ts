import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id } from "../../support/route-test-context.js";

const record = {
  id,
  name: "Queue Customer",
  partyType: "CUSTOMER" as const,
  pendingSince: new Date("2026-12-03T00:00:00.000Z"),
  details: "Standalone due entry",
  amountRupees: 1200,
  status: "PENDING" as const,
  paidAt: null,
  createdAt: new Date("2026-12-03T00:00:00.000Z"),
};

it("lists independently filtered queue entries with period totals and pagination", async () => {
  db.pendingMoneyEntry.findMany.mockResolvedValue([
    record,
    {
      ...record,
      id: "22222222-2222-4222-8222-222222222222",
      name: "Paid Owner",
      partyType: "OWNER",
      status: "PAID",
      amountRupees: 400,
      paidAt: new Date(),
    },
  ]);
  const response = await request(app).get(
    "/api/v1/pending-money?month=2026-12&partyType=CUSTOMER&page=1&pageSize=1",
  );
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({
    data: [
      {
        id,
        name: "Queue Customer",
        partyType: "Customer",
        status: "Pending",
        amount: 1200,
      },
    ],
    pagination: { page: 1, pageSize: 1, total: 1, pageCount: 1 },
    counts: { all: 2, customer: 1, owner: 1, pending: 1, paid: 1 },
    summary: {
      pendingAmount: 1200,
      customerAmount: 1200,
      ownerAmount: 0,
      paidAmount: 400,
      paidCount: 1,
    },
  });
  expect(db.pendingMoneyEntry.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { pendingSince: expect.any(Object) } }),
  );
  expect(
    (await request(app).get("/api/v1/pending-money?month=2026-99")).status,
  ).toBe(400);
  db.pendingMoneyEntry.findMany.mockResolvedValue([]);
  const noMatches = await request(app).get(
    "/api/v1/pending-money?status=PAID&search=missing&page=2&pageSize=5",
  );
  expect(noMatches.body).toMatchObject({
    data: [],
    pagination: { page: 2, pageSize: 5, total: 0, pageCount: 1 },
    summary: { pendingAmount: 0, pendingCount: 0, paidAmount: 0, paidCount: 0 },
  });
  db.pendingMoneyEntry.findMany.mockResolvedValue([record]);
  const noStatus = await request(app).get(
    "/api/v1/pending-money?partyType=CUSTOMER&search=standalone",
  );
  expect(noStatus.body.data).toHaveLength(1);
  db.pendingMoneyEntry.findMany.mockResolvedValue([
    record,
    { ...record, id: "22222222-2222-4222-8222-222222222222", status: "PAID" },
  ]);
  const pendingOnly = await request(app).get(
    "/api/v1/pending-money?status=PENDING",
  );
  expect(pendingOnly.body.data).toHaveLength(1);
});

it("creates independent queue entries with normalized fields and validates input", async () => {
  db.pendingMoneyEntry.create.mockImplementation(async ({ data }) => ({
    id,
    ...data,
  }));
  const response = await request(app).post("/api/v1/pending-money").send({
    name: "  Queue Owner ",
    partyType: "OWNER",
    pendingSince: "2026-12-04",
    details: "  Reimbursement  ",
    amountRupees: 3000,
  });
  expect(response.status).toBe(201);
  expect(response.body.data).toMatchObject({
    name: "Queue Owner",
    partyType: "Owner",
    details: "Reimbursement",
    amount: 3000,
    status: "Pending",
  });
  expect(db.pendingMoneyEntry.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      recordedBy: "staff",
      partyType: "OWNER",
      amountRupees: 3000,
    }),
  });
  expect(
    (
      await request(app).post("/api/v1/pending-money").send({
        name: "",
        partyType: "OWNER",
        pendingSince: "bad",
        details: "x",
        amountRupees: 0,
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await request(app).post("/api/v1/pending-money").send({
        name: "Good",
        partyType: "OWNER",
        pendingSince: "2026-12-04",
        details: "x",
        amountRupees: 2,
        reservationId: id,
      })
    ).status,
  ).toBe(400);
});

it("marks records paid idempotently and returns not found for missing IDs", async () => {
  db.pendingMoneyEntry.updateMany.mockResolvedValue({ count: 1 });
  db.pendingMoneyEntry.findUnique.mockResolvedValue({
    ...record,
    status: "PAID",
    paidAt: new Date(),
  });
  const paid = await request(app)
    .patch(`/api/v1/pending-money/${id}/paid`)
    .send({});
  expect(paid.status).toBe(200);
  expect(paid.body.data.status).toBe("Paid");
  expect(db.pendingMoneyEntry.updateMany).toHaveBeenCalledWith({
    where: { id, status: "PENDING" },
    data: expect.objectContaining({
      status: "PAID",
      paidBy: "staff",
      paidAt: expect.any(Date),
    }),
  });
  db.pendingMoneyEntry.findUnique.mockResolvedValue(null);
  expect(
    (await request(app).patch(`/api/v1/pending-money/${id}/paid`).send({}))
      .status,
  ).toBe(404);
  db.pendingMoneyEntry.updateMany.mockResolvedValue({ count: 0 });
  db.pendingMoneyEntry.findUnique.mockResolvedValue(record);
  expect(
    (await request(app).patch(`/api/v1/pending-money/${id}/paid`).send({}))
      .status,
  ).toBe(409);
  expect(
    (await request(app).patch("/api/v1/pending-money/not-a-uuid/paid").send({}))
      .status,
  ).toBe(400);
});
