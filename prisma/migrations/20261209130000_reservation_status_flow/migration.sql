BEGIN;

CREATE TYPE "ReservationStatus_new" AS ENUM ('CONFIRMED', 'COMPLETED', 'CANCELLED');
ALTER TABLE "Reservation" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Reservation" ALTER COLUMN "status" TYPE "ReservationStatus_new"
USING (CASE WHEN "status"::text IN ('ACTIVE', 'PENDING') THEN 'CONFIRMED' ELSE "status"::text END)::"ReservationStatus_new";
DROP TYPE "ReservationStatus";
ALTER TYPE "ReservationStatus_new" RENAME TO "ReservationStatus";
ALTER TABLE "Reservation" ALTER COLUMN "status" SET DEFAULT 'CONFIRMED';

COMMIT;
