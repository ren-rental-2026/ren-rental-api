import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id } from "../../support/route-test-context.js";

it("creates, reads and deletes own drafts", async () => {
  expect(
    (
      await request(app)
        .post("/api/v1/drafts")
        .send({ kind: "reservation", form: {} })
    ).status,
  ).toBe(201);
  db.intakeDraft.findFirst.mockResolvedValue({ id, kind: "reservation" });
  expect((await request(app).get("/api/v1/drafts/" + id)).body.data.id).toBe(
    id,
  );
  expect((await request(app).delete("/api/v1/drafts/" + id)).status).toBe(204);
  expect(db.intakeDraft.delete).toHaveBeenCalledWith({
    where: { id, ownerId: "staff" },
  });
});
