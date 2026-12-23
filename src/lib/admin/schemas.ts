/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { z } from "zod";
import {
  plainText,
  queryInteger,
  registrationText,
} from "../input-validation.js";
export const idSchema = z.string().uuid();
export const moneySchema = z.number().int().min(0).max(2_000_000_000);
export const timestampSchema = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));
export const pageQuerySchema = z.strictObject({
  page: queryInteger(1, 1_000_000).default(1),
  pageSize: queryInteger(1, 100).default(20),
  sort: z
    .enum(["createdAt", "pickupAt", "issuedAt", "totalAmountRupees"])
    .optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
});
export const optionalPageQuerySchema = z.strictObject({
  page: queryInteger(1, 1_000_000).optional(),
  pageSize: queryInteger(1, 100).optional(),
});
export const customerSchema = z.strictObject({
  fullName: plainText().trim().min(2).max(160),
  phoneNumber: z.string().regex(/^[6-9]\d{9}$/),
  email: z.email().max(254).nullable().optional(),
  governmentId: plainText().trim().max(80).nullable().optional(),
  emergencyPhone: z
    .string()
    .regex(/^[6-9]\d{9}$/)
    .nullable()
    .optional(),
});
export const founderIdSchema = z.enum([
  "9432",
  "6002",
  "6826",
  "4648",
  "8981",
  "1901",
]);
export const responsiblePartySchema = z.enum(["CUSTOMER", "OWNER"]);
export const paymentCollectionSchema = z.enum(["AT_BOOKING", "AT_PICKUP"]);
export const referralSourceSchema = z.enum([
  ...founderIdSchema.options,
  "booked-from-web",
]);
export const rentalFields = z.strictObject({
  pickupAt: timestampSchema,
  returnAt: timestampSchema,
  billingScheme: z.enum(["DAY", "KILOMETRE", "PACKAGE"]),
  dailyRateRupees: moneySchema.nullable().optional(),
  extraHourRateRupees: moneySchema.nullable().optional(),
  perKmRateRupees: moneySchema.nullable().optional(),
  packageAmountRupees: moneySchema.nullable().optional(),
});
export const reservationFields = rentalFields.extend({
  reference: plainText().trim().min(1).max(40),
  customerId: idSchema,
  vehicleId: idSchema,
  pickupLocation: plainText().trim().min(1).max(200),
  destination: plainText().trim().min(1).max(200),
  terrain: z.enum(["highway", "hills", "rural", "urban"]),
  plannedDistanceKm: z.number().int().min(0).max(1_000_000),
  totalAmountRupees: moneySchema.optional(),
  advancePaidRupees: moneySchema.default(0),
  securityDepositRupees: moneySchema.default(0),
  paymentMethod: z.enum(["CASH", "UPI"]),
  currency: z.literal("INR").default("INR"),
  dispatchChecks: z
    .array(z.enum(["driving-license-kyc-uploaded", "advance-deposit-secured"]))
    .max(2)
    .default([]),
});
export const reservationQuoteSchema = reservationFields
  .omit({ reference: true, customerId: true, vehicleId: true })
  .refine((data) => data.returnAt > data.pickupAt, {
    path: ["returnAt"],
    message: "Return must be after pickup.",
  });
export const reservationCreateSchema = reservationFields
  .omit({ reference: true })
  .refine((data) => data.returnAt > data.pickupAt, {
    path: ["returnAt"],
    message: "Return must be after pickup.",
  });
export const reservationIntakeSchema = reservationFields
  .omit({
    customerId: true,
    vehicleId: true,
    reference: true,
    paymentMethod: true,
  })
  .extend({
    customer: customerSchema,
    vehicleRegistrationNumber: registrationText(),
    requestId: z.uuid(),
    takenBy: responsiblePartySchema,
    selfDrive: z.boolean().optional(),
    createdBy: founderIdSchema,
    referredBy: referralSourceSchema,
    paymentMethod: z.enum(["CASH", "UPI"]).nullable().optional(),
    paymentCollection: paymentCollectionSchema,
  })
  .refine((data) => data.returnAt > data.pickupAt, {
    path: ["returnAt"],
    message: "Return must be after pickup.",
  })
  .refine(
    (data) =>
      data.advancePaidRupees + data.securityDepositRupees === 0 ||
      data.paymentMethod != null,
    {
      path: ["paymentMethod"],
      message: "Payment method is required when payment is received.",
    },
  )
  .refine(
    (data) =>
      data.paymentCollection !== "AT_BOOKING" ||
      data.advancePaidRupees + data.securityDepositRupees > 0,
    {
      path: ["paymentCollection"],
      message: "Enter the amount collected at booking.",
    },
  );
