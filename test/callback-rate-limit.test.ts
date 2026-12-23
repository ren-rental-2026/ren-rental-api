import { describe, expect, it, vi } from "vitest";
import { callbackRateLimit } from "../src/callback-rate-limit.js";

const callback = () =>
  new Request("https://api.example/api/v1/inquiries/callback", {
    method: "POST",
    headers: { "CF-Connecting-IP": "192.0.2.1" },
  });

describe("edge callback rate limit", () => {
  it("leaves unrelated requests alone", async () => {
    expect(
      await callbackRateLimit(new Request("https://api.example/health")),
    ).toBeNull();
  });
  it("checks the edge client address and rejects excess requests", async () => {
    const limit = vi
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false });
    expect(await callbackRateLimit(callback(), { limit })).toBeNull();
    expect(limit).toHaveBeenCalledWith({ key: "callback:192.0.2.1" });
    expect((await callbackRateLimit(callback(), { limit }))?.status).toBe(429);
  });
  it("fails closed when the binding is missing or unavailable", async () => {
    expect((await callbackRateLimit(callback()))?.status).toBe(503);
    expect(
      (
        await callbackRateLimit(callback(), {
          limit: vi.fn().mockRejectedValue(new Error()),
        })
      )?.status,
    ).toBe(503);
  });
  it("handles missing client IP and case-insensitive routes", async () => {
    const limit = vi.fn().mockResolvedValue({ success: true });
    await callbackRateLimit(
      new Request("https://api.example/API/v1/inquiries/callback/", {
        method: "POST",
      }),
      { limit },
    );
    expect(limit).toHaveBeenCalledWith({ key: "callback:unknown" });
  });
});
