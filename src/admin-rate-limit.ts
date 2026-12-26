/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { RateLimitBinding } from "./cloudflare-types.js";
import { randomUUID } from "node:crypto";

const adminRoutes =
  /^\/api\/v1\/(?:admin|customers|vehicles|reservations|invoices|finance|pending-money|settings|drafts)(?:\/|$)/i;

export async function adminRateLimit(
  request: Request,
  bindings: {
    admin?: RateLimitBinding;
    read?: RateLimitBinding;
    write?: RateLimitBinding;
    search?: RateLimitBinding;
    auth?: RateLimitBinding;
  } = {},
) {
  const url = new URL(request.url);
  if (!adminRoutes.test(url.pathname)) return null;
  const hasAccessAssertion =
    Boolean(request.headers.get("Cf-Access-Jwt-Assertion")) ||
    Boolean(
      request.headers
        .get("Cookie")
        ?.split(";")
        .some((part) => part.trim().startsWith("CF_Authorization=")),
    );
  const kind =
    !hasAccessAssertion && bindings.auth
      ? "auth"
      : url.searchParams.has("search") && bindings.search
        ? "search"
        : ["GET", "HEAD", "OPTIONS"].includes(request.method)
          ? "read"
          : "write";
  const limiter =
    kind === "auth"
      ? bindings.auth
      : kind === "search"
        ? bindings.search
        : kind === "read"
          ? (bindings.read ?? bindings.admin)
          : (bindings.write ?? bindings.admin);
  if (!limiter) return null;
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const key = `admin:${kind}:${ip}:${request.method}:${url.pathname}`;
  const requestId = randomUUID();
  try {
    const { success } = await limiter.limit({ key });
    if (success) return null;
    return Response.json(
      {
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Please try again later.",
          requestId,
        },
      },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": "60",
          "X-Request-Id": requestId,
        },
      },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_rate_limit_unavailable",
        errorName: error instanceof Error ? error.name : "unknown",
      }),
    );
    return null;
  }
}
