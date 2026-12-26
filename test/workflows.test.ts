/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { beforeEach, expect, it, vi } from "vitest";
import request from "supertest";
import type { RequestHandler } from "express";
const db = vi.hoisted(() => ({
  adminActivity: { create: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  idempotencyRecord: { findUnique: vi.fn(), create: vi.fn() },
  reservation: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  vehicle: { findUnique: vi.fn() },
  invoice: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  invoicePayment: { create: vi.fn() },
  intakeDraft: {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  customer: { update: vi.fn() },
}));
vi.mock("../src/lib/prisma.js", () => ({
  prisma: db,
  databaseRequestContext: (_req, _res, next) => next(),
}));
vi.mock("../src/middleware/access.js", () => ({
  requireAccess: ((_req, res, next) => {
    res.locals.actorId = "staff-a";
    next();
  }) satisfies RequestHandler,
  requirePermission: () =>
    ((_req, _res, next) => next()) satisfies RequestHandler,
  requirePermissionForMethod: () =>
    ((_req, _res, next) => next()) satisfies RequestHandler,
}));
import { app } from "../src/app.js";
const id = "11111111-1111-4111-8111-111111111111";
const key = "33333333-3333-4333-8333-333333333333";
const reservation = {
  customerId: id,
  vehicleId: "22222222-2222-4222-8222-222222222222",
  pickupAt: "2027-01-01T00:00:00Z",
  returnAt: "2027-01-02T00:00:00Z",
  pickupLocation: "Komarapalayam",
  destination: "Salem",
  terrain: "highway",
  plannedDistanceKm: 100,
  billingScheme: "DAY",
  dailyRateRupees: 2000,
  extraHourRateRupees: 100,
  advancePaidRupees: 500,
  securityDepositRupees: 0,
  paymentMethod: "CASH",
  currency: "INR",
  dispatchChecks: [],
};
beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (work) =>
    typeof work === "function" ? work(db) : Promise.all(work),
  );
  db.idempotencyRecord.findUnique.mockResolvedValue(null);
  db.$queryRaw.mockResolvedValue([{ lastNumber: 1 }]);
  db.reservation.findUnique.mockResolvedValue({
    ...reservation,
    id,
    status: "CONFIRMED",
    totalAmountRupees: 2000,
    pickupAt: new Date(reservation.pickupAt),
    returnAt: new Date(reservation.returnAt),
    createdAt: new Date(),
    updatedAt: new Date(),
    customer: {
      fullName: "Customer",
      phoneNumber: "9876543210",
      email: null,
      governmentId: "private",
    },
    vehicle: { id: reservation.vehicleId },
  });
  db.reservation.findFirst.mockResolvedValue(null);
  db.invoice.findFirst.mockResolvedValue(null);
  db.vehicle.findUnique.mockResolvedValue({ active: true });
  db.reservation.create.mockImplementation(async (args) => args.data);
  db.reservation.update.mockImplementation(async (args) => args.data);
  db.invoice.findUnique.mockImplementation(async ({ where }) => {
    if (where.intakeRequestId) return null;
    return {
      id,
      status: "PENDING",
      totalRupees: 1000,
      dueAt: new Date(0),
      payments: [],
      reservation: { pickupAt: new Date(reservation.pickupAt) },
    };
  });
  db.invoice.update.mockImplementation(async (args) => ({
    id,
    dueAt: new Date(0),
    ...args.data,
  }));
  db.invoice.create.mockImplementation(async (args) => args.data);
  db.invoicePayment.create.mockImplementation(async (args) => args.data);
});
it("creates a priced reservation using a serializable overlap check", async () => {
  const result = await request(app)
    .post("/api/v1/reservations")
    .send(reservation);
  expect(result.status).toBe(201);
  expect(result.body.data.totalAmountRupees).toBe(2000);
  expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
    isolationLevel: "Serializable",
    timeout: 10_000,
  });
});
it("rejects overlapping or inactive vehicles", async () => {
  db.reservation.findFirst.mockResolvedValue({ id });
  expect(
    (await request(app).post("/api/v1/reservations").send(reservation)).status,
  ).toBe(409);
  db.reservation.findFirst.mockResolvedValue(null);
  db.vehicle.findUnique.mockResolvedValue({ active: false });
  expect(
    (await request(app).post("/api/v1/reservations").send(reservation)).status,
  ).toBe(409);
  expect(db.reservation.create).not.toHaveBeenCalled();
});
it("validates partial edits against the stored dates and advance", async () => {
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id)
        .send({ returnAt: "2026-01-01T00:00:00Z" })
    ).status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id)
        .send({ dailyRateRupees: 100 })
    ).status,
  ).toBe(400);
  expect(db.reservation.update).not.toHaveBeenCalled();
  const result = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ destination: "Erode" });
  expect(result.status).toBe(200);
  expect(db.reservation.update.mock.calls[0]?.[0].data).toEqual({
    destination: "Erode",
    totalAmountRupees: 2000,
  });
});
it("blocks edits to closed reservations", async () => {
  db.reservation.findUnique.mockResolvedValue({ status: "COMPLETED" });
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id)
        .send({ destination: "Erode" })
    ).status,
  ).toBe(409);
});
it("guards lifecycle updates against stale records", async () => {
  db.reservation.findUnique.mockResolvedValueOnce({ status: "COMPLETED" });
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id + "/status")
        .send({ status: "COMPLETED" })
    ).status,
  ).toBe(409);
  expect(
    (
      await request(app)
        .patch("/api/v1/reservations/" + id + "/status")
        .send({ status: "COMPLETED" })
    ).status,
  ).toBe(200);
  expect(db.reservation.update.mock.calls[0]?.[0].where).toMatchObject({
    id,
    status: "CONFIRMED",
    updatedAt: expect.any(Date),
  });
});
it("requires payment idempotency and rejects overpayment", async () => {
  const path = "/api/v1/invoices/" + id + "/payments";
  expect(
    (await request(app).post(path).send({ method: "CASH", amountRupees: 100 }))
      .status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .post(path)
        .set("Idempotency-Key", key)
        .send({ method: "CASH", amountRupees: 1001 })
    ).status,
  ).toBe(400);
  expect(db.invoicePayment.create).not.toHaveBeenCalled();
});
it("keeps partial payment invoices pending until the balance is paid", async () => {
  const result = await request(app)
    .post("/api/v1/invoices/" + id + "/payments")
    .set("Idempotency-Key", key)
    .send({ method: "UPI", amountRupees: 400 });
  expect(result.status).toBe(201);
  expect(result.body.data.invoice.status).toBe("PENDING");
  expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
    isolationLevel: "Serializable",
    timeout: 10_000,
  });
});
it("returns a repeated payment without inserting again and detects key reuse", async () => {
  db.invoice.findUnique.mockResolvedValue({
    id,
    status: "PAID",
    totalRupees: 1000,
    dueAt: null,
    payments: [
      {
        idempotencyKey: key,
        amountRupees: 1000,
        method: "CASH",
        collection: "AFTER_RETURN",
        externalReference: null,
      },
    ],
  });
  const path = "/api/v1/invoices/" + id + "/payments";
  expect(
    (
      await request(app)
        .post(path)
        .set("Idempotency-Key", key)
        .send({ method: "CASH", amountRupees: 1000 })
    ).status,
  ).toBe(201);
  expect(
    (
      await request(app)
        .post(path)
        .set("Idempotency-Key", key)
        .send({ method: "CASH", amountRupees: 500 })
    ).status,
  ).toBe(409);
  expect(db.invoicePayment.create).not.toHaveBeenCalled();
});
it("creates intake snapshots and calculated payment records", async () => {
  db.reservation.findUnique.mockResolvedValue({
    ...reservation,
    id,
    status: "COMPLETED",
    totalAmountRupees: 2000,
    pickupAt: new Date(reservation.pickupAt),
    returnAt: new Date(reservation.returnAt),
    createdAt: new Date(),
    updatedAt: new Date(),
    customer: { fullName: "Customer", phoneNumber: "9876543210", email: null },
    vehicle: { id: reservation.vehicleId },
  });
  const result = await request(app)
    .post("/api/v1/invoices/intake")
    .send({
      requestId: "33333333-3333-4333-8333-333333333333",
      reservationId: id,
      intake: {
        createdBy: "4648",
        referredBy: "booked-from-web",
        billTo: "OWNER",
        pickupAt: reservation.pickupAt,
        returnAt: reservation.returnAt,
        billingScheme: "PACKAGE",
        packageAmountRupees: 1000,
        paymentMethod: "UPI",
        advancePaidRupees: 400,
        returnPaidRupees: 600,
      },
    });
  expect(result.status).toBe(201);
  expect(result.body.data.status).toBe("PAID");
  expect(result.body.data.payments.create).toHaveLength(2);
  expect(result.body.data.customerSnapshot).not.toHaveProperty("governmentId");
  expect(result.body.data.intakeSnapshot).toMatchObject({
    createdBy: "4648",
    referredBy: "booked-from-web",
    billTo: "OWNER",
  });
  expect(result.body.data.billTo).toBe("OWNER");
});
it("voids unpaid invoices but never invoices with payments", async () => {
  expect(
    (
      await request(app)
        .post("/api/v1/invoices/" + id + "/void")
        .send({ reason: "Entry error" })
    ).status,
  ).toBe(200);
  db.invoice.findUnique.mockResolvedValue({
    id,
    status: "PAID",
    payments: [],
  });
  expect(
    (
      await request(app)
        .post("/api/v1/invoices/" + id + "/void")
        .send({ reason: "Entry error" })
    ).status,
  ).toBe(409);
  db.invoice.findUnique.mockResolvedValue({
    id,
    status: "PENDING",
    payments: [{ amountRupees: 1 }],
  });
  expect(
    (
      await request(app)
        .post("/api/v1/invoices/" + id + "/void")
        .send({ reason: "Entry error" })
    ).status,
  ).toBe(409);
});
it("limits draft reads and writes to the authenticated owner", async () => {
  db.intakeDraft.findFirst.mockResolvedValue(null);
  expect((await request(app).get("/api/v1/drafts/" + id)).status).toBe(404);
  expect(db.intakeDraft.findFirst).toHaveBeenCalledWith({
    where: { id, ownerId: "staff-a" },
  });
  db.intakeDraft.update.mockResolvedValue({ id });
  expect(
    (
      await request(app)
        .put("/api/v1/drafts/" + id)
        .send({
          kind: "billing",
          form: {},
          customCharges: [{ id: "x", label: "Parking", amount: "100" }],
        })
    ).status,
  ).toBe(200);
  expect(db.intakeDraft.update.mock.calls[0]?.[0].where).toEqual({
    id,
    ownerId: "staff-a",
  });
});
it("maps database conflicts to safe retry responses", async () => {
  db.$transaction.mockRejectedValue({
    code: "P2034",
    message: "private database details",
  });
  const result = await request(app)
    .post("/api/v1/reservations")
    .send(reservation);
  expect(result.status).toBe(409);
  expect(result.body.error.code).toBe("CONCURRENT_WRITE");
  expect(JSON.stringify(result.body)).not.toContain("private database details");
});
