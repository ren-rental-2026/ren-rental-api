import { expect, it } from "vitest";
import request from "supertest";
import { app } from "../../support/route-test-context.js";

it.each(["customers", "vehicles", "reservations", "invoices", "drafts"])(
  "lists %s with pagination",
  async (route) => {
    const response = await request(app).get("/api/v1/" + route);
    expect(response.status).toBe(200);
    expect(response.body.pagination.total).toBe(0);
  },
);
