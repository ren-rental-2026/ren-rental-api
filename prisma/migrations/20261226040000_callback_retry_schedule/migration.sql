ALTER TABLE "CustomerInquiry" ADD COLUMN "emailDeliveryRetryAt" TIMESTAMPTZ(3);
CREATE INDEX "CustomerInquiry_emailDeliveryStatus_emailDeliveryRetryAt_idx"
  ON "CustomerInquiry" ("emailDeliveryStatus", "emailDeliveryRetryAt");
