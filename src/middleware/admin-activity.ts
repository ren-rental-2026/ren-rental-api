/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { randomUUID } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { prisma } from "../lib/prisma.js";

type Definition = {
  module: string;
  action: string;
  financial: boolean;
  entityId?: string;
  once?: boolean;
};
function classify(req: Request): Definition | null {
  const parts = req.originalUrl.split("?")[0]!.split("/").slice(3);
  const [resource, id, operation] = parts;
  const method = req.method;
  const def = (
    module: string,
    action: string,
    financial: boolean,
    entityId?: string,
    once = false,
  ): Definition => ({ module, action, financial, entityId, once });
  const body = object(req.body);
  const financialFields = [
    "advancePaidRupees",
    "securityDepositRupees",
    "totalAmountRupees",
    "dailyRateRupees",
    "extraHourRateRupees",
    "perKmRateRupees",
    "packageAmountRupees",
    "paymentMethod",
    "paymentCollection",
  ];
  const financialChange = financialFields.some((key) =>
    Object.hasOwn(body, key),
  );
  if (resource === "reservations") {
    if (method === "POST" && (!id || id === "intake"))
      return def(
        "reservations",
        "created",
        Number(body.advancePaidRupees ?? 0) > 0 ||
          Number(body.securityDepositRupees ?? 0) > 0,
        undefined,
        true,
      );
    if (method === "PATCH" && id)
      return def(
        "reservations",
        operation === "status"
          ? "completed"
          : operation === "cancellation"
            ? "cancelled"
            : "updated",
        !operation || financialChange,
        id,
        Boolean(operation),
      );
  }
  if (resource === "invoices" && method === "POST") {
    if (!id || id === "intake")
      return def("billing", "issued", true, undefined, true);
    if (operation === "payments" || operation === "void")
      return def(
        "billing",
        operation === "payments" ? "payment recorded" : "voided",
        true,
        id,
        true,
      );
  }
  if (resource === "vehicles") {
    if (method === "POST" && !id)
      return def("vehicles", "created", false, undefined, true);
    if (id && (method === "PATCH" || method === "DELETE"))
      return def(
        "vehicles",
        method === "DELETE" ? "archived" : "updated",
        false,
        id,
        method === "DELETE",
      );
  }
  if (resource === "finance") {
    if (id === "transactions" && method === "POST" && !operation)
      return def("finance", "created", true, undefined, true);
    if (
      id === "transactions" &&
      operation &&
      (method === "PATCH" || method === "DELETE")
    )
      return def(
        "finance",
        method === "DELETE" ? "deleted" : "updated",
        true,
        operation,
        method === "DELETE",
      );
    if (
      id === "months" &&
      operation &&
      parts[3] === "complete" &&
      method === "POST"
    )
      return def("finance", "month closed", true, operation, true);
  }
  if (resource === "pending-money") {
    if (!id && method === "POST")
      return def("finance", "pending entry created", true, undefined, true);
    if (id && operation === "paid" && method === "PATCH")
      return def("finance", "marked paid", true, id, true);
    if (id && !operation && (method === "PATCH" || method === "DELETE"))
      return def(
        "finance",
        method === "DELETE" ? "pending entry deleted" : "pending entry updated",
        true,
        id,
        method === "DELETE",
      );
  }
  if (resource === "settings" && method === "PATCH")
    return def("settings", "updated", false);
  if (resource === "customers") {
    if (!id && method === "POST")
      return def("customers", "created", false, undefined, true);
    if (id && method === "PATCH") return def("customers", "updated", false, id);
  }
  return null;
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
async function financialSnapshot(
  definition: Definition,
): Promise<Record<string, string | number> | null> {
  const id = definition.entityId;
  if (
    !id ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  )
    return null;
  if (definition.module === "reservations") {
    const row = await prisma.reservation.findUnique({
      where: { id },
      select: {
        totalAmountRupees: true,
        advancePaidRupees: true,
        securityDepositRupees: true,
      },
    });
    return row
      ? {
          totalRupees: row.totalAmountRupees,
          advancePaidRupees: row.advancePaidRupees,
          securityDepositRupees: row.securityDepositRupees,
        }
      : null;
  }
  if (
    definition.module === "finance" &&
    !definition.action.startsWith("pending") &&
    definition.action !== "marked paid"
  ) {
    const row = await prisma.financeTransaction.findUnique({
      where: { id },
      select: { amountPaisa: true, type: true },
    });
    return row ? { amountRupees: row.amountPaisa / 100, type: row.type } : null;
  }
  if (
    definition.action.startsWith("pending") ||
    definition.action === "marked paid"
  ) {
    const row = await prisma.pendingMoneyEntry.findUnique({
      where: { id },
      select: { amountRupees: true, status: true },
    });
    return row ? { amountRupees: row.amountRupees, status: row.status } : null;
  }
  const row = await prisma.invoice.findUnique({
    where: { id },
    select: { totalRupees: true, status: true },
  });
  return row ? { totalRupees: row.totalRupees, status: row.status } : null;
}
export const adminActivityRecorder: RequestHandler = async (req, res, next) => {
  const definition = classify(req);
  if (!definition) return next();
  let before: Record<string, string | number> | null = null;
  if (definition.financial && definition.entityId) {
    try {
      before = await financialSnapshot(definition);
    } catch {
      console.error(
        JSON.stringify({
          event: "admin_activity_snapshot_failed",
          requestId: res.locals.requestId,
        }),
      );
    }
  }
  const json = res.json.bind(res),
    end = res.end.bind(res);
  let sending = false;
  async function record(body: unknown) {
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.locals.actorId)
      return;
    const data = object(object(body).data);
    const payment = object(data.payment);
    const result = Object.keys(payment).length ? payment : data;
    const id =
      typeof result.id === "string"
        ? result.id
        : (definition!.entityId ?? "preferences");
    const reference =
      typeof result.reference === "string"
        ? result.reference.slice(0, 80)
        : null;
    const input = object(req.body);
    const details: Record<string, unknown> = {};
    if (definition!.financial) {
      for (const key of [
        "amountRupees",
        "amount",
        "totalRupees",
        "totalAmountRupees",
        "advancePaidRupees",
        "securityDepositRupees",
        "type",
        "status",
      ]) {
        const value = result[key] ?? input[key];
        if (
          (typeof value === "number" && Number.isFinite(value)) ||
          (typeof value === "string" && value.length <= 32)
        )
          details[key] = value;
      }
    }
    let financial = definition!.financial;
    if (before) details.previous = before;
    if (definition!.financial && definition!.entityId) {
      try {
        const after = definition!.action.includes("deleted")
          ? null
          : await financialSnapshot(definition!);
        if (after) details.current = after;
        if (
          definition!.module === "reservations" &&
          definition!.action === "updated" &&
          before &&
          after
        ) {
          financial = Object.keys(after).some(
            (key) => before![key] !== after[key],
          );
          if (!financial) {
            for (const key of Object.keys(details)) delete details[key];
          }
        }
      } catch {
        console.error(
          JSON.stringify({
            event: "admin_activity_snapshot_failed",
            requestId: res.locals.requestId,
          }),
        );
      }
    }
    if (typeof input.reason === "string")
      details.reason = input.reason.slice(0, 300);
    if (definition!.action === "updated")
      details.changedFields = Object.keys(object(input.settings ?? input))
        .filter((k) => /^[a-zA-Z0-9_]{1,64}$/.test(k))
        .slice(0, 40);
    const eventKey = definition!.once
      ? [definition!.module, definition!.action, id].join(":").slice(0, 240)
      : randomUUID();
    try {
      await prisma.$executeRaw`INSERT INTO "AdminActivity" ("id", "eventKey", "actorId", "module", "action", "entityId", "reference", "financial", "details")
        VALUES (${randomUUID()}, ${eventKey}, ${String(res.locals.actorId)}, ${definition!.module}, ${definition!.action}, ${id}, ${reference}, ${financial}, ${JSON.stringify(details)}::jsonb)
        ON CONFLICT ("eventKey") DO NOTHING`;
    } catch {
      console.error(
        JSON.stringify({
          event: "admin_activity_write_failed",
          requestId: res.locals.requestId,
          module: definition!.module,
          action: definition!.action,
        }),
      );
    }
  }
  res.json = ((body: unknown) => {
    if (sending) return json(body);
    sending = true;
    void record(body).then(() => json(body));
    return res;
  }) as typeof res.json;
  res.end = ((...args: Parameters<typeof res.end>) => {
    if (res.statusCode === 204 && !sending) {
      sending = true;
      void record(null).then(() => Reflect.apply(end, res, args));
      return res;
    }
    return Reflect.apply(end, res, args);
  }) as typeof res.end;
  next();
};
