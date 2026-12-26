import { afterEach, expect, it, vi } from "vitest";
import { app, db, key } from "./support/route-test-context.js";
import request from "supertest";
import { retryThrottledCallbacks } from "../src/routes/public/inquiries.js";

const config = { serviceId: "s", templateId: "t", publicKey: "p" };
const inquiry = {
  id: key,
  name: null,
  email: null,
  phoneNumber: "9876543210",
  preferredTravelAt: new Date("2099-01-01"),
  emailDeliveryStatus: "PENDING",
  emailDeliveryAttempts: 1,
};
const body = {
  requestId: key,
  mobile: inquiry.phoneNumber,
  travelDate: "2099-01-01",
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("claims a pending callback and avoids sending when already sent", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  db.customerInquiry.create.mockResolvedValue(inquiry);
  db.customerInquiry.updateMany.mockResolvedValue({ count: 1 });
  db.customerInquiry.findUniqueOrThrow.mockResolvedValue(inquiry);
  const { createInquiriesRouter } =
    await import("../src/routes/public/inquiries.js");
  const express = (await import("express")).default;
  const local = express()
    .use(express.json())
    .use("/callback", createInquiriesRouter(config));
  expect(
    (await request(local).post("/callback/callback").send(body)).body.data
      .emailSent,
  ).toBe(true);
  expect(db.customerInquiry.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ emailDeliveryStatus: "SENT" }),
    }),
  );
  db.idempotencyRecord.findUnique.mockResolvedValue({ resultId: key });
  db.customerInquiry.findUnique.mockResolvedValue({
    ...inquiry,
    emailDeliveryStatus: "SENT",
  });
  expect(
    (await request(local).post("/callback/callback").send(body)).body.data
      .emailSent,
  ).toBe(true);
  expect(fetch).toHaveBeenCalledOnce();
});

it("schedules explicit throttles and leaves uncertain delivery unclaimed", async () => {
  const fetch = vi.fn(
    async () =>
      new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
  );
  vi.stubGlobal("fetch", fetch);
  db.customerInquiry.findMany.mockResolvedValue([inquiry]);
  db.customerInquiry.updateMany.mockResolvedValue({ count: 1 });
  db.customerInquiry.findUniqueOrThrow.mockResolvedValue(inquiry);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await retryThrottledCallbacks(config);
  expect(db.customerInquiry.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        emailDeliveryStatus: "RETRYABLE",
        emailDeliveryRetryAt: expect.any(Date),
      }),
    }),
  );
  expect(warn).toHaveBeenCalled();
  fetch.mockRejectedValueOnce(Error("timeout"));
  await retryThrottledCallbacks(config);
  expect(db.customerInquiry.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ emailDeliveryStatus: "UNKNOWN" }),
    }),
  );
});

it.each([
  ["SENT", null, true],
  ["SENDING", new Date(), false],
  ["SENDING", new Date(0), false],
  ["UNKNOWN", null, false],
])(
  "does not resend an unclaimed %s callback",
  async (status, attemptedAt, sent) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    db.customerInquiry.create.mockResolvedValue(inquiry);
    db.customerInquiry.updateMany.mockResolvedValue({ count: 0 });
    db.customerInquiry.findUniqueOrThrow.mockResolvedValue({
      emailDeliveryStatus: status,
      emailDeliveryAttemptedAt: attemptedAt,
    });
    const { createInquiriesRouter } =
      await import("../src/routes/public/inquiries.js");
    const express = (await import("express")).default;
    const local = express()
      .use(express.json())
      .use(createInquiriesRouter(config));
    const response = await request(local).post("/callback").send(body);
    expect(response.status).toBe(201);
    expect(response.body.data.emailSent).toBe(sent);
    expect(fetch).not.toHaveBeenCalled();
  },
);

it("retries a short explicit throttle and records the eventual delivery", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  db.customerInquiry.findMany.mockResolvedValue([inquiry]);
  db.customerInquiry.updateMany.mockResolvedValue({ count: 1 });
  db.customerInquiry.findUniqueOrThrow.mockResolvedValue(inquiry);
  await retryThrottledCallbacks(config);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(db.customerInquiry.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ emailDeliveryStatus: "SENT" }),
    }),
  );
});

it("does not resend after the provider accepts but recording fails", async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db.customerInquiry.findMany.mockResolvedValue([inquiry]);
  db.customerInquiry.updateMany.mockResolvedValue({ count: 1 });
  db.customerInquiry.findUniqueOrThrow.mockResolvedValue(inquiry);
  db.customerInquiry.update.mockRejectedValue(Error("write failed"));
  await retryThrottledCallbacks(config);
  expect(fetch).toHaveBeenCalledOnce();
  expect(db.customerInquiry.update).toHaveBeenCalledOnce();
});
it("keeps callbacks received when delivery state is unavailable", async () => {
  db.customerInquiry.create.mockResolvedValue(inquiry);
  db.customerInquiry.updateMany.mockRejectedValue(
    new Error("claim unavailable"),
  );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const response = await request(app)
    .post("/api/v1/inquiries/callback")
    .send(body);
  expect(response.status).toBe(201);
  expect(response.body.data.emailSent).toBe(false);
  expect(warn).toHaveBeenCalledWith(
    expect.objectContaining({ outcome: "state_unavailable" }),
  );
  db.customerInquiry.findMany.mockResolvedValue([inquiry]);
  await retryThrottledCallbacks(config);
  expect(warn).toHaveBeenCalledWith(
    expect.objectContaining({
      event: "callback_email_retry_unconfirmed",
      outcome: "state_unavailable",
    }),
  );
});

it("marks an exhausted throttle as failed", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
    ),
  );
  db.customerInquiry.findMany.mockResolvedValue([inquiry]);
  db.customerInquiry.updateMany.mockResolvedValue({ count: 1 });
  db.customerInquiry.findUniqueOrThrow.mockResolvedValue({
    ...inquiry,
    emailDeliveryAttempts: 3,
  });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await retryThrottledCallbacks(config);
  expect(db.customerInquiry.update).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({
        emailDeliveryStatus: "FAILED",
        emailDeliveryRetryAt: null,
      }),
    }),
  );
});

it("rejects a replay without a saved callback result", async () => {
  db.idempotencyRecord.findUnique.mockResolvedValue({ resultId: null });
  const response = await request(app)
    .post("/api/v1/inquiries/callback")
    .send(body);
  expect(response.status).toBe(409);
  expect(db.customerInquiry.findUnique).not.toHaveBeenCalled();
});
