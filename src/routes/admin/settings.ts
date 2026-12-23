import { Router } from "express";
import { z } from "zod";
import {
  plainText,
  optionalContactPhone,
  optionalEmail,
  depositText,
  prefixText,
  gstinText,
} from "../../lib/input-validation.js";
import { prisma } from "../../lib/prisma.js";
import settings from "../../content/admin-content/settings-content.json" with { type: "json" };
import catalog from "../../content/admin-content/themes.json" with { type: "json" };
import defaults from "../../content/admin-content/settings-defaults.json" with { type: "json" };

const themeIds = new Set(catalog.themes.map((theme) => theme.id));
const themeSchema = z.strictObject({
  themeId: z.string().refine((id) => themeIds.has(id), "Unknown theme"),
});
const section = <T extends z.ZodRawShape>(shape: T) => z.strictObject(shape);
const text = plainText().trim().max(200);
export const valuesSchema = z.strictObject({
  business: section({
    company: text,
    tagline: text,
    phone: optionalContactPhone,
    email: optionalEmail,
    hub: text,
    gstin: gstinText,
  }),
  billing: section({
    currency: z.literal("INR (₹)"),
    gst: z.enum(["", "0%", "5%", "12%", "18%", "28%"]),
    invoicePrefix: prefixText,
    reservationPrefix: prefixText,
    deposit: depositText,
    fuel: z.enum(["", "Full-to-Full Tank", "Same-to-Same"]),
  }),
  security: section({
    timeout: plainText().max(30),
    mfa: z.boolean().nullable(),
  }),
  notifications: section({
    enquiry: z.boolean(),
    booking: z.boolean(),
    returns: z.boolean(),
    payments: z.boolean(),
  }),
  system: section({
    date: z.enum(["DD MMM YYYY", "YYYY-MM-DD", "MM/DD/YYYY"]),
    timezone: z.enum(["Asia/Kolkata", "UTC"]),
    rows: z.enum(["", "10", "25", "50"]),
  }),
  themes: section({
    selected: z.string().refine((id) => themeIds.has(id)),
    compact: z.boolean(),
    border: z.enum(["Crisp", "Soft rounded"]),
  }),
  reservations: section({
    scheme: z.enum(["day", "km", "package"]),
    deposit: depositText,
  }).default({ scheme: "day", deposit: "" }),
  payments: section({
    method: z.enum(["", "cash", "upi"]),
    collection: z.enum(["AT_RETURN", "AFTER_RETURN"]),
  }).default({ method: "", collection: "AFTER_RETURN" }),
  display: section({
    showSidebarToggle: z.boolean(),
    graphPeriod: z.enum(["weekly", "monthly", "quarterly"]).default("monthly"),
  }),
});
const settingsSchema = z.strictObject({ settings: valuesSchema });

export const settingsRouter = Router();

settingsRouter.get("/", async (_req, res) => {
  const preference = await prisma.adminThemePreference.findUnique({
    where: { actorId: String(res.locals.actorId) },
  });
  const stored = valuesSchema.safeParse(preference?.settings);
  const selected =
    preference?.themeId && themeIds.has(preference.themeId)
      ? preference.themeId
      : catalog.defaultThemeId;
  const values = stored.success ? stored.data : { ...defaults };
  res.json({
    data: {
      content: settings.content,
      catalog,
      values: { ...values, themes: { ...values.themes, selected } },
    },
  });
});

settingsRouter.patch("/", async (req, res) => {
  const actorId = String(res.locals.actorId);
  if (req.body && Object.hasOwn(req.body, "settings")) {
    const { settings: values } = settingsSchema.parse(req.body);
    const themeId = values.themes.selected;
    const saved = await prisma.adminThemePreference.upsert({
      where: { actorId },
      create: { actorId, themeId, settings: values },
      update: { themeId, settings: values },
    });
    res.json({
      data: {
        values: {
          ...values,
          themes: { ...values.themes, selected: saved.themeId },
        },
      },
    });
    return;
  }
  const { themeId } = themeSchema.parse(req.body);
  const saved = await prisma.adminThemePreference.upsert({
    where: { actorId },
    create: { actorId, themeId },
    update: { themeId },
  });
  res.json({ data: { themeId: saved.themeId } });
});
