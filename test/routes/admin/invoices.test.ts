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
  setRouteTestActorId,
} from "../../support/route-test-context.js";

it("quotes billing and creates generic invoices with each initial status", async () => {
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "COMPLETED",
  });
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
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "COMPLETED",
  });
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

it("rejects intake when a completed reservation already has an active invoice", async () => {
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "COMPLETED",
  });
  db.invoice.findFirst.mockResolvedValue({
    id,
    reference: "BILL-11122026-01012027-01",
  });

  const response = await request(app).post("/api/v1/invoices/intake").send({
    requestId: "66666666-6666-4666-8666-666666666666",
    reservationId: id,
    intake: billedRental,
  });

  expect(response.status).toBe(409);
  expect(response.body.error.code).toBe("INVOICE_ALREADY_EXISTS");
  expect(db.invoice.create).not.toHaveBeenCalled();
});
it("snapshots the linked reservation fields when an invoice is created", async () => {
  const completedBooking = {
    ...booking,
    status: "COMPLETED",
    vehicleName: "Renault Triber RXT (2026)",
    vehicleRegistrationNumber: "TN34MC7845",
    createdBy: "9432",
    referredBy: "6826",
    takenBy: "OWNER",
    selfDrive: false,
    dailyRateRupees: 2500,
    extraHourRateRupees: 100,
    perKmRateRupees: 11,
    totalAmountRupees: 5500,
    advancePaidRupees: 1000,
    securityDepositRupees: 500,
    paymentMethod: "UPI",
    paymentCollection: "AT_BOOKING",
  };
  db.reservation.findUnique.mockResolvedValue(completedBooking);

  const response = await request(app).post("/api/v1/invoices/intake").send({
    requestId: "44444444-4444-4444-8444-444444444444",
    reservationId: id,
    intake: billedRental,
  });

  expect(response.status).toBe(201);
  expect(response.body.data.intakeSnapshot.reservationSnapshot).toMatchObject({
    id,
    reference: "RR-1",
    createdBy: "9432",
    referredBy: "6826",
    takenBy: "OWNER",
    selfDrive: false,
    pickupLocation: "Komarapalayam",
    destination: "Salem",
    plannedDistanceKm: 100,
    billingScheme: "PACKAGE",
    dailyRateRupees: 2500,
    totalAmountRupees: 5500,
    advancePaidRupees: 1000,
    securityDepositRupees: 500,
    paymentMethod: "UPI",
    paymentCollection: "AT_BOOKING",
  });
});

it("snapshots the linked reservation for invoices created through the generic endpoint", async () => {
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "COMPLETED",
    createdBy: "9432",
    referredBy: "6826",
    takenBy: "OWNER",
    selfDrive: false,
  });

  const response = await request(app)
    .post("/api/v1/invoices")
    .send(invoiceBody);

  expect(response.status).toBe(201);
  expect(response.body.data.intakeSnapshot.reservationSnapshot).toMatchObject({
    id,
    reference: "RR-1",
    createdBy: "9432",
    referredBy: "6826",
    takenBy: "OWNER",
    selfDrive: false,
  });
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
        collection: "AFTER_RETURN",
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

it("accepts invoice writes without an actor id and records null actors", async () => {
  setRouteTestActorId(undefined);
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "COMPLETED",
  });

  const intake = await request(app)
    .post("/api/v1/invoices/intake")
    .send({
      requestId: "77777777-7777-4777-8777-777777777777",
      reservationId: id,
      intake: {
        ...billedRental,
        paymentMethod: "CASH",
        advancePaidRupees: 100,
      },
    });

  expect(intake.status).toBe(201);
  expect(
    db.invoice.create.mock.calls[0][0].data.payments.create[0],
  ).toMatchObject({
    recordedById: null,
  });

  const payment = await request(app)
    .post(`/api/v1/invoices/${id}/payments`)
    .set("Idempotency-Key", key)
    .send({ method: "CASH", amountRupees: 1000 });

  expect(payment.status).toBe(201);
  expect(db.invoicePayment.create.mock.calls[0][0].data).toMatchObject({
    recordedById: null,
    collection: "AFTER_RETURN",
  });
});
