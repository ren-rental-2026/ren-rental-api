import type { RateLimitBinding } from "./cloudflare-types.js";

/** Cloudflare counters are shared per location, with eventual consistency. */
export async function callbackRateLimit(
  request: Request,
  limiter?: RateLimitBinding,
) {
  const url = new URL(request.url);
  if (
    request.method !== "POST" ||
    !/^\/api\/v1\/inquiries\/callback\/?$/i.test(url.pathname)
  )
    return null;
  if (!limiter)
    return Response.json(
      {
        error: {
          code: "RATE_LIMIT_UNAVAILABLE",
          message: "Please try again later.",
        },
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  try {
    const { success } = await limiter.limit({ key: "callback:" + ip });
    if (success) return null;
    return Response.json(
      {
        error: {
          code: "RATE_LIMITED",
          message: "Too many requests. Please try again later.",
        },
      },
      {
        status: 429,
        headers: { "Cache-Control": "no-store", "Retry-After": "60" },
      },
    );
  } catch {
    return Response.json(
      {
        error: {
          code: "RATE_LIMIT_UNAVAILABLE",
          message: "Please try again later.",
        },
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
