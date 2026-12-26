import { afterEach, expect, it, vi } from "vitest";
import { sendCallbackEmail } from "../src/services/public/callback-email.js";
import { adminRateLimit } from "../src/admin-rate-limit.js";
import { callbackRateLimit } from "../src/callback-rate-limit.js";

const input = {
  name: "Test",
  email: "test@example.com",
  mobile: "9876543210",
  travelDate: new Date("2027-01-01T00:00:00Z"),
  inquiryId: "id",
};
const config = {
  serviceId: "service",
  templateId: "template",
  publicKey: "public",
  privateKey: "private",
};
afterEach(() => vi.unstubAllGlobals());
it("handles provider acceptance, rejection and throttle without sending real email", async () => {
  expect(await sendCallbackEmail(input, {})).toBe("REJECTED");
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 500 }))
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "Retry-After": "2" } }),
    )
    .mockResolvedValueOnce(
      new Response(null, { status: 429, headers: { "Retry-After": "bad" } }),
    )
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal("fetch", fetch);
  expect(await sendCallbackEmail(input, config)).toBe("SENT");
  expect(JSON.parse(fetch.mock.calls[0][1].body).accessToken).toBe("private");
  expect(await sendCallbackEmail(input, config)).toBe("UNKNOWN");
  expect(await sendCallbackEmail(input, config)).toEqual({
    status: "THROTTLED",
    retryAfterMs: 2000,
  });
  expect(await sendCallbackEmail(input, config)).toEqual({
    status: "THROTTLED",
    retryAfterMs: Infinity,
  });
  expect(
    await sendCallbackEmail(
      { ...input, name: "", email: "" },
      { ...config, privateKey: undefined },
    ),
  ).toEqual({ status: "THROTTLED", retryAfterMs: 250 });
});
it("limits callback requests and fails closed when the binding fails", async () => {
  const req = new Request("https://local/api/v1/inquiries/callback", {
    method: "POST",
  });
  expect(await callbackRateLimit(new Request("https://local/"))).toBeNull();
  expect((await callbackRateLimit(req))?.status).toBe(503);
  expect(
    await callbackRateLimit(req, { limit: async () => ({ success: true }) }),
  ).toBeNull();
  expect(
    (await callbackRateLimit(req, { limit: async () => ({ success: false }) }))
      ?.status,
  ).toBe(429);
  expect(
    (
      await callbackRateLimit(req, {
        limit: async () => {
          throw Error();
        },
      })
    )?.status,
  ).toBe(503);
});
it("selects admin rate bindings for reads, writes, search and unauthenticated requests", async () => {
  const limit = vi.fn(async () => ({ success: false }));
  const binding = { limit };
  expect(await adminRateLimit(new Request("https://local/public"))).toBeNull();
  expect(
    await adminRateLimit(new Request("https://local/api/v1/vehicles")),
  ).toBeNull();
  for (const [path, method, headers, kind] of [
    ["/api/v1/vehicles", "GET", {}, "auth"],
    ["/api/v1/vehicles", "GET", { "Cf-Access-Jwt-Assertion": "x" }, "read"],
    ["/api/v1/vehicles", "POST", { Cookie: "CF_Authorization=x" }, "write"],
    [
      "/api/v1/vehicles?search=a",
      "GET",
      { "Cf-Access-Jwt-Assertion": "x" },
      "search",
    ],
  ] as const) {
    const response = await adminRateLimit(
      new Request("https://local" + path, { method, headers }),
      { auth: binding, read: binding, write: binding, search: binding },
    );
    expect(response?.status).toBe(429);
    expect(limit.mock.lastCall?.[0]).toMatchObject({
      key: expect.stringContaining("admin:" + kind + ":"),
    });
  }
  expect(
    await adminRateLimit(new Request("https://local/api/v1/vehicles"), {
      admin: { limit: async () => ({ success: true }) },
    }),
  ).toBeNull();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(
    await adminRateLimit(new Request("https://local/api/v1/vehicles"), {
      admin: {
        limit: async () => {
          throw Error("offline");
        },
      },
    }),
  ).toBeNull();
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

it("handles fallback and failed admin rate bindings", async () => {
  const req = new Request("https://local/api/v1/vehicles", { method: "POST" });
  const admin = { limit: vi.fn(async () => ({ success: true })) };
  expect(await adminRateLimit(req, { admin })).toBeNull();
  expect(admin.limit).toHaveBeenCalledOnce();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(
    await adminRateLimit(req, {
      write: {
        limit: async () => {
          throw "offline";
        },
      },
    }),
  ).toBeNull();
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});
