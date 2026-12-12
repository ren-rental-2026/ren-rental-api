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
