CREATE TYPE "FinanceTransactionType" AS ENUM ('CREDIT', 'DEBIT');

CREATE TABLE "FinanceAccount" (
    "id" VARCHAR(40) NOT NULL DEFAULT 'primary',
    "holderName" VARCHAR(160) NOT NULL,
    "bankName" VARCHAR(120) NOT NULL,
    "accountLabel" VARCHAR(80) NOT NULL,
    "minimumBalancePaisa" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "FinanceAccount_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FinanceAccount_minimumBalancePaisa_check" CHECK ("minimumBalancePaisa" >= 0)
);

CREATE TABLE "FinanceMonth" (
    "id" UUID NOT NULL,
    "accountId" VARCHAR(40) NOT NULL,
    "month" CHAR(7) NOT NULL,
    "openingBalancePaisa" INTEGER NOT NULL,
    "closingBalancePaisa" INTEGER,
    "isClosed" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMPTZ(3),
    "closedBy" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "FinanceMonth_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FinanceMonth_openingBalancePaisa_check" CHECK ("openingBalancePaisa" >= 0),
    CONSTRAINT "FinanceMonth_closingBalancePaisa_check" CHECK ("closingBalancePaisa" IS NULL OR "closingBalancePaisa" >= 0)
);

CREATE TABLE "FinanceTransaction" (
    "id" UUID NOT NULL,
    "monthId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "type" "FinanceTransactionType" NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "description" VARCHAR(120) NOT NULL,
    "amountPaisa" INTEGER NOT NULL,
    "createdBy" VARCHAR(200) NOT NULL,
    "updatedBy" VARCHAR(200) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "FinanceTransaction_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FinanceTransaction_amountPaisa_check" CHECK ("amountPaisa" > 0)
);

CREATE UNIQUE INDEX "FinanceMonth_accountId_month_key" ON "FinanceMonth"("accountId", "month");
CREATE INDEX "FinanceMonth_accountId_month_idx" ON "FinanceMonth"("accountId", "month");
CREATE INDEX "FinanceMonth_accountId_isClosed_idx" ON "FinanceMonth"("accountId", "isClosed");
CREATE INDEX "FinanceTransaction_monthId_date_id_idx" ON "FinanceTransaction"("monthId", "date", "id");

ALTER TABLE "FinanceMonth"
ADD CONSTRAINT "FinanceMonth_accountId_fkey"
FOREIGN KEY ("accountId") REFERENCES "FinanceAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FinanceTransaction"
ADD CONSTRAINT "FinanceTransaction_monthId_fkey"
FOREIGN KEY ("monthId") REFERENCES "FinanceMonth"("id") ON DELETE RESTRICT ON UPDATE CASCADE;