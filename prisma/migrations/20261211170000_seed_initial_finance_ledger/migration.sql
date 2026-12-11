BEGIN;

INSERT INTO "FinanceAccount" (
  "id", "holderName", "bankName", "accountLabel", "minimumBalancePaisa", "updatedAt"
)
VALUES (
  'primary', 'Sathis Kumar C', 'Indian Overseas Bank (IOB)', 'Primary Fleet', 51000, CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "FinanceMonth" (
  "id", "accountId", "month", "openingBalancePaisa", "closingBalancePaisa",
  "isClosed", "closedAt", "closedBy", "updatedAt"
)
VALUES
  (gen_random_uuid(), 'primary', '2026-10', 250948, 520355, TRUE, '2026-10-31 23:59:59+05:30', 'historical-import', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'primary', '2026-11', 519923, 398723, TRUE, '2026-11-30 23:59:59+05:30', 'historical-import', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'primary', '2026-12', 398723, NULL, FALSE, NULL, NULL, CURRENT_TIMESTAMP)
ON CONFLICT ("accountId", "month") DO NOTHING;

WITH seed_rows ("month", "transactionDate", "type", "category", "description", "amountPaisa", "sortOrder") AS (
  VALUES
    ('2026-10', DATE '2026-10-05', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Boopathy - EMI', 340000, 1),
    ('2026-10', DATE '2026-10-05', 'CREDIT'::"FinanceTransactionType", 'Owners', 'Boopathy - Rent', 130000, 2),
    ('2026-10', DATE '2026-10-05', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Gopi - EMI', 340000, 3),
    ('2026-10', DATE '2026-10-07', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Dhina - EMI', 340000, 4),
    ('2026-10', DATE '2026-10-07', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Ajith - EMI', 340000, 5),
    ('2026-10', DATE '2026-10-07', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Sathis - EMI', 340000, 6),
    ('2026-10', DATE '2026-10-08', 'DEBIT'::"FinanceTransactionType", 'EMI Amount', 'Monthly EMI', 1977200, 7),
    ('2026-10', DATE '2026-10-08', 'DEBIT'::"FinanceTransactionType", 'Bank Charges', 'SMS charges', 3393, 8),
    ('2026-10', DATE '2026-10-12', 'CREDIT'::"FinanceTransactionType", 'Owners', 'Dhina - Rent', 30000, 9),
    ('2026-10', DATE '2026-10-14', 'CREDIT'::"FinanceTransactionType", 'Owners', 'Ajith - Rent', 10000, 10),
    ('2026-10', DATE '2026-10-26', 'CREDIT'::"FinanceTransactionType", 'Owners', 'Customer - Rent', 250000, 11),
    ('2026-10', DATE '2026-10-30', 'CREDIT'::"FinanceTransactionType", 'Owners', 'Boopathy - Rent', 30000, 12),
    ('2026-10', DATE '2026-10-30', 'CREDIT'::"FinanceTransactionType", 'Owners', 'Gopi - Rent', 100000, 13),
    ('2026-11', DATE '2026-11-01', 'CREDIT'::"FinanceTransactionType", 'Interest', 'Interest', 6000, 14),
    ('2026-11', DATE '2026-11-03', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Sathis - EMI', 330000, 15),
    ('2026-11', DATE '2026-11-04', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Gopi - Toll', 10000, 16),
    ('2026-11', DATE '2026-11-04', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Gopi - EMI', 330000, 17),
    ('2026-11', DATE '2026-11-04', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Boopathy - EMI', 330000, 18),
    ('2026-11', DATE '2026-11-04', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Dhina - EMI', 330000, 19),
    ('2026-11', DATE '2026-11-04', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Ajith - EMI', 330000, 20),
    ('2026-11', DATE '2026-11-06', 'DEBIT'::"FinanceTransactionType", 'Monthly Parking', 'Car Parking', 70000, 21),
    ('2026-11', DATE '2026-11-06', 'DEBIT'::"FinanceTransactionType", 'EMI Amount', 'Monthly EMI', 1977200, 22),
    ('2026-11', DATE '2026-11-09', 'CREDIT'::"FinanceTransactionType", 'Customer', 'Logapriyan - Rent', 200000, 23),
    ('2026-11', DATE '2026-11-09', 'CREDIT'::"FinanceTransactionType", 'Customer', 'Logapriyan - Rent', 60000, 24),
    ('2026-12', DATE '2026-12-02', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Gopi - EMI', 330000, 25),
    ('2026-12', DATE '2026-12-04', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Ajith - EMI', 320000, 26),
    ('2026-12', DATE '2026-12-04', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Ajith - Toll', 10000, 27),
    ('2026-12', DATE '2026-12-05', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Boopathy - EMI', 330000, 28),
    ('2026-12', DATE '2026-12-06', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Sathis & Dhina - EMI', 660000, 29),
    ('2026-12', DATE '2026-12-06', 'DEBIT'::"FinanceTransactionType", 'EMI Amount', 'Monthly EMI', 1977200, 30),
    ('2026-12', DATE '2026-12-08', 'CREDIT'::"FinanceTransactionType", 'EMI Amount', 'Pavish - EMI', 460000, 31)
), numbered AS (
  SELECT
    seed_rows.*,
    to_char(seed_rows."transactionDate", 'DDMMYYYY') AS "dateKey",
    row_number() OVER (
      PARTITION BY seed_rows."transactionDate"
      ORDER BY seed_rows."sortOrder"
    ) AS "sequenceOffset"
  FROM seed_rows
), inserted AS (
  INSERT INTO "FinanceTransaction" (
    "id", "reference", "intakeRequestId", "monthId", "date", "type", "category",
    "description", "amountPaisa", "createdBy", "updatedBy", "updatedAt"
  )
  SELECT
    gen_random_uuid(),
    'PAY-' || numbered."dateKey" || '-' || numbered."dateKey" || '-' ||
      lpad((COALESCE(payment_sequence."lastNumber", 0) + numbered."sequenceOffset")::text, 2, '0'),
    NULL,
    finance_month."id",
    numbered."transactionDate",
    numbered."type",
    numbered."category",
    numbered."description",
    numbered."amountPaisa",
    'historical-import',
    'historical-import',
    CURRENT_TIMESTAMP
  FROM numbered
  JOIN "FinanceMonth" finance_month ON finance_month."accountId" = 'primary'
    AND finance_month."month" = numbered."month"
  LEFT JOIN "PaymentSequence" payment_sequence
    ON payment_sequence."paymentDate" = numbered."dateKey"
    AND payment_sequence."tripDate" = numbered."dateKey"
  RETURNING "date"
)
INSERT INTO "PaymentSequence" ("paymentDate", "tripDate", "lastNumber")
SELECT to_char("date", 'DDMMYYYY'), to_char("date", 'DDMMYYYY'), count(*)::integer
FROM inserted
GROUP BY "date"
ON CONFLICT ("paymentDate", "tripDate")
DO UPDATE SET "lastNumber" = "PaymentSequence"."lastNumber" + EXCLUDED."lastNumber";

COMMIT;
