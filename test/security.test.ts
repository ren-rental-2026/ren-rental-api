/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from "jose";
import { createAccessGuard } from "../src/middleware/access.js";
import { errorHandler } from "../src/middleware/errors.js";
import {
  createRequestLimiter,
  WorkerSafeMemoryStore,
} from "../src/middleware/security.js";
import { app } from "../src/app.js";
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"];
let protectedApp: ReturnType<typeof express>;
const issuer = "https://ren-test.cloudflareaccess.com";
beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  const key = await exportJWK(pair.publicKey);
  protectedApp = express();
  protectedApp.use(
    createAccessGuard(
      { issuer, audience: "api-audience", emails: ["staff@example.com"] },
      createLocalJWKSet({ keys: [{ ...key, kid: "test", alg: "RS256" }] }),
    ),
  );
  protectedApp.get("/", (_req, res) => res.json({ actor: res.locals.actorId }));
  protectedApp.use(errorHandler);
});
async function token(
  options: {
    email?: string;
    issuer?: string;
    audience?: string;
    expiry?: number;
    future?: boolean;
    key?: typeof privateKey;
  } = {},
) {
  return new SignJWT({ email: options.email ?? "staff@example.com" })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setSubject("staff-id")
    .setIssuer(options.issuer ?? issuer)
    .setAudience(options.audience ?? "api-audience")
    .setIssuedAt()
    .setNotBefore(Math.floor(Date.now() / 1000) + (options.future ? 3600 : -1))
    .setExpirationTime(options.expiry ?? Math.floor(Date.now() / 1000) + 300)
    .sign(options.key ?? privateKey);
}
describe("Cloudflare access", () => {
  it("accepts a signed, approved staff identity", async () => {
    const result = await request(protectedApp)
      .get("/")
      .set("Cf-Access-Jwt-Assertion", await token());
    expect(result.status).toBe(200);
    expect(result.body.actor).toBe("staff-id");
    expect(result.headers["cache-control"]).toBe("no-store");
  });
  it.each([
    { audience: "other" },
    { issuer: "https://attacker.example" },
    { expiry: 1 },
    { future: true },
  ])("rejects invalid claims %j", async (options) => {
    expect(
      (
        await request(protectedApp)
          .get("/")
          .set("Cf-Access-Jwt-Assertion", await token(options))
      ).status,
    ).toBe(401);
  });
  it("rejects another signing key and unsigned tokens", async () => {
    const attacker = await generateKeyPair("RS256");
    expect(
      (
        await request(protectedApp)
          .get("/")
          .set(
            "Cf-Access-Jwt-Assertion",
            await token({ key: attacker.privateKey }),
          )
      ).status,
    ).toBe(401);
    expect(
      (
        await request(protectedApp)
          .get("/")
          .set("Cf-Access-Jwt-Assertion", "eyJhbGciOiJub25lIn0.e30.")
      ).status,
    ).toBe(401);
  });
  it("denies unapproved accounts and missing tokens", async () => {
    expect(
      (
        await request(protectedApp)
          .get("/")
          .set(
            "Cf-Access-Jwt-Assertion",
            await token({ email: "stranger@example.com" }),
          )
      ).status,
    ).toBe(403);
    expect((await request(protectedApp).get("/")).status).toBe(401);
  });
  it("rejects untrusted key hosts or incomplete configuration", () => {
    expect(() =>
      createAccessGuard({
        issuer: "http://localhost",
        audience: "x",
        emails: ["x"],
      }),
    ).toThrow();
    expect(() =>
      createAccessGuard({ issuer, audience: "", emails: [] }),
    ).toThrow();
  });
  it.each([
    "customers",
    "vehicles",
    "reservations",
    "invoices",
    "admin/dashboard/summary",
    "drafts",
    "session",
    "content/admin",
    "content/billing",
    "content/reservationUi",
    "content/admin/",
    "content/%61dmin",
  ])("protects %s without accessing the database", async (path) => {
    expect([401, 503]).toContain(
      (await request(app).get("/api/v1/" + path)).status,
    );
  });
  it.each([
    "customers",
    "reservations",
    "invoices",
    "invoices/intake",
    "drafts",
  ])("protects writes to %s", async (path) => {
    expect([401, 503]).toContain(
      (
        await request(app)
          .post("/api/v1/" + path)
          .send({})
      ).status,
    );
  });
});
describe("request boundaries", () => {
  it("rejects cross-origin requests and cross-site writes", async () => {
    expect(
      (await request(app).get("/health").set("Origin", "https://evil.example"))
        .status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/v1/inquiries/callback")
          .set("Sec-Fetch-Site", "cross-site")
          .send({})
      ).status,
    ).toBe(403);
  });
  it("rejects malformed JSON and large bodies without leaking internals", async () => {
    const result = await request(app)
      .post("/api/v1/inquiries/callback")
      .set("Content-Type", "application/json")
      .send('{"bad":');
    expect(result.status).toBe(400);
    expect(result.body.error.code).toBe("INVALID_JSON");
    expect(result.body.error.requestId).toBeTruthy();
    expect(
      (
        await request(app)
          .post("/api/v1/inquiries/callback")
          .send({ value: "a".repeat(70_000) })
      ).status,
    ).toBe(413);
  });
  it("throttles requests with a retry header", async () => {
    const limited = express();
    limited.use(createRequestLimiter(1));
    limited.get("/", (_q, s) => s.sendStatus(200));
    expect((await request(limited).get("/")).status).toBe(200);
    const result = await request(limited).get("/");
    expect(result.status).toBe(429);
    expect(result.headers["retry-after"]).toBeTruthy();
  });
  it("uses socket and unknown keys when request IP is missing", async () => {
    const limited = express();
    limited.use((req, _res, next) => {
      Object.defineProperty(req, "ip", { value: undefined });
      if (req.get("x-no-remote-address")) {
        Object.defineProperty(req.socket, "remoteAddress", {
          value: undefined,
          configurable: true,
        });
      }
      next();
    });
    limited.use(createRequestLimiter(1));
    limited.get("/", (_q, s) => s.sendStatus(200));
    expect((await request(limited).get("/")).status).toBe(200);
    expect((await request(limited).get("/")).status).toBe(429);
    expect(
      (await request(limited).get("/").set("x-no-remote-address", "1")).status,
    ).toBe(200);
    expect(
      (await request(limited).get("/").set("x-no-remote-address", "1")).status,
    ).toBe(429);
  });
  it("rejects past callback dates", async () => {
    expect(
      (
        await request(app)
          .post("/api/v1/inquiries/callback")
          .send({ mobile: "9876543210", travelDate: "2020-01-01" })
      ).status,
    ).toBe(400);
  });
});
describe("Worker-safe rate-limit store", () => {
  it("expires keys lazily and supports decrement and reset operations", () => {
    const store = new WorkerSafeMemoryStore();
    store.init({ windowMs: 1_000 } as Parameters<typeof store.init>[0]);
    expect(store.get("missing")).toBeUndefined();

    const client = store.increment("client");
    expect(client.totalHits).toBe(1);
    expect(store.get("client")).toBe(client);
    store.decrement("client");
    expect(store.get("client")?.totalHits).toBe(0);
    store.decrement("client");
    store.decrement("missing");

    client.resetTime = new Date(Date.now() - 1);
    expect(store.get("client")).toBeUndefined();

    store.increment("reset-key");
    store.resetKey("reset-key");
    expect(store.get("reset-key")).toBeUndefined();
    store.increment("reset-all");
    store.resetAll();
    expect(store.get("reset-all")).toBeUndefined();
  });

  it("cleans expired entries in batches without scheduling a timer", () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-12-07T00:00:00.000Z");
      vi.setSystemTime(start);
      const store = new WorkerSafeMemoryStore();
      store.init({ windowMs: 1_000 } as Parameters<typeof store.init>[0]);
      for (let index = 0; index <= 1_024; index += 1)
        store.increment(`old-${index}`);

      vi.setSystemTime(new Date(start.getTime() + 1_001));
      for (let index = 0; index < 128; index += 1)
        store.increment(`active-${index}`);

      expect(store.get("active-127")?.totalHits).toBe(1);
      expect(store.get("old-0")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
