-- Store who takes the vehicle and who is billed, and issue collision-safe references.
CREATE TYPE "ResponsibleParty" AS ENUM ('CUSTOMER', 'OWNER');

ALTER TABLE "Reservation"
ADD COLUMN "takenBy" "ResponsibleParty" NOT NULL DEFAULT 'CUSTOMER',
ADD COLUMN "intakeRequestId" UUID;

CREATE UNIQUE INDEX "Reservation_intakeRequestId_key"
ON "Reservation"("intakeRequestId");

CREATE TABLE "ReservationSequence" (
    "bookingDate" CHAR(8) NOT NULL,
    "tripDate" CHAR(8) NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "ReservationSequence_pkey" PRIMARY KEY ("bookingDate", "tripDate")
);

ALTER TABLE "Invoice"
ADD COLUMN "billTo" "ResponsibleParty" NOT NULL DEFAULT 'CUSTOMER';
