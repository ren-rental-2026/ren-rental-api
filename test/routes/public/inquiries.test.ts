import { expect, it } from "vitest";
import request from "supertest";
import { app, db } from "../../support/route-test-context.js";

it("captures callback details and optional values", async () => {
  const requestIds = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
  ];
  for (const [index, extras] of [
    {},
    { name: "Person", email: "p@example.com" },
  ].entries()) {
    const response = await request(app)
      .post("/api/v1/inquiries/callback")
      .send({
        requestId: requestIds[index],
        mobile: "9876543210",
        travelDate: "2099-01-01",
        ...extras,
      });
    expect(response.status).toBe(201);
    expect(response.body.data.status).toBe("RECEIVED");
    expect(response.body.data.requestId).toBe(requestIds[index]);
  }
  expect(db.customerInquiry.create.mock.calls[0][0].data.name).toBeNull();
});
