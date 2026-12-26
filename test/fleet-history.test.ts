import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id, key } from "./support/route-test-context.js";

const vehicle = {
  id,
  make: "Renault",
  model: "Triber",
  modelYear: 2026,
  registrationNumber: "TN01EL0007",
  active: true,
  dailyRateRupees: null,
  _count: { reservations: 0 },
  reservations: [{ dailyRateRupees: 2500 }],
};
it("lists fleet history with availability counts and paginated IDs", async () => {
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    return sql.includes("GROUP BY rented")
      ? [
          { rented: true, count: 1n },
          { rented: false, count: 2n },
        ]
      : [{ id }];
  });
  db.vehicle.findMany.mockResolvedValue([vehicle]);
  const response = await request(app).get(
    "/api/v1/vehicles?history=1&page=1&pageSize=5&status=AVAILABLE&search=Triber",
  );
  expect(response.status).toBe(200);
  expect(response.body.history.counts).toEqual({
    ON_RENT: 1,
    AVAILABLE: 2,
    ALL: 3,
  });
  expect(response.body.data[0]).toMatchObject({
    id,
    availability: "AVAILABLE",
    dailyRateRupees: 2500,
  });
  expect(response.body.pagination.total).toBe(2);
});
it("handles vehicle details, edits and archive conflicts", async () => {
  db.vehicle.findUnique.mockResolvedValueOnce(null).mockResolvedValue(vehicle);
  expect((await request(app).get("/api/v1/vehicles/" + id)).status).toBe(404);
  expect((await request(app).get("/api/v1/vehicles/" + id)).body.data.id).toBe(
    id,
  );
  db.vehicle.update.mockResolvedValue(vehicle);
  expect(
    (
      await request(app)
        .patch("/api/v1/vehicles/" + id)
        .send({ model: "Triber" })
    ).status,
  ).toBe(200);
  db.vehicle.updateMany.mockResolvedValue({ count: 0 });
  expect((await request(app).delete("/api/v1/vehicles/" + id)).status).toBe(
    409,
  );
  db.vehicle.findUnique
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ active: false });
  expect((await request(app).delete("/api/v1/vehicles/" + key)).status).toBe(
    404,
  );
  expect((await request(app).delete("/api/v1/vehicles/" + key)).status).toBe(
    204,
  );
  expect(
    (
      await request(app)
        .patch("/api/v1/vehicles/" + id)
        .send({})
    ).status,
  ).toBe(400);
  db.vehicle.findUnique.mockResolvedValue(null);
  expect(
    (
      await request(app)
        .patch("/api/v1/vehicles/" + id)
        .send({ model: "X" })
    ).status,
  ).toBe(404);
});

it("supports legacy and paginated fleet lists and all availability filters", async () => {
  db.vehicle.findMany.mockResolvedValue([vehicle]);
  db.vehicle.count.mockResolvedValue(1);
  expect(
    (await request(app).get("/api/v1/vehicles")).body.pagination.total,
  ).toBe(1);
  expect(
    (await request(app).get("/api/v1/vehicles?page=1")).body.pagination
      .pageSize,
  ).toBe(20);
  for (const status of ["", "&status=ON_RENT", "&status=AVAILABLE"]) {
    db.$queryRaw.mockResolvedValueOnce([{ id }]).mockResolvedValueOnce([]);
    const response = await request(app).get(
      "/api/v1/vehicles?history=1&page=1" + status,
    );
    expect(response.status).toBe(200);
    expect(response.body.history.counts.ALL).toBe(0);
  }
});
