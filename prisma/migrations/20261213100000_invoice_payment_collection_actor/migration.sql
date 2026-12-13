CREATE TYPE "InvoicePaymentCollection" AS ENUM ('AT_BOOKING', 'AT_RETURN', 'AFTER_RETURN');

ALTER TABLE "InvoicePayment"
ADD COLUMN "collection" "InvoicePaymentCollection",
ADD COLUMN "recordedById" VARCHAR(80);
