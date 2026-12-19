import { expect, it } from "vitest";
import request from "supertest";
import { app } from "../../support/route-test-context.js";

it.each(["reservation", "billing"])("returns %s form content", async (kind) => {
  const response = await request(app).get("/api/v1/admin/forms/" + kind);
  expect(response.status).toBe(200);
  expect(response.body.content.screens[kind]).toBeDefined();
  expect(response.body.content.vehicles.length).toBeGreaterThan(0);
});
it("rejects unknown forms", async () => {
  expect((await request(app).get("/api/v1/admin/forms/unknown")).status).toBe(
    404,
  );
});