export const reservationUpdateSchema = reservationFields
  .omit({ reference: true, customerId: true, vehicleId: true })
  .extend({
    customer: customerSchema.optional(),
    vehicleRegistrationNumber: registrationText().optional(),
    takenBy: responsiblePartySchema.optional(),
    selfDrive: z.boolean().optional(),
    createdBy: founderIdSchema.optional(),
    referredBy: referralSourceSchema.optional(),
    advancePaidRupees: moneySchema,
    securityDepositRupees: moneySchema,
    paymentMethod: z.enum(["CASH", "UPI"]).nullable(),
    paymentCollection: paymentCollectionSchema,
    currency: z.literal("INR"),
    dispatchChecks: reservationFields.shape.dispatchChecks.removeDefault(),
  })
  .partial()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one field is required.",
  );
export const billingIntakeSchema = rentalFields
  .extend({
    billTo: responsiblePartySchema.default("CUSTOMER"),
    createdBy: founderIdSchema,
    referredBy: referralSourceSchema,
    odometerStartKm: z.number().int().min(0).max(10_000_000).default(0),
    odometerReturnKm: z.number().int().min(0).max(10_000_000).default(0),
    includedDistanceKm: z.number().int().min(0).max(1_000_000).default(0),
    tollChargesRupees: moneySchema.default(0),
    fuelChargesRupees: moneySchema.default(0),
    driverChargesRupees: moneySchema.default(0),
    cleaningChargesRupees: moneySchema.default(0),
    lateReturnChargesRupees: moneySchema.default(0),
    damageChargesRupees: moneySchema.default(0),
    customCharges: z
      .array(
        z.strictObject({
          description: plainText().trim().min(1).max(200),
          amountRupees: moneySchema,
        }),
      )
      .max(50)
      .default([]),
    discountRupees: moneySchema.default(0),
    gstRate: z.number().min(0).max(100).default(0),
    advancePaidRupees: moneySchema.default(0),
    returnPaidRupees: moneySchema.default(0),
    securityDepositRupees: moneySchema.default(0),
    paymentMethod: z.enum(["CASH", "UPI"]).nullable().optional(),
    dispatchChecks: z
      .array(
        z.enum([
          "vehicle-physical-key-logged",
          "fuel-level-verified",
          "odometer-verified",
        ]),
      )
      .max(3)
      .default([]),
  })
  .refine((data) => data.returnAt > data.pickupAt, {
    path: ["returnAt"],
    message: "Return must be after pickup.",
  })
  .refine((data) => data.odometerReturnKm >= data.odometerStartKm, {
    path: ["odometerReturnKm"],
    message: "Return odometer cannot be below start.",
  })
  .refine(
    (data) =>
      data.advancePaidRupees + data.returnPaidRupees === 0 ||
      data.paymentMethod != null,
    {
      path: ["paymentMethod"],
      message: "Payment method is required when payment is received.",
    },
  );
export const invoiceCreateSchema = z
  .strictObject({
    reservationId: idSchema,
    dueAt: timestampSchema.optional(),
    subtotalRupees: moneySchema,
    taxRupees: moneySchema.default(0),
    discountRupees: moneySchema.default(0),
    currency: z.literal("INR").default("INR"),
    lineItems: z
      .array(
        z.strictObject({
          description: plainText().trim().min(1).max(200),
          quantity: z.number().int().min(1).max(1_000_000),
          unitAmountRupees: moneySchema,
        }),
      )
      .min(1)
      .max(100),
  })
  .refine(
    (data) =>
      data.lineItems.reduce(
        (sum, line) => sum + line.quantity * line.unitAmountRupees,
        0,
      ) === data.subtotalRupees,
    { path: ["subtotalRupees"], message: "Subtotal must equal line items." },
  )
  .refine(
    (data) =>
      data.discountRupees <= data.subtotalRupees &&
      data.subtotalRupees + data.taxRupees - data.discountRupees <=
        2_000_000_000,
    { message: "Invoice total or discount is invalid." },
  );
