import vehicleIntake from "../../content/admin-content/vehicle-intake-content.json" with { type: "json" };
import { Router } from "express";
import shell from "../../content/admin-content/admin-content.json" with { type: "json" };
import reservation from "../../content/admin-content/reservation-content.json" with { type: "json" };
import billing from "../../content/admin-content/billing-content.json" with { type: "json" };

export const adminFormsRouter = Router();
adminFormsRouter.get("/:kind", (req, res, next) => {
  if (req.params.kind === "vehicle") {
    res.setHeader("Cache-Control", "no-store");
    return res.json({ content: vehicleIntake.content });
  }
  if (req.params.kind !== "reservation" && req.params.kind !== "billing")
    return next();
  res.setHeader("Cache-Control", "no-store");
  res.json({
    content: {
      vehicles: shell.content.vehicles,
      screens: { reservation: reservation.content, billing: billing.content },
    },
    data: {},
  });
});
