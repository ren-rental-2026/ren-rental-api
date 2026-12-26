/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { randomUUID } from "node:crypto";
import type { Request, RequestHandler } from "express";
import { prisma } from "../lib/prisma.js";

function classify(req: Request) {
  const [resource, id] = req.originalUrl.split("?")[0]!.split("/").slice(3);
  const method = req.method;
  const definition = (module: string, action: string, once = false) => ({
    module,
    action,
    entityId: id,
    once,
  });

  if (resource === "vehicles") {
    if (!id && method === "POST")
      return definition("vehicles", "created", true);
    if (id && method === "PATCH") return definition("vehicles", "updated");
    if (id && method === "DELETE")
      return definition("vehicles", "archived", true);
  }
  if (resource === "settings" && method === "PATCH")
    return definition("settings", "updated");
  if (resource === "customers") {
    if (!id && method === "POST")
      return definition("customers", "created", true);
    if (id && method === "PATCH") return definition("customers", "updated");
  }
  return null;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Reservation, billing, and finance services write their own transactional audit events.
export const adminActivityRecorder: RequestHandler = (req, res, next) => {
  const definition = classify(req);
  if (!definition) return next();
  const json = res.json.bind(res);
  const end = res.end.bind(res);
  let sending = false;

  async function record(body: unknown) {
    if (res.statusCode < 200 || res.statusCode >= 300 || !res.locals.actorId)
      return;
    const result = object(object(body).data);
    const entityId =
      typeof result.id === "string"
        ? result.id
        : (definition?.entityId ?? "preferences");
    const reference =
      typeof result.reference === "string"
        ? result.reference.slice(0, 80)
        : null;
    const input = object(req.body);
    const details =
      definition?.action === "updated"
        ? {
            changedFields: Object.keys(object(input.settings ?? input))
              .filter((key) => /^[a-zA-Z0-9_]{1,64}$/.test(key))
              .slice(0, 40),
          }
        : {};
    const eventKey = definition?.once
      ? [definition.module, definition.action, entityId].join(":").slice(0, 240)
      : randomUUID();
    try {
      await prisma.$executeRaw`INSERT INTO "AdminActivity" ("id", "eventKey", "actorId", "module", "action", "entityId", "reference", "financial", "details")
        VALUES (${randomUUID()}, ${eventKey}, ${String(res.locals.actorId)}, ${definition!.module}, ${definition!.action}, ${entityId}, ${reference}, false, ${JSON.stringify(details)}::jsonb)
        ON CONFLICT ("eventKey") DO NOTHING`;
    } catch {
      console.error(
        JSON.stringify({
          event: "admin_activity_write_failed",
          requestId: res.locals.requestId,
          module: definition?.module,
          action: definition?.action,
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
