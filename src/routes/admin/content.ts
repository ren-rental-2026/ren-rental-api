/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import adminContent from "../../content/admin-content/admin-content.json" with { type: "json" };
import billingContent from "../../content/admin-content/billing-content.json" with { type: "json" };
import billingUi from "../../content/admin-content/billing-history-ui.json" with { type: "json" };
import vehiclesUi from "../../content/admin-content/vehicles-ui.json" with { type: "json" };
import financeUi from "../../content/admin-content/finance-ui.json" with { type: "json" };
import reservationContent from "../../content/admin-content/reservation-content.json" with { type: "json" };
import reservationUi from "../../content/admin-content/all-reservation-ui.json" with { type: "json" };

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
  reservation: reservationContent,
  billing: billingContent,
  admin: adminContentBundle,
  reservationUi,
  billingUi,
} as const;

export const adminContentRouter = Router();

adminContentRouter.get("/:key", (req, res, next) => {
  const key = String(req.params.key);
  if (!Object.hasOwn(files, key)) return next();

  res.setHeader("Cache-Control", "no-store");
  return res.json({ data: files[key as keyof typeof files] });
});
