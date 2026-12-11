BEGIN;

INSERT INTO "Vehicle" (
  "id",
  "make",
  "model",
  "variant",
  "modelYear",
  "registrationNumber",
  "seatCount",
  "dailyRateRupees",
  "active",
  "createdAt",
  "updatedAt"
)
VALUES (
  gen_random_uuid(),
  'Renault',
  'Triber',
  'RXT',
  2026,
  'TN34MC7845',
  7,
  2500,
  TRUE,
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("registrationNumber")
DO UPDATE SET
  "active" = TRUE,
  "updatedAt" = CURRENT_TIMESTAMP;

COMMIT;
