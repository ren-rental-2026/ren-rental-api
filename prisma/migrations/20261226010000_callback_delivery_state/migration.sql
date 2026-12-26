ALTER TABLE "CustomerInquiry"
  ADD COLUMN "emailDeliveryStatus" VARCHAR(20) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "emailDeliveryAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "emailDeliveryAttemptedAt" TIMESTAMPTZ(3),
  ADD COLUMN "emailSentAt" TIMESTAMPTZ(3);

CREATE INDEX "CustomerInquiry_emailDeliveryStatus_emailDeliveryAttemptedAt_idx"
  ON "CustomerInquiry"("emailDeliveryStatus", "emailDeliveryAttemptedAt");
