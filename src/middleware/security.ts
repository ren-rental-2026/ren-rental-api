/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { ApiError } from "./errors.js";

export const requestContext: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  res.locals.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("Cache-Control", "no-store");
  res.on("finish", () => {
    if (
      process.env.NODE_ENV !== "test" &&
      !["GET", "HEAD", "OPTIONS"].includes(req.method)
    )
      console.info(
        JSON.stringify({
          event: "api_write",
          requestId,
          actorId: res.locals.actorId ?? null,
          method: req.method,
          path: req.path,
          status: res.statusCode,
        }),
      );
  });
  next();
};
export function originGuard(origins: string[]): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get("Origin");
    if (origin && !origins.includes(origin))
      return next(
        new ApiError(403, "Origin is not allowed.", "ORIGIN_NOT_ALLOWED"),
      );
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.get("Sec-Fetch-Site") === "cross-site"
    )
      return next(
        new ApiError(
          403,
          "Cross-site writes are not allowed.",
          "CROSS_SITE_REQUEST",
        ),
      );
    next();
  };
}
export function createRequestLimiter(limit = 120, windowMs = 60_000) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).json({
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Please try again later.",
        },
      }),
  });
}
