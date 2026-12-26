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

it("lists compact reservation rows and includes summary and pagination data", async () => {
  const rows = [
    {
      ...booking,
      reference: "20270101_20270102_1",
      vehicleName: "Renault Triber RXT (2026)",
      vehicleRegistrationNumber: "TN 34 MC 7845",
      totalAmountRupees: 7500,
      vehicleId: key,
      pickupLocation: "Town",
      securityDepositRupees: 5000,
      invoices: [{ id, reference: "INV-1", status: "PENDING" }],
    },
    {
      ...booking,
      id: key,
      reference: "RR-2",
      status: "COMPLETED",
      vehicleId: id,
      pickupLocation: "",
      securityDepositRupees: 1000,
      invoices: [],
    },
  ];
  db.reservation.findMany.mockResolvedValueOnce(rows);
  db.reservation.count.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
  db.reservation.aggregate.mockResolvedValueOnce({
    _sum: { securityDepositRupees: 5000 },
  });
  db.reservation.groupBy.mockResolvedValueOnce([{ vehicleId: key }]);
  db.reservation.findMany.mockResolvedValueOnce([{ pickupLocation: "Town" }]);

  const response = await request(app).get("/api/v1/reservations");

  expect(response.status).toBe(200);
  expect(response.body.data).toHaveLength(2);
  expect(response.body.data[0]).toMatchObject({
    displayReference: "20270101_20270102",
    reference: "20270101_20270102_1",
  });
  expect(response.body.data[0]).not.toHaveProperty("vehicleId");
  expect(response.body.data[0]).not.toHaveProperty("pickupLocation");
  expect(response.body.data[0]).not.toHaveProperty("securityDepositRupees");
  expect(response.body.summary).toEqual({
    totalCount: 2,
    vehicleCount: 1,
    confirmedCount: 1,
    depositsHeldInRupees: 5000,
    pickupLocations: ["Town"],
  });
  expect(response.body.pagination).toEqual({
    page: 1,
    pageSize: 20,
    total: 2,
    totalPages: 1,
  });

  db.reservation.findMany.mockResolvedValueOnce([rows[0]]);
  db.reservation.count.mockResolvedValueOnce(21);
  const paginated = await request(app).get(
    "/api/v1/reservations?page=2&pageSize=10&sort=pickupAt&order=asc&status=CONFIRMED&search=Person&year=2027&month=1",
  );
  expect(paginated.status).toBe(200);
  expect(paginated.body.pagination).toEqual({
    page: 2,
    pageSize: 10,
    total: 21,
    totalPages: 3,
  });
  expect(db.reservation.findMany).toHaveBeenNthCalledWith(
    3,
    expect.objectContaining({ skip: 10, take: 10 }),
  );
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
    expect(response.body.data.status).toBe("PENDING");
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

it("updates customer, vehicle, attribution, and payment details together", async () => {
  db.$queryRaw.mockResolvedValueOnce([{ id: key }]);
  db.vehicle.findUnique.mockResolvedValue({
    id: key,
    active: true,
    make: "Renault",
    model: "Triber",
    variant: "RXT",
    modelYear: 2026,
    registrationNumber: "TN 01 AA 1234",
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({
      customer: {
        fullName: "Updated Person",
        phoneNumber: "9876543211",
        email: "updated@example.com",
        governmentId: "ID-123",
        emergencyPhone: "9876543212",
      },
      vehicleRegistrationNumber: "tn 01 aa 1234",
      takenBy: "OWNER",
      selfDrive: true,
      createdBy: "9432",
      referredBy: "booked-from-web",
      paymentMethod: "UPI",
      paymentCollection: "AT_BOOKING",
      advancePaidRupees: 100,
      securityDepositRupees: 0,
      dispatchChecks: ["advance-deposit-secured"],
      destination: "Erode",
    });

  expect(response.status).toBe(200);
  expect(db.customer.upsert).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { phoneNumber: "9876543211" },
      create: expect.objectContaining({ fullName: "Updated Person" }),
    }),
  );
  expect(response.body.data).toMatchObject({
    customerId: id,
    customerSnapshot: { fullName: "Updated Person" },
    vehicleId: key,
    vehicleName: "Renault Triber RXT (2026)",
    vehicleRegistrationNumber: "TN 01 AA 1234",
    takenBy: "OWNER",
    selfDrive: true,
    createdBy: "9432",
    referredBy: "booked-from-web",
    paymentMethod: "UPI",
    paymentCollection: "AT_BOOKING",
    destination: "Erode",
  });
});

it("allows an unpaid reservation edit to clear its payment method", async () => {
  db.reservation.findUnique.mockResolvedValueOnce({
    ...booking,
    paymentMethod: null,
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ paymentMethod: null, paymentCollection: "AT_PICKUP" });

  expect(response.status).toBe(200);
  expect(response.body.data.paymentMethod).toBeNull();
  expect(response.body.data.paymentCollection).toBe("AT_PICKUP");
});

it("preserves an unset payment method when updating another reservation field", async () => {
  db.reservation.findUnique.mockResolvedValueOnce({
    ...booking,
    paymentMethod: null,
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ destination: "Erode" });

  expect(response.status).toBe(200);
  expect(response.body.data.destination).toBe("Erode");
  expect(db.reservation.update.mock.calls[0]?.[0].data).not.toHaveProperty(
    "paymentMethod",
  );
});

it("rejects inconsistent payment details during reservation edits", async () => {
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({
      paymentMethod: null,
      paymentCollection: "AT_PICKUP",
      advancePaidRupees: 100,
    });

  expect(response.status).toBe(400);
  expect(response.body.error.code).toBe("INVALID_PAYMENT_DETAILS");
});

it("rejects ambiguous and unavailable vehicle selections when editing", async () => {
  db.$queryRaw.mockResolvedValueOnce([{ id }, { id: key }]);
  const ambiguous = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ vehicleRegistrationNumber: "TN 01 AA 1234" });
  expect(ambiguous.status).toBe(409);
  expect(ambiguous.body.error.code).toBe("AMBIGUOUS_VEHICLE");

  db.$queryRaw.mockResolvedValueOnce([]);
  const missing = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ vehicleRegistrationNumber: "TN 01 AA 9999" });
  expect(missing.status).toBe(409);
  expect(missing.body.error.code).toBe("VEHICLE_UNAVAILABLE");
});

