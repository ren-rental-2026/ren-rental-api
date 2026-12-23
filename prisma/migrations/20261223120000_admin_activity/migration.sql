CREATE TABLE "AdminActivity" (
  "id" UUID NOT NULL,
  "eventKey" VARCHAR(240) NOT NULL,
  "actorId" VARCHAR(200) NOT NULL,
  "module" VARCHAR(32) NOT NULL,
  "action" VARCHAR(48) NOT NULL,
  "entityId" VARCHAR(100) NOT NULL,
  "reference" VARCHAR(80),
  "financial" BOOLEAN NOT NULL,
  "details" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AdminActivity_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AdminActivity_eventKey_key" ON "AdminActivity"("eventKey");
CREATE INDEX "AdminActivity_createdAt_id_idx" ON "AdminActivity"("createdAt", "id");
CREATE INDEX "AdminActivity_financial_createdAt_id_idx" ON "AdminActivity"("financial", "createdAt", "id");
CREATE INDEX "AdminActivity_module_createdAt_id_idx" ON "AdminActivity"("module", "createdAt", "id");
