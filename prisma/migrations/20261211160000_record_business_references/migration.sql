-- Generate human-readable reservation, bill, and payment references in the API.
ALTER TABLE "Invoice"
ADD COLUMN "intakeRequestId" UUID;

CREATE UNIQUE INDEX "Invoice_intakeRequestId_key"
ON "Invoice"("intakeRequestId");

CREATE TABLE "InvoiceSequence" (
    "issueDate" CHAR(8) NOT NULL,
    "tripDate" CHAR(8) NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "InvoiceSequence_pkey" PRIMARY KEY ("issueDate", "tripDate")
);

CREATE TABLE "PaymentSequence" (
    "paymentDate" CHAR(8) NOT NULL,
    "tripDate" CHAR(8) NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "PaymentSequence_pkey" PRIMARY KEY ("paymentDate", "tripDate")
);

ALTER TABLE "InvoicePayment"
RENAME COLUMN "reference" TO "externalReference";

ALTER TABLE "InvoicePayment"
ADD COLUMN "reference" VARCHAR(40);

WITH numbered_payments AS (
    SELECT
        payment."id",
        to_char(payment."paidAt" AT TIME ZONE 'Asia/Kolkata', 'DDMMYYYY') AS "paymentDate",
        to_char(reservation."pickupAt" AT TIME ZONE 'Asia/Kolkata', 'DDMMYYYY') AS "tripDate",
        row_number() OVER (
            PARTITION BY
                to_char(payment."paidAt" AT TIME ZONE 'Asia/Kolkata', 'DDMMYYYY'),
                to_char(reservation."pickupAt" AT TIME ZONE 'Asia/Kolkata', 'DDMMYYYY')
            ORDER BY payment."paidAt", payment."id"
        ) AS "sequenceNumber"
    FROM "InvoicePayment" payment
    JOIN "Invoice" invoice ON invoice."id" = payment."invoiceId"
    JOIN "Reservation" reservation ON reservation."id" = invoice."reservationId"
)
UPDATE "InvoicePayment" payment
SET "reference" = 'PAY-' || numbered."paymentDate" || '-' || numbered."tripDate" || '-' || lpad(numbered."sequenceNumber"::text, 2, '0')
FROM numbered_payments numbered
WHERE payment."id" = numbered."id";

ALTER TABLE "InvoicePayment"
ALTER COLUMN "reference" SET NOT NULL;

CREATE UNIQUE INDEX "InvoicePayment_reference_key"
ON "InvoicePayment"("reference");

INSERT INTO "PaymentSequence" ("paymentDate", "tripDate", "lastNumber")
SELECT
    to_char(payment."paidAt" AT TIME ZONE 'Asia/Kolkata', 'DDMMYYYY'),
    to_char(reservation."pickupAt" AT TIME ZONE 'Asia/Kolkata', 'DDMMYYYY'),
    count(*)::integer
FROM "InvoicePayment" payment
JOIN "Invoice" invoice ON invoice."id" = payment."invoiceId"
JOIN "Reservation" reservation ON reservation."id" = invoice."reservationId"
GROUP BY 1, 2;

ALTER TABLE "FinanceTransaction"
ADD COLUMN "reference" VARCHAR(40),
ADD COLUMN "intakeRequestId" UUID;

WITH numbered_finance_transactions AS (
    SELECT
        ft."id",
        to_char(ft."date", 'DDMMYYYY') AS "paymentDate",
        row_number() OVER (
            PARTITION BY to_char(ft."date", 'DDMMYYYY')
            ORDER BY ft."createdAt", ft."id"
        ) AS "sequenceNumber"
    FROM "FinanceTransaction" ft
)
UPDATE "FinanceTransaction" ft
SET "reference" = 'PAY-' || numbered."paymentDate" || '-' || numbered."paymentDate" || '-' || lpad((coalesce(payment_seq."lastNumber", 0) + numbered."sequenceNumber")::text, 2, '0')
FROM numbered_finance_transactions numbered
LEFT JOIN "PaymentSequence" payment_seq
  ON payment_seq."paymentDate" = numbered."paymentDate"
 AND payment_seq."tripDate" = numbered."paymentDate"
WHERE ft."id" = numbered."id";

INSERT INTO "PaymentSequence" ("paymentDate", "tripDate", "lastNumber")
SELECT to_char(ft."date", 'DDMMYYYY'), to_char(ft."date", 'DDMMYYYY'), count(*)::integer
FROM "FinanceTransaction" ft
GROUP BY 1, 2
ON CONFLICT ("paymentDate", "tripDate")
DO UPDATE SET "lastNumber" = "PaymentSequence"."lastNumber" + EXCLUDED."lastNumber";

ALTER TABLE "FinanceTransaction"
ALTER COLUMN "reference" SET NOT NULL;

CREATE UNIQUE INDEX "FinanceTransaction_reference_key"
ON "FinanceTransaction"("reference");

CREATE UNIQUE INDEX "FinanceTransaction_intakeRequestId_key"
ON "FinanceTransaction"("intakeRequestId");
