import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id, key, booking } from "./support/route-test-context.js";

it("returns billing history aggregates and scoped reservation options", async () => {
  db.invoice.findMany.mockResolvedValue([]);
  db.invoice.count.mockResolvedValue(0);
  db.invoice.groupBy.mockResolvedValue([
    { status: "PAID", _count: { _all: 1 } },
  ]);
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    if (sql.includes("invoiceCount"))
      return [
        {
          invoiceCount: 1n,
          customerCount: 1n,
          totalInvoiced: 1000n,
          paidTotal: 1000n,
          pendingCount: 0n,
          balance: 0n,
        },
      ];
    if (sql.includes("DISTINCT")) return [{ month: "2026-12" }];
    return [];
  });
  const result = await request(app).get(
    "/api/v1/invoices?history=1&page=1&pageSize=10&search=Paid&year=2026&month=12",
  );
  expect(result.status).toBe(200);
  expect(result.body.history).toMatchObject({
    counts: { PAID: 1 },
    months: ["2026-12"],
    stats: { totalInvoiced: 1000 },
  });
  expect((await request(app).get("/api/v1/invoices?year=2026")).status).toBe(
    400,
  );
  expect(
    (
      await request(app).get(
        "/api/v1/invoices/reservation-options?page=1&pageSize=5&unbilled=1",
      )
    ).status,
  ).toBe(200);
  db.reservation.findUnique.mockResolvedValue(booking);
  expect(
    (await request(app).get("/api/v1/invoices/reservation-options/" + id))
      .status,
  ).toBe(200);
  db.invoice.findUnique.mockResolvedValue(null);
  expect((await request(app).get("/api/v1/invoices/" + key)).status).toBe(404);
  expect((await request(app).delete("/api/v1/invoices/" + id)).status).toBe(
    405,
  );
});

it("validates both month filters and quotes invoice amounts", async () => {
  expect(
    (await request(app).get("/api/v1/reservations?year=2026")).status,
  ).toBe(400);
  const response = await request(app).post("/api/v1/invoices/quote").send({
    pickupAt: "2027-01-01T00:00:00Z",
    returnAt: "2027-01-02T00:00:00Z",
    billingScheme: "PACKAGE",
    packageAmountRupees: 1000,
    createdBy: "9432",
    referredBy: "booked-from-web",
  });
  expect(response.status).toBe(200);
});

it("checks database readiness without a live connection", async () => {
  db.customerInquiry.findFirst.mockResolvedValue(null);
  db.idempotencyRecord.findFirst.mockResolvedValue(null);
  expect((await request(app).get("/ready")).status).toBe(200);
  db.customerInquiry.findFirst.mockRejectedValueOnce(Error("unavailable"));
  expect((await request(app).get("/ready")).status).toBe(500);
});
