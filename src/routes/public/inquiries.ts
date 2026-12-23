/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { z } from "zod";
import { plainText } from "../../lib/input-validation.js";
import { prisma } from "../../lib/prisma.js";

export const inquiriesRouter = Router();
const callbackSchema = z.strictObject({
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
inquiriesRouter.post("/callback", async (req, res) => {
  const input = callbackSchema.parse(req.body);
  const inquiry = await prisma.customerInquiry.create({
    data: {
      name: input.name || null,
      email: input.email || null,
      phoneNumber: input.mobile,
      preferredTravelAt: input.travelDate,
      source: input.source,
    },
  });
  res.status(201).json({ data: { id: inquiry.id, status: "RECEIVED" } });
});
