/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { Request, Response, NextFunction } from "express";
import { errorHandler, ApiError } from "../src/middleware/errors.js";
import { requestContext } from "../src/middleware/security.js";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
it("forwards errors when headers were already sent", () => {
  const next = vi.fn(),
    error = new Error("stream failure");
  errorHandler(error, {} as Request, { headersSent: true } as Response, next);
  expect(next).toHaveBeenCalledWith(error);
});
it.each([
  [{ code: "P2002" }, 409],
  [{ code: "P2003" }, 409],
  [{ code: "P2025" }, 404],
  [{ code: "P1001" }, 503],
  [{ type: "encoding.unsupported" }, 415],
  [new Error("database query failed"), 500],
  [new ApiError(400, "Bad request"), 400],
])("maps error %j without exposing internals", async (error, status) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = express();
  app.get("/", (_req, _res, next) => next(error));
  app.use(errorHandler);
  const result = await request(app).get("/");
  expect(result.status).toBe(status);
  expect(JSON.stringify(result.body)).not.toContain("database query failed");
  if (status === 500) {
    expect(log).toHaveBeenCalled();
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      errorName: "Error",
      code: "INTERNAL_SERVER_ERROR",
    });
  }
});
it("redacts database passwords from internal error logs", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = express();
  app.get("/", (_req, _res, next) =>
    next(
      new Error(
        "connection failed postgresql://dbuser:topsecret@db.example/db",
      ),
    ),
  );
  app.use(errorHandler);

  const result = await request(app).get("/");
  const logged = JSON.stringify(log.mock.calls);

  expect(result.status).toBe(500);
  expect(logged).not.toContain("postgresql://");
  expect(logged).not.toContain("topsecret");
});
it.each([
  ["database unavailable", "string"],
  [{ failure: true }, "object"],
])("logs safe details for non-Error throws", async (thrown, errorName) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = express();
  app.get("/", (_req, _res, next) => next(thrown));
  app.use(errorHandler);

  const result = await request(app).get("/");
  expect(result.status).toBe(500);
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
    errorName,
    code: "INTERNAL_SERVER_ERROR",
  });
});
it("records production writes with and without an actor but never logs request bodies", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  const app = express();
  app.use(requestContext);
  app.get("/", (_q, s) => s.sendStatus(200));
  app.post("/", (_q, s) => s.sendStatus(201));
  app.post("/staff/:id", (_q, s) => {
    s.locals.actorId = "staff";
    s.sendStatus(201);
  });
  await request(app).get("/");
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
    method: "GET",
    route: "/",
  });
  log.mockClear();
  await request(app).post("/");
  await request(app).post("/staff/secret-payload");
  await request(app).post("/missing/secret-payload");
  expect(JSON.parse(log.mock.calls[0][0]).actorId).toBeNull();
  expect(JSON.parse(log.mock.calls[1][0]).actorId).toBe("staff");
  expect(JSON.parse(log.mock.calls[1][0]).route).toBe("/staff/:id");
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret-payload");
  expect(JSON.parse(log.mock.calls[2][0]).route).toBe("unmatched");
});
it("constructs and reuses the configured Cloudflare guard", async () => {
  vi.resetModules();
  vi.stubEnv("CF_ACCESS_TEAM_DOMAIN", "https://test.cloudflareaccess.com");
  vi.stubEnv("CF_ACCESS_AUDIENCE", "test-audience");
  vi.stubEnv("ADMIN_EMAILS", "staff@example.com");
  const { requireAccess, createAccessGuard } =
    await import("../src/middleware/access.js");
  const req = { get: () => undefined } as unknown as Request;
  const next = vi.fn();
  requireAccess(req, {} as Response, next as NextFunction);
  requireAccess(req, {} as Response, next as NextFunction);
  expect(next).toHaveBeenCalledTimes(2);
  expect(next.mock.calls[0][0].statusCode).toBe(401);
  expect(() =>
    createAccessGuard({
      issuer: "https://test.cloudflareaccess.com",
      audience: "valid",
      emails: [],
    }),
  ).toThrow();
});
it("configures the Cloudflare access guard explicitly", async () => {
  vi.resetModules();
  const { configureAccessGuard, requireAccess } =
    await import("../src/middleware/access.js");
  configureAccessGuard({
    issuer: "https://test.cloudflareaccess.com",
    audience: "test-audience",
    emails: ["staff@example.com"],
  });
  const next = vi.fn();
  requireAccess(
    { get: () => undefined } as unknown as Request,
    {} as Response,
    next as NextFunction,
  );
  expect(next).toHaveBeenCalledOnce();
  expect(next.mock.calls[0][0].statusCode).toBe(401);
});
