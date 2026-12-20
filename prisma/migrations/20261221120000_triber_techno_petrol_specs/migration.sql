ALTER TABLE "Vehicle"
  ADD COLUMN "engine" VARCHAR(120),
  ADD COLUMN "transmission" VARCHAR(80),
  ADD COLUMN "fuelType" VARCHAR(40),
  ADD COLUMN "power" VARCHAR(40),
  ADD COLUMN "torque" VARCHAR(40);

UPDATE "Vehicle"
SET "variant" = 'Techno',
    "engine" = '1.0 L (999 cc), 3-cylinder naturally aspirated',
    "transmission" = '5-speed manual',
    "fuelType" = 'Petrol',
    "power" = '72 PS',
    "torque" = '96 Nm',
    "updatedAt" = CURRENT_TIMESTAMP
WHERE LOWER("make") = 'renault' AND LOWER("model") = 'triber'
  AND "modelYear" = 2026 AND "variant" = 'RXT'
  AND UPPER(REPLACE("registrationNumber", ' ', '')) IN ('TN34MC7845', 'TN01EL0007');
