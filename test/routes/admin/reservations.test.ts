import { expect, it } from "vitest";
import request from "supertest";
import {
  app,
  db,
  id,
  key,
  rental,
  booking,
  billedRental,
} from "../../support/route-test-context.js";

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

it.each([undefined, "2020-01-01T00:00:00Z", "2099-01-01T00:00:00Z"])(
  "creates an unpaid intake with due date %s",
  async (dueAt) => {
    db.reservation.findUnique.mockResolvedValue({
      ...booking,
      status: "COMPLETED",
    });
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
