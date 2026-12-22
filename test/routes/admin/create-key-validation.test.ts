import { expect, it } from "vitest";
import request from "supertest";
import { app, db } from "../../support/route-test-context.js";

it.each(["/api/v1/vehicles", "/api/v1/customers", "/api/v1/pending-money"])(
  "validates an invalid key on %s",
  async (path) => {
    const body = path.endsWith("vehicles")
      ? {
          make: "Renault",
          model: "Triber",
          modelYear: 2026,
          registrationNumber: "TN01EL0007",
          seatCount: 7,
          transmission: "Manual",
          fuelType: "Petrol",
          dailyRateRupees: 2500,
        }
      : path.endsWith("customers")
        ? { fullName: "Person", phoneNumber: "9876543210" }
        : {
            name: "Person",
            partyType: "CUSTOMER",
            pendingSince: "2026-12-01",
            details: "Rent",
            amountRupees: 1000,
          };
    expect(
      (
        await request(app)
          .post(path)
          .set("Idempotency-Key", "invalid")
          .send(body)
      ).status,
    ).toBe(400);
    expect(db.idempotencyRecord.create).not.toHaveBeenCalled();
  },
);
