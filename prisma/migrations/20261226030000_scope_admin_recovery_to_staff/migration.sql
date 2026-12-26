-- Existing keys stay valid. Their owner cannot be inferred safely.
ALTER TABLE "IdempotencyRecord" ADD COLUMN "actorId" VARCHAR(200);
