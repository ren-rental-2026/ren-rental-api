import { beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
let app: (typeof import("../src/app.js"))["app"];
beforeAll(async () => {
  process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
  ({ app } = await import("../src/app.js"));
});
describe("public API", () => {
  it("responds to health checks without querying the database", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
  });
  it("serves homepage content from the bundled content source", async () => {
    const response = await request(app).get("/api/v1/content/home");
    expect(response.status).toBe(200);
    expect(response.body.data.content.plans.length).toBeGreaterThan(0);
    expect(response.body.data.content.founders.title).toBe("Meet the Team");
    expect(response.body.data.content.founders.founders).toHaveLength(6);
  });
  it("returns not-found for unknown content and the retired founders endpoint", async () => {
    for (const key of ["unknown", "founders"]) {
      const response = await request(app).get("/api/v1/content/" + key);
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe("CONTENT_NOT_FOUND");
    }
  });
});
