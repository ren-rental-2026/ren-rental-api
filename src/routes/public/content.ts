/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { ApiError } from "../../middleware/errors.js";
import homeContent from "../../content/home-content/home-content-bundle.js";
import locations from "../../content/home-content/locations.json" with { type: "json" };

const protectedContentKeys = new Set([
  "reservation",
  "billing",
  "admin",
  "reservationUi",
  "billingUi",
]);

const files = {
  home: homeContent,
  locations,
} as const;

export const publicContentRouter = Router();

publicContentRouter.get("/:key", (req, res, next) => {
  const key = String(req.params.key);
  if (!Object.hasOwn(files, key)) {
    if (protectedContentKeys.has(key)) return next();
    return next(
      new ApiError(404, "Content was not found.", "CONTENT_NOT_FOUND"),
    );
  }

  res.setHeader("Cache-Control", "public, max-age=300");
  return res.json({ data: files[key as keyof typeof files] });
});
