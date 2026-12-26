import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id } from "../../support/route-test-context.js";
import {
  listPendingMoney,
  markPendingMoneyPaid,
} from "../../../src/services/admin/pending-money-service.js";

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

it("lists all independently filtered queue entries with period totals", async () => {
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
  const rows = await db.pendingMoneyEntry.findMany();
  db.pendingMoneyEntry.findMany.mockClear();
  const groups = [
    {
      partyType: "CUSTOMER",
      status: "PENDING",
      _count: { _all: 1 },
      _sum: { amountRupees: 1200 },
    },
    {
      partyType: "OWNER",
      status: "PAID",
      _count: { _all: 1 },
      _sum: { amountRupees: 400 },
    },
  ];
  db.pendingMoneyEntry.groupBy.mockResolvedValue(groups);
  db.$queryRaw.mockImplementation(async (query, ..._values) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    if (sql.includes("COUNT(*)")) return [{ total: BigInt(rows.length) }];
    if (sql.includes("DISTINCT")) return [{ month: "2026-12" }];
    return rows.filter((row) => row.partyType === "CUSTOMER");
  });
  const response = await request(app).get(
    "/api/v1/pending-money?month=2026-12&partyType=CUSTOMER",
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
    counts: { all: 2, customer: 1, owner: 1, pending: 1, paid: 1 },
    summary: {
      pendingAmount: 1200,
      customerAmount: 1200,
      ownerAmount: 0,
      paidAmount: 400,
      paidCount: 1,
    },
  });
  expect(db.pendingMoneyEntry.groupBy).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { deletedAt: null, pendingSince: expect.any(Object) },
    }),
  );
  expect(
    (await request(app).get("/api/v1/pending-money?month=2026-99")).status,
  ).toBe(400);
  db.$queryRaw.mockReset();
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    return sql.includes("COUNT(*)") ? [{ total: 0n }] : [];
  });
  db.pendingMoneyEntry.groupBy.mockResolvedValue([]);
  db.pendingMoneyEntry.findMany.mockResolvedValue([]);
  const noMatches = await request(app).get(
    "/api/v1/pending-money?status=PAID&search=missing",
  );
  expect(noMatches.body).toMatchObject({
    data: [],
    summary: { pendingAmount: 0, pendingCount: 0, paidAmount: 0, paidCount: 0 },
  });
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    if (sql.includes("COUNT(*)")) return [{ total: 1n }];
    if (sql.includes("DISTINCT")) return [{ month: "2026-12" }];
    return [record];
  });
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
  db.pendingMoneyEntry.findFirst.mockResolvedValue({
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
    where: { id, status: "PENDING", deletedAt: null },
    data: expect.objectContaining({
      status: "PAID",
      paidBy: "staff",
      paidAt: expect.any(Date),
    }),
  });
  db.pendingMoneyEntry.findFirst.mockResolvedValue(null);
  expect(
    (await request(app).patch(`/api/v1/pending-money/${id}/paid`).send({}))
      .status,
  ).toBe(404);
  db.pendingMoneyEntry.updateMany.mockResolvedValue({ count: 0 });
  db.pendingMoneyEntry.findFirst.mockResolvedValue(record);
  expect(
    (await request(app).patch(`/api/v1/pending-money/${id}/paid`).send({}))
      .status,
  ).toBe(409);
  expect(
    (await request(app).patch("/api/v1/pending-money/not-a-uuid/paid").send({}))
      .status,
  ).toBe(400);
});

