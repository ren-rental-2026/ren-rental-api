-- Normalize legacy overdue invoices before removing the unused status.
ALTER TABLE "Invoice" ALTER COLUMN "status" DROP DEFAULT;
UPDATE "Invoice" SET "status" = 'PENDING' WHERE "status"::text = 'OVERDUE';
ALTER TYPE "InvoiceStatus" RENAME TO "InvoiceStatus_old";
CREATE TYPE "InvoiceStatus" AS ENUM ('PENDING', 'PAID', 'VOID');
ALTER TABLE "Invoice"
  ALTER COLUMN "status" TYPE "InvoiceStatus"
  USING "status"::text::"InvoiceStatus";
DROP TYPE "InvoiceStatus_old";
ALTER TABLE "Invoice" ALTER COLUMN "status" SET DEFAULT 'PENDING'::"InvoiceStatus";
