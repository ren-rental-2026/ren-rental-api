/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id } from "../../support/route-test-context.js";

const vehicle = {
  id,
  make: "Renault",
  model: "Triber",
  variant: "Techno",
  modelYear: 2026,
  registrationNumber: "TN01EL0007",
  seatCount: 7,
  transmission: "Manual",
  fuelType: "Petrol",
  dailyRateRupees: 2500,
  _count: { reservations: 0 },
  reservations: [],
};
const input = {
  make: vehicle.make,
  model: vehicle.model,
  variant: vehicle.variant,
  modelYear: vehicle.modelYear,
  registrationNumber: "tn 01 el 0007",
  seatCount: 7,
  transmission: "Manual",
  fuelType: "Petrol",
  dailyRateRupees: 2500,
};

it("creates a validated vehicle and normalizes registration", async () => {
  db.vehicle.create.mockResolvedValue(vehicle);
  const response = await request(app).post("/api/v1/vehicles").send(input);
  expect(response.status).toBe(201);
  expect(response.body.data.availability).toBe("AVAILABLE");
  expect(db.vehicle.create).toHaveBeenCalledWith({
    data: { ...input, registrationNumber: vehicle.registrationNumber },
  });
  expect(
    (
      await request(app)
        .post("/api/v1/vehicles")
        .send({ ...input, imageUrl: "ftp://example.com" })
    ).status,
  ).toBe(400);
});

it("retrieves a vehicle with computed availability or returns not found", async () => {
  db.vehicle.findUnique
    .mockResolvedValueOnce(vehicle)
    .mockResolvedValueOnce(null);
  const found = await request(app).get("/api/v1/vehicles/" + id);
  expect(found.body.data).toMatchObject({ id, availability: "AVAILABLE" });
  expect((await request(app).get("/api/v1/vehicles/" + id)).status).toBe(404);
  expect((await request(app).get("/api/v1/vehicles/bad")).status).toBe(400);
});

it("updates only changed fields and returns the updated view", async () => {
  db.vehicle.findUnique.mockResolvedValue({ id });
  db.vehicle.update.mockResolvedValue({ ...vehicle, seatCount: 6 });
  const response = await request(app)
    .patch("/api/v1/vehicles/" + id)
    .send({ seatCount: 6 });
  expect(response.status).toBe(200);
  expect(response.body.data).toMatchObject({ id, seatCount: 6 });
  expect(db.vehicle.update).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id }, data: { seatCount: 6 } }),
  );
});

it("archives vehicles without removing history and protects bookings", async () => {
  db.vehicle.updateMany
    .mockResolvedValueOnce({ count: 1 })
    .mockResolvedValue({ count: 0 });
  expect((await request(app).delete("/api/v1/vehicles/" + id)).status).toBe(
    204,
  );
  db.vehicle.findUnique
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ active: true })
    .mockResolvedValueOnce({ active: false });
  expect((await request(app).delete("/api/v1/vehicles/" + id)).status).toBe(
    404,
  );
  expect((await request(app).delete("/api/v1/vehicles/" + id)).status).toBe(
    409,
  );
  expect((await request(app).delete("/api/v1/vehicles/" + id)).status).toBe(
    204,
  );
  expect(db.vehicle.updateMany).toHaveBeenCalledWith(
    expect.objectContaining({ data: { active: false } }),
  );
});
