import { adminRecoveryRouter } from "./routes/admin/recovery.js";
import { adminFormsRouter } from "./routes/admin/forms.js";
import { pageContent } from "./routes/admin/page-content.js";
import { adminContextRouter } from "./routes/admin/context.js";
import { activityRouter } from "./routes/admin/activity.js";
import { adminActivityRecorder } from "./middleware/admin-activity.js";
/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { reservationsRouter } from "./routes/admin/reservations.js";
import { invoicesRouter } from "./routes/admin/invoices.js";
import { adminContentRouter } from "./routes/admin/content.js";
import { publicContentRouter } from "./routes/public/content.js";
import { createInquiriesRouter } from "./routes/public/inquiries.js";
import { dashboardRouter } from "./routes/admin/dashboard.js";
import { financeRouter } from "./routes/admin/finance.js";
import { pendingMoneyRouter } from "./routes/admin/pending-money.js";
import { settingsRouter } from "./routes/admin/settings.js";
import { customersRouter } from "./routes/admin/customers.js";
import { vehiclesRouter } from "./routes/admin/vehicles.js";
import { notFoundHandler, errorHandler } from "./middleware/errors.js";
import { draftsRouter } from "./routes/admin/drafts.js";
import {
  requireAccess,
  requirePermission,
  requirePermissionForMethod,
} from "./middleware/access.js";
import { databaseRequestContext, prisma } from "./lib/prisma.js";
import {
  createRequestLimiter,
  originGuard,
  requestContext,
} from "./middleware/security.js";
import type { CallbackEmailConfig } from "./services/public/callback-email.js";
export function createApp(
  origins = (process.env.CORS_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((value) => value.trim()),
  callbackEmailConfig: CallbackEmailConfig = {
    serviceId: process.env.EMAILJS_SERVICE_ID,
    templateId: process.env.EMAILJS_TEMPLATE_ID,
    publicKey: process.env.EMAILJS_PUBLIC_KEY,
    privateKey: process.env.EMAILJS_PRIVATE_KEY,
  },
) {
  const app = express();
  app.use(requestContext);
  app.use(originGuard(origins));
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: origins,
      credentials: true,
      exposedHeaders: ["Retry-After", "X-Request-Id"],
    }),
  );
  app.use("/api", createRequestLimiter());
  app.use(express.json({ limit: "64kb", strict: true, inflate: false }));
  app.get("/health", (_request, response) =>
    response.status(200).json({ status: "ok" }),
  );
  app.use("/api/v1/content", publicContentRouter);
  app.use("/api", databaseRequestContext);
  app.use("/ready", databaseRequestContext);
  app.get("/ready", async (_request, response, next) => {
    try {
      await prisma.customerInquiry.findFirst({
        select: {
          emailDeliveryStatus: true,
          emailDeliveryAttempts: true,
          emailDeliveryAttemptedAt: true,
          emailDeliveryRetryAt: true,
          emailSentAt: true,
        },
      });
      await prisma.idempotencyRecord.findFirst({ select: { actorId: true } });
      response.status(200).json({ status: "ready" });
    } catch (error) {
      next(error);
    }
  });
  app.use(
    "/api/v1/inquiries",
    createRequestLimiter(5, 15 * 60_000),
    createInquiriesRouter(callbackEmailConfig),
  );
  app.use("/api/v1", requireAccess);
  app.use("/api/v1/admin/recovery", adminRecoveryRouter);
  app.use("/api/v1", adminActivityRecorder);
  app.use(
    "/api/v1/admin/activity",
    requirePermission("activity:read"),
    activityRouter,
  );
  app.use(
    "/api/v1/content",
    requirePermission("admin:read"),
    adminContentRouter,
  );
  app.get("/api/v1/session", requirePermission("admin:read"), (_req, res) =>
    res.json({
      data: {
        subject: res.locals.actorId,
        role: res.locals.actorRole,
      },
    }),
  );
  app.use(
    "/api/v1/drafts",
    requirePermissionForMethod("drafts:read", "drafts:write"),
    draftsRouter,
  );
  app.use(
    "/api/v1/customers",
    requirePermissionForMethod("customers:read", "customers:write"),
    customersRouter,
  );
  app.use(
    "/api/v1/vehicles",
    requirePermissionForMethod("fleet:read", "fleet:write"),
    pageContent("vehicles"),
    vehiclesRouter,
  );
  app.use(
    "/api/v1/reservations",
    requirePermissionForMethod("reservations:read", "reservations:write"),
    pageContent("reservations"),
    reservationsRouter,
  );
  app.use(
    "/api/v1/invoices",
    requirePermissionForMethod("billing:read", "billing:write"),
    pageContent("invoices"),
    invoicesRouter,
  );
  app.use(
    "/api/v1/admin/forms",
    requirePermission("admin:read"),
    adminFormsRouter,
  );
  app.use(
    "/api/v1/admin/context",
    requirePermission("admin:read"),
    adminContextRouter,
  );
  app.use(
    "/api/v1/admin/dashboard",
    requirePermission("dashboard:read"),
    pageContent("dashboard"),
    dashboardRouter,
  );
  app.use(
    "/api/v1/finance",
    requirePermissionForMethod("finance:read", "finance:write"),
    pageContent("finance"),
    financeRouter,
  );
  app.use(
    "/api/v1/pending-money",
    requirePermissionForMethod("finance:read", "finance:write"),
    pageContent("pending-money"),
    pendingMoneyRouter,
  );
  app.use(
    "/api/v1/settings",
    requirePermissionForMethod("settings:read", "settings:write"),
    settingsRouter,
  );
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
