ALTER TABLE "PendingMoneyEntry" ADD COLUMN "deletedAt" TIMESTAMPTZ(3), ADD COLUMN "deletedBy" VARCHAR(200);
CREATE TABLE "PendingMoneyAudit" (
  "id" UUID NOT NULL,
  "entryId" UUID NOT NULL,
  "actorId" VARCHAR(200) NOT NULL,
  "action" VARCHAR(16) NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PendingMoneyAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PendingMoneyAudit_entryId_createdAt_idx" ON "PendingMoneyAudit"("entryId", "createdAt");
