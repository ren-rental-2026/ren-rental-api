import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id } from "../../support/route-test-context.js";

it("uses search, status, month and sorting criteria", async () => {
  for (const route of ["reservations", "invoices"]) {
    const response = await request(app)
      .get("/api/v1/" + route)
      .query({
        search: "Person",
        year: 2027,
        month: 1,
        status: route === "invoices" ? "PENDING" : "CONFIRMED",
        sort: route === "invoices" ? "issuedAt" : "totalAmountRupees",
        order: "asc",
        page: 2,
      });
    expect(response.status).toBe(200);
    const args =
      db[route === "invoices" ? "invoice" : "reservation"].findMany.mock
        .calls[0][0];
    expect(args.skip).toBe(20);
    expect(args.where.OR).toHaveLength(route === "invoices" ? 4 : 3);
    expect(
      (
        await request(app)
          .get("/api/v1/" + route)
          .query({ year: 2027 })
      ).status,
    ).toBe(400);
  }
  expect(
    (await request(app).get("/api/v1/invoices").query({ reservationId: id }))
      .status,
  ).toBe(200);
  expect(
    (await request(app).get("/api/v1/customers").query({ search: "987" }))
      .status,
  ).toBe(200);
  expect(db.customer.findMany.mock.calls[0][0].where.OR).toHaveLength(3);
});
it("parses history and excludeVoid filters", async () => {
  const reservations = await request(app)
    .get("/api/v1/reservations")
    .query({ history: "1", year: 2027, month: 1 });
  expect(reservations.status).toBe(200);
  expect(db.reservation.findMany.mock.calls[0][0].where.pickupAt).toEqual({
    gte: new Date("2027-01-01T00:00:00.000Z"),
    lt: new Date("2027-02-01T00:00:00.000Z"),
  });
  const invoices = await request(app)
    .get("/api/v1/invoices")
    .query({ excludeVoid: "1" });
  expect(invoices.status).toBe(200);
  expect(db.invoice.findMany.mock.calls[0][0].where.AND).toEqual([
    { status: { not: "VOID" } },
  ]);
});

it("matches numeric invoice history searches within integer bounds", async () => {
  db.$queryRaw.mockResolvedValue([]);
  const response = await request(app)
    .get("/api/v1/invoices")
    .query({ history: "1", search: "1234" });
  expect(response.status).toBe(200);
  expect(db.invoice.findMany.mock.calls[0][0].where.OR).toContainEqual({
    totalRupees: 1234,
  });
  db.invoice.findMany.mockClear();
  const oversized = await request(app)
    .get("/api/v1/invoices")
    .query({ history: "1", search: "2147483648" });
  expect(oversized.status).toBe(200);
  expect(db.invoice.findMany.mock.calls[0][0].where.OR).not.toContainEqual({
    totalRupees: 2147483648,
  });
});
