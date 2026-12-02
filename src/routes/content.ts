import { Router } from "express";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { ApiError } from "../middleware/errors.js";

const files = {
  home: "home-content.json",
  founders: "founders.json",
  reservation: "reservation-content.json",
  billing: "billing-content.json",
  admin: "admin-content.json",
  reservationUi: "all-reservation-ui.json",
  billingUi: "billing-history-ui.json",
  locations: "locations.json",
} as const;
import { requireAccess } from "../middleware/access.js";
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
    const path = new URL(`../content/${files[key.data]}`, import.meta.url);
    const content = JSON.parse(await readFile(path, "utf8"));
    res.setHeader(
      "Cache-Control",
      ["home", "founders", "locations"].includes(key.data)
        ? "public, max-age=300"
        : "no-store",
    );
    res.json({ data: content });
  },
);
