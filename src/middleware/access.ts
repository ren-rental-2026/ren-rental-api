/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { RequestHandler } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { ApiError } from "./errors.js";

export function createAccessGuard(
  config: { issuer: string; audience: string; emails: string[] },
  keys?: JWTVerifyGetKey,
): RequestHandler {
  const issuer = config.issuer.replace(/\/$/, "");
  if (
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) ||
    !config.audience ||
    !config.emails.length
  )
    throw new Error(
      "Cloudflare Access issuer, audience and staff email allowlist are required.",
    );
  const keySet =
    keys ??
    createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs"), {
      timeoutDuration: 5000,
    });
  const allowed = new Set(
    config.emails.map((email) => email.trim().toLowerCase()),
  );
  return async (req, res, next) => {
    const token = req.get("Cf-Access-Jwt-Assertion");
    if (!token || token.length > 16384)
      return next(
        new ApiError(
          401,
          "Cloudflare sign-in is required.",
          "AUTHENTICATION_REQUIRED",
        ),
      );
    try {
      const { payload } = await jwtVerify(token, keySet, {
        issuer,
        audience: config.audience,
        algorithms: ["RS256"],
        requiredClaims: ["exp", "iat", "sub", "email"],
      });
      if (
        typeof payload.sub !== "string" ||
        !payload.sub ||
        payload.sub.length > 200 ||
        typeof payload.email !== "string" ||
        !allowed.has(payload.email.toLowerCase())
      )
        return next(
          new ApiError(
            403,
            "This account does not have staff access.",
            "ACCESS_DENIED",
          ),
        );
      res.locals.actorId = payload.sub;
      res.setHeader("Cache-Control", "no-store");
      next();
    } catch {
      next(
        new ApiError(
          401,
          "Your access token is invalid or expired. Sign in again.",
          "INVALID_ACCESS_TOKEN",
        ),
      );
    }
  };
}
let guard: RequestHandler | undefined;

export function configureAccessGuard(config: {
  issuer: string;
  audience: string;
  emails: string[];
}) {
  guard = createAccessGuard(config);
}

export const requireAccess: RequestHandler = (req, res, next) => {
  if (!guard) {
    try {
      guard = createAccessGuard({
        issuer: process.env.CF_ACCESS_TEAM_DOMAIN ?? "",
        audience: process.env.CF_ACCESS_AUDIENCE ?? "",
        emails: (process.env.ADMIN_EMAILS ?? "").split(",").filter(Boolean),
      });
    } catch {
      return next(
        new ApiError(
          503,
          "Admin access has not been configured.",
          "AUTH_NOT_CONFIGURED",
        ),
      );
    }
  }
  return guard(req, res, next);
};
