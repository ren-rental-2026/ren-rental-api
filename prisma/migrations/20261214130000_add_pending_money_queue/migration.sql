CREATE TYPE "PendingMoneyStatus" AS ENUM ('PENDING', 'PAID');

CREATE TABLE "PendingMoneyEntry" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "partyType" "ResponsibleParty" NOT NULL,
    "pendingSince" DATE NOT NULL,
    "details" VARCHAR(240) NOT NULL,
    "amountRupees" INTEGER NOT NULL,
    "status" "PendingMoneyStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMPTZ(3),
    "recordedBy" VARCHAR(200) NOT NULL,
    "paidBy" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "PendingMoneyEntry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PendingMoneyEntry_status_pendingSince_idx"
    ON "PendingMoneyEntry"("status", "pendingSince");
CREATE INDEX "PendingMoneyEntry_partyType_status_pendingSince_idx"
    ON "PendingMoneyEntry"("partyType", "status", "pendingSince");
