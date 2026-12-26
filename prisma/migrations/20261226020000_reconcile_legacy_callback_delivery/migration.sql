-- Rows written by an earlier Worker during rollout must also be treated as uncertain.
ALTER TABLE "CustomerInquiry" ALTER COLUMN "emailDeliveryStatus" SET DEFAULT 'UNKNOWN';

-- Earlier Workers could have sent an email without recording delivery state.
UPDATE "CustomerInquiry"
SET "emailDeliveryStatus" = 'UNKNOWN'
WHERE "emailDeliveryStatus" = 'PENDING'
  AND "emailDeliveryAttempts" = 0
  AND "emailDeliveryAttemptedAt" IS NULL
  AND "emailSentAt" IS NULL;
