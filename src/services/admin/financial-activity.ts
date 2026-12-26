import { randomUUID } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.js";

export async function recordFinancialActivity(
  tx: Prisma.TransactionClient,
  event: {
    actorId: string;
    module: "finance" | "billing" | "reservations";
    financial?: boolean;
    action: string;
    entityId: string;
    reference?: string;
    details: Prisma.InputJsonObject;
  },
) {
  if (!event.actorId) return;
  await tx.adminActivity.create({
    data: {
      ...event,
      financial: event.financial ?? true,
      eventKey: randomUUID(),
    },
  });
}
