import { expect, it } from "vitest";
import request from "supertest";
import {
  app,
  db,
  id,
  key,
  setRouteTestActorId,
} from "./support/route-test-context.js";

it("only confirms owned recovery records with matching scope and permission", async () => {
  db.idempotencyRecord.findUnique.mockResolvedValue({ actorId: "staff" });
  expect(
    (await request(app).get("/api/v1/admin/recovery/reservation/" + key)).body
      .data.status,
  ).toBe("COMPLETED");
  db.idempotencyRecord.findUnique.mockResolvedValue({ actorId: "other" });
  expect(
    (
      await request(app).get(
        "/api/v1/admin/recovery/invoice-payment/" + key + "?invoiceId=" + id,
      )
    ).body.data.status,
  ).toBe("UNCONFIRMED");
  expect(db.idempotencyRecord.findUnique).toHaveBeenCalledWith({
    where: { scope_key: { scope: "invoice-payment:" + id, key } },
    select: { actorId: true },
  });
  expect(
    (await request(app).get("/api/v1/admin/recovery/invoice-payment/" + key))
      .status,
  ).toBe(400);
  expect(
    (await request(app).get("/api/v1/admin/recovery/invalid/" + key)).status,
  ).toBe(400);
  expect(
    (await request(app).get("/api/v1/admin/recovery/reservation/nope")).status,
  ).toBe(400);
  setRouteTestActorId(undefined);
  db.idempotencyRecord.findUnique.mockResolvedValue(null);
  expect(
    (await request(app).get("/api/v1/admin/recovery/reservation/" + key)).body
      .data.status,
  ).toBe("UNCONFIRMED");
});

it("denies recovery when the required permission is absent", async () => {
  const express = (await import("express")).default;
  const { adminRecoveryRouter } =
    await import("../src/routes/admin/recovery.js");
  const { errorHandler } = await import("../src/middleware/errors.js");
  const local = express()
    .use((_req, res, next) => {
      res.locals.permissions = [];
      next();
    })
    .use(adminRecoveryRouter)
    .use(errorHandler);
  expect((await request(local).get("/reservation/" + key)).status).toBe(403);
  expect(db.idempotencyRecord.findUnique).not.toHaveBeenCalled();
});
