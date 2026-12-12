import { expect, it } from "vitest";
import request from "supertest";
import { app, db } from "../../support/route-test-context.js";

it("captures callback details and optional values", async () => {
  for (const extras of [{}, { name: "Person", email: "p@example.com" }]) {
    const response = await request(app)
      .post("/api/v1/inquiries/callback")
      .send({ mobile: "9876543210", travelDate: "2099-01-01", ...extras });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe("RECEIVED");
  }
  expect(db.customerInquiry.create.mock.calls[0][0].data.name).toBeNull();
});
