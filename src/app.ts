/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { reservationsRouter } from "./routes/reservations.js";
import { invoicesRouter } from "./routes/invoices.js";
import { contentRouter } from "./routes/content.js";
import { inquiriesRouter } from "./routes/inquiries.js";
import { dashboardRouter } from "./routes/dashboard.js";
import { financeRouter } from "./routes/finance.js";
import { customersRouter } from "./routes/customers.js";
import { vehiclesRouter } from "./routes/vehicles.js";
import { notFoundHandler, errorHandler } from "./middleware/errors.js";
import { draftsRouter } from "./routes/drafts.js";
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
  app.use(express.json({ limit: "64kb", strict: true }));
  app.get("/health", (_request, response) =>
    response.status(200).json({ status: "ok" }),
  );
  app.use("/api/v1/content", contentRouter);
  app.use("/api", databaseRequestContext);
  app.use(
    "/api/v1/inquiries",
    createRequestLimiter(5, 15 * 60_000),
    inquiriesRouter,
  );
  app.use("/api/v1", requireAccess);
  app.get("/api/v1/session", (_req, res) =>
    res.json({ data: { subject: res.locals.actorId, role: "staff" } }),
  );
  app.use("/api/v1/drafts", draftsRouter);
  app.use("/api/v1/customers", customersRouter);
  app.use("/api/v1/vehicles", vehiclesRouter);
  app.use("/api/v1/reservations", reservationsRouter);
  app.use("/api/v1/invoices", invoicesRouter);
  app.use("/api/v1/dashboard", dashboardRouter);
  app.use("/api/v1/finance", financeRouter);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export const app = createApp();
