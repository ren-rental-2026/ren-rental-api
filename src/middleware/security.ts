/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import {
  ipKeyGenerator,
  rateLimit,
  type Options,
  type Store,
} from "express-rate-limit";
import { ApiError } from "./errors.js";

// The default express-rate-limit MemoryStore starts a cleanup interval during
// middleware initialization. That timer is disallowed in a Cloudflare Worker
// global scope, so this store expires entries lazily during request handling.
export class WorkerSafeMemoryStore implements Store {
  localKeys = true;
  private readonly clients = new Map<
    string,
    { totalHits: number; resetTime: Date }
  >();
  private windowMs = 60_000;
  private cleanupOperations = 0;

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  get(key: string) {
    const client = this.clients.get(key);
    if (client && client.resetTime.getTime() <= Date.now()) {
      this.clients.delete(key);
      return undefined;
    }
    return client;
  }

  increment(key: string) {
    const now = Date.now();
    let client = this.get(key);
    if (!client)
      client = { totalHits: 0, resetTime: new Date(now + this.windowMs) };
    client.totalHits += 1;
    this.clients.set(key, client);
    this.cleanupExpiredEntries(now);
    return client;
  }

  decrement(key: string) {
    const client = this.get(key);
    if (client && client.totalHits > 0) client.totalHits -= 1;
  }

  resetKey(key: string) {
    this.clients.delete(key);
  }

  resetAll() {
    this.clients.clear();
  }

  private cleanupExpiredEntries(now: number) {
    if (this.clients.size <= 1024 || ++this.cleanupOperations < 128) return;
    this.cleanupOperations = 0;
    for (const [key, client] of this.clients)
      if (client.resetTime.getTime() <= now) this.clients.delete(key);
  }
}
export const requestContext: RequestHandler = (req, res, next) => {
  const requestId = randomUUID();
  const startedAt = Date.now();
  res.locals.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  res.setHeader("Cache-Control", "no-store");
  res.on("finish", () => {
    if (process.env.NODE_ENV !== "test")
      console.info(
        JSON.stringify({
          event: "api_request",
          requestId,
          actorId: res.locals.actorId ?? null,
          method: req.method,
          route: req.route?.path ?? "unmatched",
          status: res.statusCode,
          durationMs: Date.now() - startedAt,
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
    store: new WorkerSafeMemoryStore(),
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (request) =>
      ipKeyGenerator(request.ip ?? request.socket.remoteAddress ?? "unknown"),
    validate: { ip: false },
    handler: (_req, res) =>
      res
        .setHeader("Retry-After", "60")
        .status(429)
        .json({
          error: {
            code: "RATE_LIMITED",
            message: "Too many requests. Please try again later.",
            requestId: res.locals.requestId,
          },
        }),
  });
}