const input = {
  name: "Updated",
  partyType: "OWNER",
  pendingSince: "2026-12-04",
  details: "Correction",
  amountRupees: 1500,
};
const url = "/api/v1/pending-money/" + id;
it("edits and soft deletes pending entries with audit records", async () => {
  db.pendingMoneyEntry.findFirst.mockResolvedValue({
    ...record,
    updatedAt: record.createdAt,
  });
  db.pendingMoneyEntry.updateMany.mockResolvedValue({ count: 1 });
  const edit = await request(app).patch(url).send(input);
  expect(edit.status).toBe(200);
  expect(edit.body.data).toMatchObject({ name: "Updated", amount: 1500 });
  expect(db.pendingMoneyAudit.create).toHaveBeenCalledWith({
    data: expect.objectContaining({
      actorId: "staff",
      action: "EDIT",
      before: expect.any(Object),
      after: expect.any(Object),
    }),
  });
  const ownerEdit = await request(app)
    .patch(url)
    .send({ ...input, partyType: "CUSTOMER" });
  expect(ownerEdit.status).toBe(200);
  expect(ownerEdit.body.data.partyType).toBe("Customer");
  expect((await request(app).delete(url)).status).toBe(200);
  expect(db.pendingMoneyEntry.updateMany).toHaveBeenLastCalledWith({
    where: expect.objectContaining({ id, status: "PENDING", deletedAt: null }),
    data: { deletedAt: expect.any(Date), deletedBy: "staff" },
  });
  expect(db.pendingMoneyAudit.create).toHaveBeenLastCalledWith({
    data: expect.objectContaining({ action: "DELETE", actorId: "staff" }),
  });
});
it("rejects invalid, missing, paid and concurrently changed entries", async () => {
  expect(
    (await request(app).delete("/api/v1/pending-money/invalid")).status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .patch(url)
        .send({ ...input, amountRupees: 0 })
    ).status,
  ).toBe(400);
  db.pendingMoneyEntry.findFirst.mockResolvedValue(null);
  expect((await request(app).delete(url)).status).toBe(404);
  db.pendingMoneyEntry.findFirst.mockResolvedValue({
    ...record,
    status: "PAID",
  });
  expect((await request(app).patch(url).send(input)).status).toBe(409);
  db.pendingMoneyEntry.findFirst.mockResolvedValue({
    ...record,
    updatedAt: record.createdAt,
  });
  db.pendingMoneyEntry.updateMany.mockResolvedValue({ count: 0 });
  expect((await request(app).delete(url)).status).toBe(409);
  expect(db.pendingMoneyAudit.create).not.toHaveBeenCalled();
});
it("lists without pagination and defaults partial pagination", async () => {
  db.pendingMoneyEntry.groupBy.mockResolvedValue([
    {
      partyType: "CUSTOMER",
      status: "PENDING",
      _count: { _all: 1 },
      _sum: { amountRupees: null },
    },
  ]);
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    if (sql.includes("COUNT(*)")) return [{ total: 1n }];
    if (sql.includes("DISTINCT")) return [{ month: "2026-12" }];
    return [record];
  });
  const all = await listPendingMoney({});
  expect(all.pagination).toEqual({
    page: 1,
    pageSize: 1,
    total: 1,
    totalPages: 1,
  });
  expect(all.summary.pendingAmount).toBe(0);
  const sized = await listPendingMoney({ pageSize: 10 });
  expect(sized.pagination).toEqual({
    page: 1,
    pageSize: 10,
    total: 1,
    totalPages: 1,
  });
  const page = await listPendingMoney({ page: 2 });
  expect(page.pagination).toEqual({
    page: 2,
    pageSize: 20,
    total: 1,
    totalPages: 1,
  });
});

it("returns paid retries without another activity", async () => {
  const paid = { ...record, status: "PAID" as const, paidAt: new Date() };
  db.pendingMoneyEntry.findFirst.mockResolvedValue(paid);
  db.pendingMoneyEntry.updateMany.mockResolvedValue({ count: 0 });
  const retry = await markPendingMoneyPaid(id, "staff");
  expect(retry.status).toBe("Paid");
  expect(db.adminActivity.create).not.toHaveBeenCalled();
  db.pendingMoneyEntry.findFirst
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(paid);
  db.pendingMoneyEntry.updateMany.mockResolvedValue({ count: 1 });
  const changed = await markPendingMoneyPaid(id, "staff");
  expect(changed.status).toBe("Paid");
  expect(db.adminActivity.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        action: "marked paid",
        details: expect.objectContaining({ previous: null }),
      }),
    }),
  );
});
