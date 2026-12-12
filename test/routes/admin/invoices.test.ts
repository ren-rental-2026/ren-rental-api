import { expect, it } from "vitest";
import request from "supertest";
import {
  app,
  db,
  id,
  key,
  booking,
  billedRental,
  invoiceBody,
} from "../../support/route-test-context.js";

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
