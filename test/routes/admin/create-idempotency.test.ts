import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id, key } from "../../support/route-test-context.js";

const cases = [
  {
    path: "/api/v1/vehicles",
    model: "vehicle" as const,
    body: {
      make: "Renault",
      model: "Triber",
      modelYear: 2026,
      registrationNumber: "TN01EL0007",
      seatCount: 7,
      transmission: "Manual",
      fuelType: "Petrol",
      dailyRateRupees: 2500,
    },
  },
  {
    path: "/api/v1/customers",
    model: "customer" as const,
    body: {
      fullName: "Person",
      phoneNumber: "9876543210",
    },
  },
  {
    path: "/api/v1/pending-money",
    model: "pendingMoneyEntry" as const,
    body: {
      name: "Person",
      partyType: "CUSTOMER",
      pendingSince: "2026-12-01",
      details: "Rent",
      amountRupees: 1000,
    },
  },
];
it.each(cases)(
  "replays and validates $model creation",
  async ({ path, model, body }) => {
    const record = {
      id,
      ...body,
      pendingSince: new Date("2026-12-01T00:00:00Z"),
      active: true,
      deletedAt: null,
      paidAt: null,
      status: "PENDING",
    };
    db[model].create.mockResolvedValue(record);
    if (model === "customer") db[model].findUnique.mockResolvedValueOnce(null);
    const first = await request(app)
      .post(path)
      .set("Idempotency-Key", key)
      .send(body);
    expect(first.status).toBe(201);
    const stored = db.idempotencyRecord.create.mock.calls[0]![0].data;
    expect(stored.resultId).toBe(id);
    db.idempotencyRecord.findUnique.mockResolvedValue(stored);
    db[model].findUnique.mockResolvedValue(record);
    expect(
      (await request(app).post(path).set("Idempotency-Key", key).send(body))
        .status,
    ).toBe(201);
    const changed = {
      ...body,
      ...(model === "vehicle"
        ? { model: "Other" }
        : model === "customer"
          ? { fullName: "Other" }
          : { name: "Other" }),
    };
    expect(
      (await request(app).post(path).set("Idempotency-Key", key).send(changed))
        .body.error.code,
    ).toBe("IDEMPOTENCY_CONFLICT");
    if (model === "vehicle") {
      db.vehicle.findUnique.mockResolvedValue({ ...record, active: false });
      expect(
        (await request(app).post(path).set("Idempotency-Key", key).send(body))
          .body.error.code,
      ).toBe("IDEMPOTENCY_RESULT_UNAVAILABLE");
    }
    if (model === "pendingMoneyEntry") {
      db.pendingMoneyEntry.findUnique.mockResolvedValue({
        ...record,
        deletedAt: new Date(),
      });
      expect(
        (await request(app).post(path).set("Idempotency-Key", key).send(body))
          .body.error.code,
      ).toBe("IDEMPOTENCY_RESULT_UNAVAILABLE");
    }
    db[model].findUnique.mockResolvedValue(null);
    expect(
      (await request(app).post(path).set("Idempotency-Key", key).send(body))
        .body.error.code,
    ).toBe("IDEMPOTENCY_RESULT_UNAVAILABLE");
    db.idempotencyRecord.findUnique.mockResolvedValue({
      ...stored,
      resultId: null,
    });
    expect(
      (await request(app).post(path).set("Idempotency-Key", key).send(body))
        .body.error.code,
    ).toBe("IDEMPOTENCY_RESULT_UNAVAILABLE");
    expect(db[model].create).toHaveBeenCalledOnce();
  },
);
