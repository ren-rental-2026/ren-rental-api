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
          },
        });
        return {
          result: created,
          created: true,
          resultId: created.id,
        };
      },
    );
    let emailSent = false;
    try {
      await sendCallbackEmail(
        {
          name,
          email: email ?? "",
          mobile,
          travelDate,
        },
        config,
      );
      emailSent = true;
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "callback_email_delivery_failed",
          requestId: res.locals.requestId,
          errorName: error instanceof Error ? error.name : "unknown",
        }),
      );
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

export const inquiriesRouter = createInquiriesRouter();