it("validates a cleared payment method against a previously saved method", async () => {
  db.reservation.findUnique.mockResolvedValueOnce({
    ...booking,
    paymentMethod: "CASH",
    paymentCollection: "AT_PICKUP",
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ paymentMethod: null, paymentCollection: "AT_PICKUP" });
  expect(response.status).toBe(200);
  expect(response.body.data.paymentMethod).toBeNull();
});

it("keeps an unset payment method when the stored reservation has none", async () => {
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    paymentMethod: null,
    paymentCollection: "AT_PICKUP",
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ destination: "Erode" });
  expect(response.status).toBe(200);
  expect(db.reservation.update.mock.calls[0]?.[0].data).not.toHaveProperty(
    "paymentMethod",
  );
});

it("accepts clearing an already unset payment method", async () => {
  db.reservation.findUnique.mockResolvedValue({
    ...booking,
    paymentMethod: null,
    paymentCollection: "AT_PICKUP",
  });
  const response = await request(app)
    .patch("/api/v1/reservations/" + id)
    .send({ paymentMethod: null });
  expect(response.status).toBe(200);
  expect(response.body.data.paymentMethod).toBeNull();
});
it("limits billing lookup and writes reservations without an actor", async () => {
  const {
    getReservation,
    updateReservation,
    completeReservation,
    cancelReservation,
  } = await import("../../../src/services/admin/reservation-service.js");
  await getReservation(id, { forBilling: true, canCreateInvoice: false });
  expect(db.reservation.findUnique).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id, OR: [{ invoices: { some: {} } }] },
    }),
  );
  const updated = await updateReservation(id, { destination: "Erode" });
  expect(updated.destination).toBe("Erode");
  const completed = await completeReservation(id);
  expect(completed.status).toBe("COMPLETED");
  const cancelled = await cancelReservation(id, "Changed plans");
  expect(cancelled.status).toBe("CANCELLED");
  expect(db.adminActivity.create).not.toHaveBeenCalled();
});
