import { expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  createAccessGuard,
  parseRoleMap,
  requirePermissionForMethod,
} from "../src/middleware/access.js";
import { errorHandler } from "../src/middleware/errors.js";

it("enforces mapped roles, invalid claims and method permissions", async () => {
  const issuer = "https://team.cloudflareaccess.com";
  const pair = await generateKeyPair("RS256");
  const jwk = await exportJWK(pair.publicKey);
  const keys = createLocalJWKSet({ keys: [{ ...jwk, kid: "test" }] });
  expect(parseRoleMap()).toBeUndefined();
  expect(() => parseRoleMap("[]")).toThrow();
  expect(() => parseRoleMap('{"a":"invalid"}')).toThrow();
  const roleMap = parseRoleMap('{"A@example.com":"billing"}');
  const app = express();
  app.use(
    createAccessGuard(
      {
        issuer,
        audience: "aud",
        emails: ["a@example.com", "b@example.com"],
        roleMap,
      },
      keys,
    ),
  );
  app.use(requirePermissionForMethod("billing:read", "billing:write"));
  app.all("/", (_q, s) => s.json({ role: s.locals.actorRole }));
  app.use(errorHandler);
  async function sign(email: string, sub: string) {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(issuer)
      .setAudience("aud")
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(pair.privateKey);
  }
  expect((await request(app).get("/")).status).toBe(401);
  expect(
    (
      await request(app)
        .get("/")
        .set("Cf-Access-Jwt-Assertion", await sign("a@example.com", "staff"))
    ).body.role,
  ).toBe("billing");
  expect(
    (
      await request(app)
        .post("/")
        .set("Cf-Access-Jwt-Assertion", await sign("a@example.com", "staff"))
    ).status,
  ).toBe(200);
  for (const [email, sub] of [
    ["b@example.com", "staff"],
    ["other@example.com", "staff"],
    ["a@example.com", "x".repeat(201)],
  ]) {
    expect(
      (
        await request(app)
          .get("/")
          .set("Cf-Access-Jwt-Assertion", await sign(email, sub))
      ).status,
    ).toBe(403);
  }
  expect(
    (await request(app).get("/").set("Cf-Access-Jwt-Assertion", "invalid"))
      .status,
  ).toBe(401);
  const denied = express()
    .use(requirePermissionForMethod("billing:read", "billing:write"))
    .use(errorHandler);
  expect((await request(denied).get("/")).status).toBe(403);
});
