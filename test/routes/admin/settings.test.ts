import { expect, it } from "vitest";
import request from "supertest";
import { app, db } from "../../support/route-test-context.js";

it("returns the palette catalog and the user's saved preference", async () => {
  db.adminThemePreference.findUnique.mockResolvedValue(null);
  const response = await request(app).get("/api/v1/settings");
  expect(response.status).toBe(200);
  expect(response.body.data.catalog.themes).toHaveLength(16);
  expect(response.body.data.values.themes.selected).toBe("gold");
  for (const themeId of [
    "charcoal-emerald",
    "emerald",
    "rose",
    "violet",
    "deleted-theme",
  ]) {
    db.adminThemePreference.findUnique.mockResolvedValue({ themeId });
    const next = await request(app).get("/api/v1/settings");
    expect(next.body.data.values.themes.selected).toBe(
      themeId === "charcoal-emerald" ? themeId : "gold",
    );
  }
  expect(db.adminThemePreference.findUnique).toHaveBeenCalledWith({
    where: { actorId: "staff" },
  });
});

it("saves only a valid theme for the authenticated staff member", async () => {
  db.adminThemePreference.upsert.mockResolvedValue({ themeId: "sky" });
  const response = await request(app)
    .patch("/api/v1/settings")
    .send({ themeId: "sky" });
  expect(response.body.data.themeId).toBe("sky");
  expect(db.adminThemePreference.upsert).toHaveBeenCalledWith({
    where: { actorId: "staff" },
    create: { actorId: "staff", themeId: "sky" },
    update: { themeId: "sky" },
  });
  expect(
    (await request(app).patch("/api/v1/settings").send({ themeId: "invalid" }))
      .status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .patch("/api/v1/settings")
        .send({ themeId: "sky", actorId: "other" })
    ).status,
  ).toBe(400);
});

it("accepts each of the six newly imported charcoal themes", async () => {
  const catalog = (await request(app).get("/api/v1/settings")).body.data
    .catalog;
  const charcoalThemes = catalog.themes.filter((theme: { id: string }) =>
    theme.id.startsWith("charcoal-"),
  );
  expect(charcoalThemes).toHaveLength(6);
  for (const theme of charcoalThemes) {
    db.adminThemePreference.upsert.mockResolvedValue({ themeId: theme.id });
    const response = await request(app)
      .patch("/api/v1/settings")
      .send({ themeId: theme.id });
    expect(response.status).toBe(200);
    expect(response.body.data.themeId).toBe(theme.id);
  }
});

it("rejects saving removed theme ids", async () => {
  for (const themeId of ["emerald", "rose", "violet"]) {
    const response = await request(app)
      .patch("/api/v1/settings")
      .send({ themeId });
    expect(response.status).toBe(400);
  }
  expect(db.adminThemePreference.upsert).not.toHaveBeenCalled();
});

it("persists validated settings for the authenticated staff member", async () => {
  const current = await request(app).get("/api/v1/settings");
  const settings = current.body.data.values;
  settings.business.company = "Example Rental";
  settings.display.showSidebarToggle = false;
  db.adminThemePreference.upsert.mockResolvedValue({ themeId: "gold" });
  const response = await request(app)
    .patch("/api/v1/settings")
    .send({ settings });
  expect(response.status).toBe(200);
  expect(response.body.data.values.business.company).toBe("Example Rental");
  expect(db.adminThemePreference.upsert).toHaveBeenCalledWith({
    where: { actorId: "staff" },
    create: { actorId: "staff", themeId: "gold", settings },
    update: { themeId: "gold", settings },
  });
  settings.display.showSidebarToggle = "invalid";
  expect(
    (await request(app).patch("/api/v1/settings").send({ settings })).status,
  ).toBe(400);
});

it("loads valid saved settings and falls back for invalid stored settings", async () => {
  const initial = (await request(app).get("/api/v1/settings")).body.data.values;
  initial.business.company = "Saved Rental";
  db.adminThemePreference.findUnique.mockResolvedValue({
    themeId: "sky",
    settings: initial,
  });
  const saved = await request(app).get("/api/v1/settings");
  expect(saved.body.data.values.business.company).toBe("Saved Rental");
  expect(saved.body.data.values.themes.selected).toBe("sky");
  db.adminThemePreference.findUnique.mockResolvedValue({
    themeId: "removed",
    settings: {},
  });
  const fallback = await request(app).get("/api/v1/settings");
  expect(fallback.body.data.values.themes.selected).toBe("gold");
  expect(fallback.body.data.values.display.showSidebarToggle).toBe(true);
});
