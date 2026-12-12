import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id } from "../../support/route-test-context.js";

it("creates, reads and edits customers while rejecting duplicates and empty edits", async () => {
  const body = { fullName: "Person", phoneNumber: "9876543210" };
  expect((await request(app).post("/api/v1/customers").send(body)).status).toBe(
    201,
  );
  expect((await request(app).get("/api/v1/customers/" + id)).status).toBe(404);
  db.customer.findUnique.mockResolvedValue({ id, ...body });
  expect((await request(app).post("/api/v1/customers").send(body)).status).toBe(
    409,
  );
  expect(
    (await request(app).get("/api/v1/customers/" + id)).body.data.fullName,
  ).toBe("Person");
  expect(
    (
      await request(app)
        .patch("/api/v1/customers/" + id)
        .send({ fullName: "Updated" })
    ).body.data.fullName,
  ).toBe("Updated");
  expect(
    (
      await request(app)
        .patch("/api/v1/customers/" + id)
        .send({})
    ).status,
  ).toBe(400);
});
