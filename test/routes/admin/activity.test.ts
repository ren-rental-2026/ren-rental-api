/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id, key } from "../../support/route-test-context.js";

const at = "2026-12-23T12:00:00.000Z";
const row = {
  id,
  actorId: "staff",
  module: "billing",
  action: "issued",
  entityId: key,
  reference: "INV-1",
  financial: true,
  details: { totalRupees: 1000 },
  createdAt: new Date(at),
};
const cursor = Buffer.from(JSON.stringify({ at, id })).toString("base64url");

it("returns an empty first page with default filters", async () => {
  db.$queryRaw.mockResolvedValue([]);
  const response = await request(app).get("/api/v1/admin/activity");
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ data: [], nextCursor: null });
  expect(db.$queryRaw).toHaveBeenCalledOnce();
});

it("paginates financial activity with a module and cursor", async () => {
  db.$queryRaw.mockResolvedValue([row, { ...row, id: key }]);
  const response = await request(app)
    .get("/api/v1/admin/activity")
    .query({ tab: "financial", module: "billing", limit: 1, cursor });
  expect(response.status).toBe(200);
  expect(response.body.data).toHaveLength(1);
  expect(
    JSON.parse(Buffer.from(response.body.nextCursor, "base64url").toString()),
  ).toEqual({ at, id });
  const values = db.$queryRaw.mock.calls[0].slice(1);
  expect(values).toEqual(expect.arrayContaining([true, "billing", at, id, 2]));
});

it("returns a final page without a cursor", async () => {
  db.$queryRaw.mockResolvedValue([row]);
  const response = await request(app)
    .get("/api/v1/admin/activity")
    .query({ limit: 1 });
  expect(response.body.nextCursor).toBeNull();
});

it.each([
  { cursor: "bad" },
  {
    cursor: Buffer.from(JSON.stringify({ at, id: "invalid" })).toString(
      "base64url",
    ),
  },
  { tab: "invalid" },
  { module: "invalid" },
  { limit: 0 },
  { limit: 101 },
  { extra: "x" },
])("rejects invalid query %s before reading the database", async (query) => {
  const response = await request(app)
    .get("/api/v1/admin/activity")
    .query(query);
  expect(response.status).toBe(400);
  expect(db.$queryRaw).not.toHaveBeenCalled();
});
