ALTER TABLE "Reservation"
ADD COLUMN "vehicleName" VARCHAR(160),
ADD COLUMN "vehicleRegistrationNumber" VARCHAR(20),
ADD COLUMN "customerSnapshot" JSONB;
