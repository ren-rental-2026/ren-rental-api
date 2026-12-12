/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { z } from "zod";
import reservationContent from "../../content/admin-content/reservation-content.json" with { type: "json" };
import {
  billingIntakeSchema,
  moneySchema,
  reservationIntakeSchema,
  type reservationQuoteSchema,
  type rentalFields,
} from "./schemas.js";
import { ApiError } from "../../middleware/errors.js";
const terrainProfiles = z
  .object({
    content: z.object({
      terrainProfiles: z.array(
        z.object({ id: z.string(), surchargeAmount: moneySchema }),
      ),
    }),
  })
  .parse(reservationContent).content.terrainProfiles;
function baseRental(input: z.output<typeof rentalFields>, distance: number) {
  if (input.returnAt <= input.pickupAt)
    throw new ApiError(400, "Return must be after pickup.", "INVALID_DURATION");
  const required =
    input.billingScheme === "DAY"
      ? [input.dailyRateRupees, input.extraHourRateRupees]
      : input.billingScheme === "KILOMETRE"
        ? [input.perKmRateRupees]
        : [input.packageAmountRupees];
  if (required.some((value) => value == null))
    throw new ApiError(
      400,
      "Supply all rates for the selected billing scheme.",
      "MISSING_RATE",
    );
  const hours = Math.ceil(
    (input.returnAt.getTime() - input.pickupAt.getTime()) / 3_600_000,
  );
  return moneySchema.parse(
    input.billingScheme === "PACKAGE"
      ? input.packageAmountRupees
      : input.billingScheme === "KILOMETRE"
        ? distance * input.perKmRateRupees!
        : Math.floor(hours / 24) * input.dailyRateRupees! +
          (hours % 24) * input.extraHourRateRupees!,
  );
}
export function reservationTotal(
  input:
    | z.output<typeof reservationQuoteSchema>
    | z.output<typeof reservationIntakeSchema>,
) {
  const total = moneySchema.parse(
    baseRental(input, input.plannedDistanceKm) +
      (terrainProfiles.find((profile) => profile.id === input.terrain)
        ?.surchargeAmount ?? 0) +
      input.securityDepositRupees,
  );
  if (input.advancePaidRupees > total)
    throw new ApiError(
      400,
      "Advance exceeds the reservation total.",
      "INVALID_ADVANCE",
    );
  if (
    input.totalAmountRupees !== undefined &&
    input.totalAmountRupees !== total
  )
    throw new ApiError(
      400,
      "Submitted total does not match the calculated total.",
      "TOTAL_MISMATCH",
    );
  return total;
}
export function calculateBilling(raw: unknown) {
  const input = billingIntakeSchema.parse(raw);
  const distanceKm = input.odometerReturnKm - input.odometerStartKm;
  const base = baseRental(
    input,
    Math.max(0, distanceKm - input.includedDistanceKm),
  );
  const lineItems = [
    {
      description: "Vehicle rental",
      quantity: 1,
      unitAmountRupees: base,
      amountRupees: base,
    },
  ];
  const charges = [
    "toll",
    "fuel",
    "driver",
    "cleaning",
    "lateReturn",
    "damage",
  ] as const;
  for (const kind of charges) {
    const amount = input[
      (kind + "ChargesRupees") as keyof typeof input
    ] as number;
    if (amount)
      lineItems.push({
        description: kind + " charges",
        quantity: 1,
        unitAmountRupees: amount,
        amountRupees: amount,
      });
  }
  for (const charge of input.customCharges)
    lineItems.push({
      description: charge.description,
      quantity: 1,
      unitAmountRupees: charge.amountRupees,
      amountRupees: charge.amountRupees,
    });
  const subtotalRupees = moneySchema.parse(
    lineItems.reduce((sum, line) => sum + line.amountRupees, 0),
  );
  if (input.discountRupees > subtotalRupees)
    throw new ApiError(400, "Discount exceeds subtotal.", "INVALID_DISCOUNT");
  const taxRupees = Math.round(
    ((subtotalRupees - input.discountRupees) * input.gstRate) / 100,
  );
  const totalRupees = moneySchema.parse(
    subtotalRupees - input.discountRupees + taxRupees,
  );
  const paidRupees = moneySchema.parse(
    input.advancePaidRupees + input.returnPaidRupees,
  );
  if (paidRupees > totalRupees)
    throw new ApiError(
      400,
      "Payments exceed invoice total.",
      "PAYMENT_EXCEEDS_BALANCE",
    );
  return {
    input,
    distanceKm,
    lineItems,
    subtotalRupees,
    taxRupees,
    totalRupees,
    paidRupees,
    balanceRupees: totalRupees - paidRupees,
  };
}
