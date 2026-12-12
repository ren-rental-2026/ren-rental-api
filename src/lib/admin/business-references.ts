import type { Prisma } from "../../generated/prisma/client.js";

export function indiaDateKey(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return `${values.day}${values.month}${values.year}`;
}

export async function allocateReservationReference(
  tx: Prisma.TransactionClient,
  pickupAt: Date,
) {
  const bookingDate = indiaDateKey(new Date());
  const tripDate = indiaDateKey(pickupAt);
  const [sequence] = await tx.$queryRaw<{ lastNumber: number }[]>`
    INSERT INTO "ReservationSequence" ("bookingDate", "tripDate", "lastNumber")
    VALUES (${bookingDate}, ${tripDate}, 1)
    ON CONFLICT ("bookingDate", "tripDate")
    DO UPDATE SET "lastNumber" = "ReservationSequence"."lastNumber" + 1
    RETURNING "lastNumber"
  `;
  if (!sequence) throw new Error("Reservation number allocation failed.");
  return `RES-${bookingDate}-${tripDate}-${String(sequence.lastNumber).padStart(2, "0")}`;
}

export async function allocatePaymentReference(
  tx: Prisma.TransactionClient,
  paymentDate: Date,
  relatedDate: Date,
) {
  const paymentDateKey = indiaDateKey(paymentDate);
  const relatedDateKey = indiaDateKey(relatedDate);
  const [sequence] = await tx.$queryRaw<{ lastNumber: number }[]>`
    INSERT INTO "PaymentSequence" ("paymentDate", "tripDate", "lastNumber")
    VALUES (${paymentDateKey}, ${relatedDateKey}, 1)
    ON CONFLICT ("paymentDate", "tripDate")
    DO UPDATE SET "lastNumber" = "PaymentSequence"."lastNumber" + 1
    RETURNING "lastNumber"
  `;
  if (!sequence) throw new Error("Payment number allocation failed.");
  return `PAY-${paymentDateKey}-${relatedDateKey}-${String(sequence.lastNumber).padStart(2, "0")}`;
}
