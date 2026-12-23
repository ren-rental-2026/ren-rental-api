import { expect, it } from "vitest";
import request from "supertest";
import { app, db } from "../../support/route-test-context.js";

it.each([
  null,
  {
    themeId: "gold",
    settings: { display: { showSidebarToggle: false, graphPeriod: "weekly" } },
  },
  { themeId: "unknown", settings: { display: { graphPeriod: "invalid" } } },
])("returns shared context for preference %s", async (preference) => {
  db.adminThemePreference.findUnique.mockResolvedValue(preference);
  const response = await request(app).get("/api/v1/admin/context");
  expect(response.status).toBe(200);
  expect(response.body.content.navigationItems.length).toBeGreaterThan(0);
  expect(response.body.content.vehicles).toBeUndefined();
  expect(response.body.data.theme.id).toBe("gold");
  expect(response.body.data.display.graphPeriod).toBe(
    preference?.settings?.display?.graphPeriod === "weekly"
      ? "weekly"
      : "monthly",
  );
});

it("returns saved reservation and payment defaults in context", async () => {
  db.adminThemePreference.findUnique.mockResolvedValue({
    themeId: "gold",
    settings: {
      reservations: { scheme: "km", deposit: "5000" },
      payments: { method: "upi", collection: "AT_RETURN" },
      display: { showSidebarToggle: true, graphPeriod: "quarterly" },
    },
  });
  const response = await request(app).get("/api/v1/admin/context");
  expect(response.body.data.reservations.scheme).toBe("km");
  expect(response.body.data.payments.method).toBe("upi");
  expect(response.body.data.display.graphPeriod).toBe("quarterly");
});

it.each(["P2021", "P2022"])(
  "uses defaults when preference schema is unavailable (%s)",
  async (code) => {
    db.adminThemePreference.findUnique.mockRejectedValue({ code });
    const response = await request(app).get("/api/v1/admin/context");
    expect(response.status).toBe(200);
    expect(response.body.data.theme.id).toBe("gold");
    expect(response.body.data.display.graphPeriod).toBe("monthly");
  },
);

it("preserves unexpected database failures", async () => {
  db.adminThemePreference.findUnique.mockRejectedValue(
    new Error("Database unavailable"),
  );
  const response = await request(app).get("/api/v1/admin/context");
  expect(response.status).toBe(500);
});

it("returns every admin page header and a resolvable breadcrumb trail", async () => {
  db.adminThemePreference.findUnique.mockResolvedValue(null);
  const response = await request(app).get("/api/v1/admin/context");
  const { pages, navigation } = response.body.content;
  for (const key of [
    "dashboard",
    "reservations",
    "vehicles",
    "billing-history",
    "finance",
    "finance-pending",
    "settings",
    "reservation-intake",
    "editReservation",
    "bill-intake",
  ]) {
    expect(pages[key].title).toBeTruthy();
    expect(pages[key].description).toBeTruthy();
    expect(
      navigation.breadcrumbTrails[pages[key].breadcrumbTrail].length,
    ).toBeGreaterThan(0);
  }
});

it("falls back for malicious saved defaults", async () => {
  db.adminThemePreference.findUnique.mockResolvedValue({
    themeId: "gold",
    settings: {
      reservations: { scheme: "day", deposit: "<script>" },
      payments: { method: "invalid", collection: "AT_RETURN" },
    },
  });
  const result = await request(app).get("/api/v1/admin/context");
  expect(result.body.data.reservations).toEqual({ scheme: "day", deposit: "" });
  expect(result.body.data.payments).toEqual({
    method: "",
    collection: "AFTER_RETURN",
  });
});
