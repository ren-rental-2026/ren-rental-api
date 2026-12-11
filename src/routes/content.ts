/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import adminContent from "../content/admin-content/admin-content.json" with { type: "json" };
import billingContent from "../content/admin-content/billing-content.json" with { type: "json" };
import billingUi from "../content/admin-content/billing-history-ui.json" with { type: "json" };
import vehiclesUi from "../content/admin-content/vehicles-ui.json" with { type: "json" };
import financeUi from "../content/admin-content/finance-ui.json" with { type: "json" };
import homeContent from "../content/home-content/home-content-bundle.js";
import locations from "../content/locations.json" with { type: "json" };
import reservationContent from "../content/admin-content/reservation-content.json" with { type: "json" };
import reservationUi from "../content/admin-content/all-reservation-ui.json" with { type: "json" };
import { z } from "zod";
import { ApiError } from "../middleware/errors.js";
import { requireAccess } from "../middleware/access.js";

const adminContentBundle = {
  schemaVersion: adminContent.schemaVersion,
  content: {
    ...adminContent.content,
    screens: {
      reservation: reservationContent.content,
      billing: billingContent.content,
      reservationHistory: reservationUi.ui,
      billingHistory: billingUi.ui,
      vehicles: vehiclesUi.ui,
      finance: financeUi.ui,
    },
  },
};

const files = {
  home: homeContent,
  reservation: reservationContent,
  billing: billingContent,
  admin: adminContentBundle,
  reservationUi,
  billingUi,
  locations,
} as const;
export const contentRouter = Router();
contentRouter.get(
  "/:key",
  (req, res, next) => {
    const key = String(req.params.key);
    if (["home", "locations"].includes(key) || !(key in files)) return next();
    return requireAccess(req, res, next);
  },
  async (req, res) => {
    const key = z
      .enum(
        Object.keys(files) as [keyof typeof files, ...(keyof typeof files)[]],
      )
      .safeParse(req.params.key);
    if (!key.success)
      throw new ApiError(
        404,
        "Content resource was not found.",
        "CONTENT_NOT_FOUND",
      );
    res.setHeader(
      "Cache-Control",
      ["home", "locations"].includes(key.data)
        ? "public, max-age=300"
        : "no-store",
    );
    res.json({ data: files[key.data] });
  },
);
