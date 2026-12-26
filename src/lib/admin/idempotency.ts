/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { createHash } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../prisma.js";
import { ApiError } from "../../middleware/errors.js";

export function requestFingerprint(payload: unknown) {
  const serialized = JSON.stringify(payload, (_key, value: unknown) => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, (value as Record<string, unknown>)[key]]),
      );
    }
    return value;
  });
  return createHash("sha256").update(serialized).digest("hex");
}

export function assertNewIdempotentRequest(replay: boolean) {
  if (replay)
    throw new ApiError(
      409,
      "This request was already completed and its original record is no longer available.",
      "IDEMPOTENCY_RESULT_UNAVAILABLE",
    );
}

function isRetryableConflict(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "P2034" || error.code === "P2002")
  );
}

/** Keep the request fingerprint and business write in the same transaction. */
export async function idempotentTransaction<T>(
  scope: string,
  key: string,
  payload: unknown,
  work: (
    tx: Prisma.TransactionClient,
    replay: boolean,
    resultId: string | null,
  ) => Promise<{ result: T; created: boolean; resultId?: string }>,
  actorId?: string,
): Promise<T> {
  const fingerprint = requestFingerprint(payload);
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const previous = await tx.idempotencyRecord.findUnique({
            where: { scope_key: { scope, key } },
          });
          if (previous?.actorId && previous.actorId !== actorId)
            throw new ApiError(
              409,
              "This request ID is already associated with another operation.",
              "IDEMPOTENCY_CONFLICT",
            );
          if (previous?.fingerprint && previous.fingerprint !== fingerprint)
            throw new ApiError(
              409,
              "This request ID was already used with different data.",
              "IDEMPOTENCY_CONFLICT",
            );
          const { result, created, resultId } = await work(
            tx,
            Boolean(previous),
            previous?.resultId ?? null,
          );
          if (created)
            await tx.idempotencyRecord.create({
              data: { scope, key, fingerprint, resultId, actorId },
            });
          return result;
        },
        { isolationLevel: "Serializable", timeout: 10_000 },
      );
    } catch (error) {
      if (!isRetryableConflict(error) || attempt >= 2) throw error;
      // A fresh transaction can see the winner of a concurrent write.
      await new Promise<void>((resolve) =>
        setTimeout(resolve, 20 * 2 ** attempt),
      );
    }
  }
}
