/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { plainText } from "../../lib/input-validation.js";
import {
  assertNewIdempotentRequest,
  idempotentTransaction,
} from "../../lib/admin/idempotency.js";
import { prisma } from "../../lib/prisma.js";
import {
  sendCallbackEmail,
  type CallbackEmailConfig,
} from "../../services/public/callback-email.js";

const callbackSchema = z.strictObject({
  requestId: z.uuid(),
  name: plainText().trim().max(80).optional().default(""),
  email: z.string().trim().email().max(254).optional().or(z.literal("")),
  mobile: z.string().regex(/^[6-9]\d{9}$/),
  travelDate: z.iso
    .date()
    .refine(
      (value) =>
        value >= new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10),
      "Travel date must be today or later.",
    )
    .transform((value) => new Date(value + "T00:00:00+05:30")),
  source: z.literal("callback").default("callback"),
});

async function deliverCallbackEmail(
  inquiry: { id: string; emailDeliveryStatus: string },
  input: Parameters<typeof sendCallbackEmail>[0],
  config: CallbackEmailConfig,
  requestId: string,
) {
  if (inquiry.emailDeliveryStatus === "SENT")
    return { emailSent: true, outcome: "sent" };
  const now = new Date();
  const claimed = await prisma.customerInquiry.updateMany({
    where: {
      id: inquiry.id,
      OR: [
        { emailDeliveryStatus: "PENDING" },
        {
          emailDeliveryStatus: "RETRYABLE",
          emailDeliveryAttempts: { lt: 3 },
          emailDeliveryRetryAt: { lte: now },
        },
      ],
    },
    data: {
      emailDeliveryStatus: "SENDING",
      emailDeliveryAttempts: { increment: 1 },
      emailDeliveryAttemptedAt: now,
      emailDeliveryRetryAt: null,
    },
  });
  if (!claimed.count) {
    const latest = await prisma.customerInquiry.findUniqueOrThrow({
      where: { id: inquiry.id },
      select: { emailDeliveryStatus: true, emailDeliveryAttemptedAt: true },
    });
    if (latest.emailDeliveryStatus === "SENT")
      return { emailSent: true, outcome: "sent" };
    if (
      latest.emailDeliveryStatus === "SENDING" &&
      latest.emailDeliveryAttemptedAt &&
      now.getTime() - latest.emailDeliveryAttemptedAt.getTime() >= 5 * 60_000
    ) {
      // A prior process may have reached the provider before stopping.
      return { emailSent: false, outcome: "unknown" };
    }
    return {
      emailSent: false,
      outcome:
        latest.emailDeliveryStatus === "SENDING" ? "in_progress" : "unknown",
    };
  }
  let result: "SENT" | "UNKNOWN" | "REJECTED";
  let retryAt: Date | undefined;
  try {
    // Retry only an explicit throttle, once, while the original claim is held.
    const attemptCount = await prisma.customerInquiry.findUniqueOrThrow({
      where: { id: inquiry.id },
      select: { emailDeliveryAttempts: true },
    });
    const first = await sendCallbackEmail(input, config);
    let attempts = attemptCount.emailDeliveryAttempts;
    let response = first;
    if (
      typeof first === "object" &&
      first.retryAfterMs <= 750 &&
      attemptCount.emailDeliveryAttempts < 3
    ) {
      await new Promise<void>((resolve) =>
        setTimeout(resolve, first.retryAfterMs),
      );
      await prisma.customerInquiry.update({
        where: { id: inquiry.id },
        data: { emailDeliveryAttempts: { increment: 1 } },
      });
      attempts++;
      response = await sendCallbackEmail(input, config);
    }
    if (typeof response === "object") {
      result = "REJECTED";
      if (
        attempts < 3 &&
        Number.isFinite(response.retryAfterMs) &&
        response.retryAfterMs <= 86_400_000
      )
        retryAt = new Date(
          Date.now() +
            Math.max(60_000 * 2 ** (attempts - 1), response.retryAfterMs),
        );
    } else {
      result = response;
    }
  } catch {
    result = "UNKNOWN";
  }
  const status = retryAt
    ? "RETRYABLE"
    : result === "REJECTED"
      ? "FAILED"
      : result;
  try {
    await prisma.customerInquiry.update({
      where: { id: inquiry.id },
      data: {
        emailDeliveryStatus: status,
        emailDeliveryRetryAt: retryAt ?? null,
        ...(status === "SENT" ? { emailSentAt: new Date() } : {}),
      },
    });
  } catch {
    // Keep SENDING when acceptance cannot be recorded. Never reclaim it for another send.
    console.error({
      event: "callback_email_state_write_failed",
      requestId,
      inquiryId: inquiry.id,
      outcome: result,
    });
    return { emailSent: result === "SENT", outcome: "state_write_failed" };
  }
  return { emailSent: result === "SENT", outcome: result.toLowerCase() };
}

