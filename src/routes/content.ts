import { Router } from "express";
import adminContent from "../AEM/admin-content.json" with { type: "json" };
import billingContent from "../AEM/billing-content.json" with { type: "json" };
import billingUi from "../AEM/billing-history-ui.json" with { type: "json" };
import founders from "../AEM/founders.json" with { type: "json" };
import homeContent from "../AEM/home-content.json" with { type: "json" };
import locations from "../AEM/locations.json" with { type: "json" };
import reservationContent from "../AEM/reservation-content.json" with { type: "json" };
import reservationUi from "../AEM/all-reservation-ui.json" with { type: "json" };
import { z } from "zod";
import { ApiError } from "../middleware/errors.js";
import { requireAccess } from "../middleware/access.js";

const files = {
  home: homeContent,
  founders,
  reservation: reservationContent,
  billing: billingContent,
  admin: adminContent,
  reservationUi,
  billingUi,
  locations,
} as const;
export const contentRouter = Router();
contentRouter.get(
  "/:key",
  (req, res, next) => {
    const key = String(req.params.key);
    if (["home", "founders", "locations"].includes(key) || !(key in files))
      return next();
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
      ["home", "founders", "locations"].includes(key.data)
        ? "public, max-age=300"
        : "no-store",
    );
    res.json({ data: files[key.data] });
  },
);
