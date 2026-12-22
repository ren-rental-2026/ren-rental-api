import { expect, it } from "vitest";
import request from "supertest";
import { app } from "../../support/route-test-context.js";

it("serves vehicle form content without caching", async () => {
  const response = await request(app).get("/api/v1/admin/forms/vehicle");
  expect(response.status).toBe(200);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(
    response.body.content.tabs.map((tab: { id: string }) => tab.id),
  ).toContain("specifications");
});