export function createInquiriesRouter(config: CallbackEmailConfig = {}) {
  const router = Router();
  router.post("/callback", async (req, res) => {
    const input = callbackSchema.parse(req.body);
    const { requestId, name, email, mobile, travelDate, source } = input;
    const inquiry = await idempotentTransaction(
      "callback",
      requestId,
      { name, email, mobile, travelDate, source },
      async (tx, replay, resultId) => {
        if (replay) {
          const existing = resultId
            ? await tx.customerInquiry.findUnique({
                where: { id: resultId },
              })
            : null;
          assertNewIdempotentRequest(!existing);
          return { result: existing!, created: false };
        }
        const created = await tx.customerInquiry.create({
          data: {
            name: name || null,
            email: email || null,
            phoneNumber: mobile,
            preferredTravelAt: travelDate,
            source,
            emailDeliveryStatus: "PENDING",
          },
        });
        return {
          result: created,
          created: true,
          resultId: created.id,
        };
      },
    );
    let delivery;
    try {
      delivery = await deliverCallbackEmail(
        inquiry,
        { name, email: email ?? "", mobile, travelDate, inquiryId: inquiry.id },
        config,
        res.locals.requestId,
      );
    } catch {
      delivery = { emailSent: false, outcome: "state_unavailable" };
    }
    const { emailSent, outcome } = delivery;
    if (!emailSent || outcome === "state_write_failed") {
      console.warn({
        event: "callback_email_delivery_unconfirmed",
        requestId: res.locals.requestId,
        inquiryId: inquiry.id,
        outcome,
        status: 201,
        emailSent,
      });
    }
    res.status(201).json({
      data: {
        id: inquiry.id,
        status: "RECEIVED",
        emailSent,
        requestId,
      },
    });
  });
  return router;
}

export async function retryThrottledCallbacks(config: CallbackEmailConfig) {
  const inquiries = await prisma.customerInquiry.findMany({
    where: {
      OR: [
        {
          emailDeliveryStatus: "RETRYABLE",
          emailDeliveryAttempts: { lt: 3 },
          emailDeliveryRetryAt: { lte: new Date() },
        },
        // PENDING has never been claimed, even if the original request was interrupted.
        {
          emailDeliveryStatus: "PENDING",
          emailDeliveryAttempts: 0,
          createdAt: { lte: new Date(Date.now() - 60_000) },
        },
      ],
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 5,
  });
  for (const inquiry of inquiries) {
    const requestId = crypto.randomUUID();
    const result = await deliverCallbackEmail(
      inquiry,
      {
        name: inquiry.name ?? "",
        email: inquiry.email ?? "",
        mobile: inquiry.phoneNumber,
        travelDate: inquiry.preferredTravelAt,
        inquiryId: inquiry.id,
      },
      config,
      requestId,
    ).catch(() => ({ emailSent: false, outcome: "state_unavailable" }));
    if (!result.emailSent)
      console.warn({
        event: "callback_email_retry_unconfirmed",
        inquiryId: inquiry.id,
        requestId,
        outcome: result.outcome,
      });
  }
}

export const inquiriesRouter = createInquiriesRouter();
