/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { expect, it } from "vitest";
import request from "supertest";
import {
  app,
  db,
  id,
  key,
  booking,
  billedRental,
  seedFinance,
} from "../../support/route-test-context.js";
import {
  idempotentTransaction,
  requestFingerprint,
} from "../../../src/lib/admin/idempotency.js";

const reservation = {
  requestId: key,
  customer: { fullName: "Person", phoneNumber: "9876543210" },
  vehicleRegistrationNumber: "TN 01 AA 1234",
  takenBy: "CUSTOMER",
  createdBy: "9432",
  referredBy: "booked-from-web",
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
const invoice = { requestId: key, reservationId: id, intake: billedRental };
const finance = {
  requestId: key,
  month: "2026-12",
  date: "2026-12-15",
  type: "Debit",
  category: "Fuel",
  description: "Fuel purchase",
  amountRupees: 125.5,
};
const payment = {
  method: "UPI",
  collection: "AFTER_RETURN",
  amountRupees: 300,
};

it("hashes normalized data independently of object property order", () => {
  expect(requestFingerprint({ z: [1, { b: 2, a: 3 }], a: null })).toBe(
    requestFingerprint({ a: null, z: [1, { a: 3, b: 2 }] }),
  );
  expect(requestFingerprint({ empty: null, list: [1] })).toEqual(
    expect.any(String),
  );
  expect(requestFingerprint({ a: 1, z: 2 })).not.toBe(
    requestFingerprint({ a: 2, z: 2 }),
  );
});

it("recovers a reservation after an ambiguous response and rejects changed data", async () => {
  const path = "/api/v1/reservations/intake";
  db.reservation.findUnique.mockResolvedValueOnce(null);
  db.vehicle.findUnique.mockResolvedValue({
    id: key,
    active: true,
    registrationNumber: reservation.vehicleRegistrationNumber,
    make: "Renault",
    model: "Triber",
    modelYear: 2026,
  });
  const first = await request(app).post(path).send(reservation);
  expect(first.status).toBe(201);
  const saved = db.idempotencyRecord.create.mock.calls[0]![0].data;
  db.idempotencyRecord.findUnique.mockResolvedValue(saved);
  db.reservation.findUnique.mockResolvedValue(first.body.data);
  const retry = await request(app).post(path).send(reservation);
  expect(retry.body.data.reference).toBe(first.body.data.reference);
  const conflict = await request(app)
    .post(path)
    .send({ ...reservation, destination: "Erode" });
  expect(conflict.status).toBe(409);
  expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  expect(db.reservation.create).toHaveBeenCalledOnce();
});

it("recovers an invoice and rejects a changed billing payload", async () => {
  const path = "/api/v1/invoices/intake";
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    status: "COMPLETED",
  });
  const first = await request(app).post(path).send(invoice);
  expect(first.status).toBe(201);
  db.idempotencyRecord.findUnique.mockResolvedValue(
    db.idempotencyRecord.create.mock.calls[0]![0].data,
  );
  db.invoice.findUnique.mockResolvedValue(first.body.data);
  expect(
    (await request(app).post(path).send(invoice)).body.data.reference,
  ).toBe(first.body.data.reference);
  expect(
    (
      await request(app)
        .post(path)
        .send({
          ...invoice,
          intake: { ...billedRental, packageAmountRupees: 2000 },
        })
    ).body.error.code,
  ).toBe("IDEMPOTENCY_CONFLICT");
  expect(db.invoice.create).toHaveBeenCalledOnce();
});

it("recovers finance transactions and prevents a stale retry after deletion", async () => {
  const path = "/api/v1/finance/transactions";
  seedFinance();
  const first = await request(app).post(path).send(finance);
  expect(first.status).toBe(201);
  db.idempotencyRecord.findUnique.mockResolvedValue(
    db.idempotencyRecord.create.mock.calls[0]![0].data,
  );
  db.financeTransaction.findUnique.mockResolvedValue({
    id,
    ...db.financeTransaction.create.mock.calls[0]![0].data,
  });
  expect(
    (await request(app).post(path).send(finance)).body.data.reference,
  ).toBe(first.body.data.reference);
  expect(
    (
      await request(app)
        .post(path)
        .send({ ...finance, amountRupees: 200 })
    ).body.error.code,
  ).toBe("IDEMPOTENCY_CONFLICT");
  db.financeTransaction.findUnique.mockResolvedValue(null);
  expect((await request(app).post(path).send(finance)).body.error.code).toBe(
    "IDEMPOTENCY_RESULT_UNAVAILABLE",
  );
  expect(db.financeTransaction.create).toHaveBeenCalledOnce();
});

it("reconciles a concurrent payment after a transaction conflict", async () => {
  const path = "/api/v1/invoices/" + id + "/payments";
  const first = await request(app)
    .post(path)
    .set("Idempotency-Key", key)
    .send(payment);
  expect(first.status).toBe(201);
  const fingerprint = db.idempotencyRecord.create.mock.calls[0]![0].data;
  db.$transaction.mockRejectedValueOnce({ code: "P2034" });
  db.idempotencyRecord.findUnique.mockResolvedValue(fingerprint);
  db.invoice.findUnique.mockResolvedValue({
    id,
    status: "PENDING",
    totalRupees: 1000,
    payments: [{ ...first.body.data.payment, externalReference: null }],
    reservation: { pickupAt: booking.pickupAt },
  });
  const retry = await request(app)
    .post(path)
    .set("Idempotency-Key", key)
    .send(payment);
  expect(retry.status).toBe(201);
  expect(retry.body.data.payment.reference).toBe(
    first.body.data.payment.reference,
  );
  expect(db.invoicePayment.create).toHaveBeenCalledOnce();
  expect(
    (
      await request(app)
        .post(path)
        .set("Idempotency-Key", key)
        .send({ ...payment, amountRupees: 400 })
    ).body.error.code,
  ).toBe("IDEMPOTENCY_CONFLICT");
});

it("retries uniqueness conflicts only a bounded number of times", async () => {
  db.$transaction.mockRejectedValue({ code: "P2002" });
  const result = await request(app)
    .post("/api/v1/reservations/intake")
    .send(reservation);
  expect(result.status).toBe(409);
  expect(db.$transaction).toHaveBeenCalledTimes(3);
});

it("does not retry an unrelated database failure", async () => {
  db.$transaction.mockRejectedValue({ code: "P1001" });
  const result = await request(app)
    .post("/api/v1/reservations/intake")
    .send(reservation);
  expect(result.status).toBe(503);
  expect(db.$transaction).toHaveBeenCalledOnce();
});

it("preserves legacy request IDs and rejects resurrection of an older deleted finance transaction", async () => {
  seedFinance();
  db.idempotencyRecord.findUnique.mockResolvedValue({
    scope: "finance-transaction",
    key,
    fingerprint: null,
  });
  db.financeTransaction.findUnique.mockResolvedValue(null);
  const response = await request(app)
    .post("/api/v1/finance/transactions")
    .send(finance);
  expect(response.status).toBe(409);
  expect(response.body.error.code).toBe("IDEMPOTENCY_RESULT_UNAVAILABLE");
  expect(db.financeTransaction.create).not.toHaveBeenCalled();
});
it("rejects a request ID owned by another actor", async () => {
  db.idempotencyRecord.findUnique.mockResolvedValue({ actorId: "other" });
  const work = async () => {
    throw new Error("work ran");
  };
  await expect(
    idempotentTransaction("scope", key, {}, work, "staff"),
  ).rejects.toThrow(
    "This request ID is already associated with another operation.",
  );
});
