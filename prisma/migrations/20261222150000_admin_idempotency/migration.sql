-- Retain request identifiers independently of editable or deletable business records.
CREATE TABLE "IdempotencyRecord" (
    "scope" VARCHAR(80) NOT NULL,
    "key" UUID NOT NULL,
    "fingerprint" CHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("scope", "key")
);
-- Older records retain their existing retry behavior. Their initial request
-- fingerprints cannot be reconstructed reliably from editable current data.
INSERT INTO "IdempotencyRecord" ("scope", "key")
SELECT 'reservation', "intakeRequestId" FROM "Reservation" WHERE "intakeRequestId" IS NOT NULL
UNION ALL
SELECT 'invoice', "intakeRequestId" FROM "Invoice" WHERE "intakeRequestId" IS NOT NULL
UNION ALL
SELECT 'finance-transaction', "intakeRequestId" FROM "FinanceTransaction" WHERE "intakeRequestId" IS NOT NULL;