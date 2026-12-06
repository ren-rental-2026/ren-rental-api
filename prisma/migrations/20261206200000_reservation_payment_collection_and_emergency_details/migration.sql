CREATE TYPE "PaymentCollection" AS ENUM ('AT_BOOKING', 'AT_PICKUP');

ALTER TABLE "Reservation"
ADD COLUMN "paymentCollection" "PaymentCollection";

ALTER TABLE "Reservation"
ALTER COLUMN "paymentMethod" DROP NOT NULL;


