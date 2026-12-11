ALTER TABLE "Vehicle"
ADD COLUMN IF NOT EXISTS "dailyRateRupees" INTEGER;

UPDATE "Vehicle" vehicle
SET "dailyRateRupees" = COALESCE(
  (
    SELECT reservation."dailyRateRupees"
    FROM "Reservation" reservation
    WHERE reservation."vehicleId" = vehicle."id"
      AND reservation."billingScheme" = 'DAY'
      AND reservation."dailyRateRupees" IS NOT NULL
    ORDER BY reservation."createdAt" DESC, reservation."id" DESC
    LIMIT 1
  ),
  2500
)
WHERE vehicle."dailyRateRupees" IS NULL;

ALTER TABLE "Vehicle"
ALTER COLUMN "dailyRateRupees" SET NOT NULL,
ALTER COLUMN "dailyRateRupees" DROP DEFAULT;
