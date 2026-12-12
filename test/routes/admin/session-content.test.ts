import { expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { app } from "../../support/route-test-context.js";
import { adminContentRouter } from "../../../src/routes/admin/content.js";

it("returns session identity and protected content", async () => {
  expect((await request(app).get("/api/v1/session")).body.data.subject).toBe(
    "staff",
  );
  for (const name of [
    "reservation",
    "billing",
    "admin",
    "reservationUi",
    "billingUi",
  ]) {
    const response = await request(app).get("/api/v1/content/" + name);
    expect(response.status).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
  }
  const admin = await request(app).get("/api/v1/content/admin");
  expect(admin.body.data.content).toMatchObject({
    navigation: {
      breadcrumbTrails: { billing: ["dashboard", "rentals", "billing"] },
    },
    shared: { formControls: { datePicker: { placeholder: "Select date" } } },
    screens: {
      reservation: { displayText: { actions: { saveDraft: "Save Draft" } } },
      billing: { displayText: { actions: { saveDraft: "Save Draft" } } },
      reservationHistory: { header: { title: expect.anything() } },
      billingHistory: { header: { title: expect.anything() } },
    },
  });
  expect(admin.body.data.content.navigationItems).toContainEqual(
    expect.objectContaining({ id: "finance", path: "/admin/finance" }),
  );
  expect(admin.body.data.content.pages).toMatchObject({
    dashboard: {
      description: expect.any(String),
      headerStatus: "Operations Overview",
      headerIcon: "space_dashboard",
    },
    settings: {
      description: expect.any(String),
      headerStatus: "System Settings",
      headerIcon: "tune",
    },
  });
  expect(admin.body.data.content.screens).toMatchObject({
    billing: { displayText: { page: { headerStatus: "BILLING INTAKE" } } },
    reservationHistory: {
      header: { title: "Reservations", description: expect.any(String) },
    },
    billingHistory: { header: { description: expect.any(String) } },
    finance: {
      header: {
        title: "Finance",
        description: expect.any(String),
        primaryActionLabel: "Register Payment",
      },
      paymentModal: {
        categories: {
          Credit: expect.arrayContaining(["Customer", "Interest"]),
          Debit: expect.arrayContaining(["Petrol", "Services"]),
        },
      },
    },
  });
  expect((await request(app).get("/missing")).status).toBe(404);
});

it("passes unknown Admin content keys to the next handler", async () => {
  const isolatedApp = express();
  isolatedApp.use("/content", adminContentRouter);

  const response = await request(isolatedApp).get("/content/unknown");

  expect(response.status).toBe(404);
});
