import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id, key } from "../../support/route-test-context.js";

it("lists active fleet vehicles with availability derived from active trips", async () => {
  db.vehicle.findMany.mockResolvedValue([
    {
      id,
      make: "Renault",
      model: "Triber",
      _count: { reservations: 1 },
      reservations: [{ dailyRateRupees: 2500 }],
    },
    {
      id: key,
      make: "Tata",
      model: "Punch",
      _count: { reservations: 0 },
      reservations: [],
    },
  ]);
  db.vehicle.count.mockResolvedValue(2);
  const response = await request(app).get("/api/v1/vehicles");
  expect(response.status).toBe(200);
  expect(response.body.data).toEqual([
    {
      id,
      make: "Renault",
      model: "Triber",
      availability: "ON_RENT",
      dailyRateRupees: 2500,
    },
    {
      id: key,
      make: "Tata",
      model: "Punch",
      availability: "AVAILABLE",
      dailyRateRupees: null,
    },
  ]);
  expect(response.body.pagination.total).toBe(2);
  expect(db.vehicle.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { active: true },
      include: {
        _count: {
          select: {
            reservations: {
              where: {
                status: "CONFIRMED",
                pickupAt: { lte: expect.any(Date) },
                returnAt: { gt: expect.any(Date) },
              },
            },
          },
        },
        reservations: {
          where: {
            billingScheme: "DAY",
            status: { in: ["CONFIRMED", "COMPLETED"] },
            dailyRateRupees: { not: null },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { dailyRateRupees: true },
        },
      },
    }),
  );
});

it("paginates the vehicle collection only when pagination is requested", async () => {
  db.vehicle.count.mockResolvedValue(41);

  const secondPage = await request(app)
    .get("/api/v1/vehicles")
    .query({ page: 2 });
  expect(secondPage.status).toBe(200);
  expect(secondPage.body.pagination).toEqual({
    page: 2,
    pageSize: 20,
    total: 41,
    totalPages: 3,
  });
  expect(db.vehicle.findMany.mock.calls[0][0]).toEqual(
    expect.objectContaining({ skip: 20, take: 20 }),
  );

  const firstPage = await request(app)
    .get("/api/v1/vehicles")
    .query({ pageSize: 10 });
  expect(firstPage.status).toBe(200);
  expect(firstPage.body.pagination).toEqual({
    page: 1,
    pageSize: 10,
    total: 41,
    totalPages: 5,
  });
  expect(db.vehicle.findMany.mock.calls[1][0]).toEqual(
    expect.objectContaining({ skip: 0, take: 10 }),
  );
});

it("validates vehicle updates and handles missing vehicles", async () => {
  const invalid = await request(app)
    .patch("/api/v1/vehicles/" + id)
    .send({});
  expect(invalid.status).toBe(400);
  db.vehicle.findUnique.mockResolvedValue(null);
  const missing = await request(app)
    .patch("/api/v1/vehicles/" + id)
    .send({ seatCount: 7 });
  expect(missing.status).toBe(404);
  expect(db.vehicle.update).not.toHaveBeenCalled();
});
