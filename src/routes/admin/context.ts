import { Router } from "express";
import { valuesSchema } from "./settings.js";
import { prisma } from "../../lib/prisma.js";
import shell from "../../content/admin-content/admin-content.json" with { type: "json" };
import themes from "../../content/admin-content/themes.json" with { type: "json" };
import defaults from "../../content/admin-content/settings-defaults.json" with { type: "json" };

export const adminContextRouter = Router();
adminContextRouter.get("/", async (_req, res) => {
  let preference: Awaited<
    ReturnType<typeof prisma.adminThemePreference.findUnique>
  > = null;
  try {
    preference = await prisma.adminThemePreference.findUnique({
      where: { actorId: String(res.locals.actorId) },
    });
  } catch (error) {
    // Allow the admin shell to load with defaults during a rolling schema rollout.
    // Settings writes still require the preferences migration.
    if (!(
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error.code === "P2021" || error.code === "P2022")
    ))
      throw error;
    console.warn(
      JSON.stringify({ event: "admin_preferences_schema_unavailable" }),
    );
  }
  const theme =
    themes.themes.find((item) => item.id === preference?.themeId) ??
    themes.themes.find((item) => item.id === themes.defaultThemeId)!;
  const saved = preference?.settings as Partial<typeof defaults> | undefined;
  const reservations = valuesSchema.shape.reservations.safeParse(
    saved?.reservations,
  );
  const payments = valuesSchema.shape.payments.safeParse(saved?.payments);
  const {
    brandName,
    systemStatus,
    navigationItems,
    navigation,
    shared,
    pages,
  } = shell.content;
  const content = {
    brandName,
    systemStatus,
    navigationItems,
    navigation,
    shared,
    pages,
  };
  res.setHeader("Cache-Control", "no-store");
  res.json({
    content,
    data: {
      theme,
      defaultThemeId: themes.defaultThemeId,
      reservations: reservations.success
        ? reservations.data
        : defaults.reservations,
      payments: payments.success ? payments.data : defaults.payments,
      display: {
        showSidebarToggle:
          typeof saved?.display?.showSidebarToggle === "boolean"
            ? saved.display.showSidebarToggle
            : defaults.display.showSidebarToggle,
        graphPeriod: ["weekly", "monthly", "quarterly"].includes(
          saved?.display?.graphPeriod ?? "",
        )
          ? saved!.display!.graphPeriod
          : defaults.display.graphPeriod,
      },
    },
  });
});
