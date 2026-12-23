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
import { inquiriesRouter } from "./routes/public/inquiries.js";
import { dashboardRouter } from "./routes/admin/dashboard.js";
import { financeRouter } from "./routes/admin/finance.js";
import { pendingMoneyRouter } from "./routes/admin/pending-money.js";
import { settingsRouter } from "./routes/admin/settings.js";
import { customersRouter } from "./routes/admin/customers.js";
import { vehiclesRouter } from "./routes/admin/vehicles.js";
import { notFoundHandler, errorHandler } from "./middleware/errors.js";
import { draftsRouter } from "./routes/admin/drafts.js";
import { requireAccess } from "./middleware/access.js";
import { databaseRequestContext } from "./lib/prisma.js";
import {
  createRequestLimiter,
  originGuard,
  requestContext,
} from "./middleware/security.js";
export function createApp(
  origins = (process.env.CORS_ORIGIN ?? "http://localhost:5173")
    .split(",")
    .map((value) => value.trim()),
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
    }),
  );
  app.use("/api", createRequestLimiter());
  app.use(express.json({ limit: "64kb", strict: true, inflate: false }));
  app.get("/health", (_request, response) =>
    response.status(200).json({ status: "ok" }),
  );
  app.use("/api/v1/content", publicContentRouter);
  app.use("/api", databaseRequestContext);
  app.use(
    "/api/v1/inquiries",
    createRequestLimiter(5, 15 * 60_000),
    inquiriesRouter,
  );
  app.use("/api/v1", requireAccess);
  app.use("/api/v1", adminActivityRecorder);
  app.use("/api/v1/admin/activity", activityRouter);
  app.use("/api/v1/content", adminContentRouter);
  app.get("/api/v1/session", (_req, res) =>
    res.json({ data: { subject: res.locals.actorId, role: "staff" } }),
  );
  app.use("/api/v1/drafts", draftsRouter);
  app.use("/api/v1/customers", customersRouter);
  app.use("/api/v1/vehicles", pageContent("vehicles"), vehiclesRouter);
  app.use(
    "/api/v1/reservations",
    pageContent("reservations"),
    reservationsRouter,
  );
  app.use("/api/v1/invoices", pageContent("invoices"), invoicesRouter);
  app.use("/api/v1/admin/forms", adminFormsRouter);
  app.use("/api/v1/admin/context", adminContextRouter);
  app.use("/api/v1/admin/dashboard", pageContent("dashboard"), dashboardRouter);
  app.use("/api/v1/finance", pageContent("finance"), financeRouter);
  app.use(
    "/api/v1/pending-money",
    pageContent("pending-money"),
    pendingMoneyRouter,
  );
  app.use("/api/v1/settings", settingsRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
