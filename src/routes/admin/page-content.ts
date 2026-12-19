import pending from "../../content/admin-content/pending-money-content.json" with { type: "json" };
import dashboard from "../../content/admin-content/dashboard-content.json" with { type: "json" };
import type { RequestHandler } from "express";
import admin from "../../content/admin-content/admin-content.json" with { type: "json" };
import reservations from "../../content/admin-content/all-reservation-ui.json" with { type: "json" };
import invoices from "../../content/admin-content/billing-history-ui.json" with { type: "json" };
import vehicles from "../../content/admin-content/vehicles-ui.json" with { type: "json" };
import finance from "../../content/admin-content/finance-ui.json" with { type: "json" };
import reservation from "../../content/admin-content/reservation-content.json" with { type: "json" };
import billing from "../../content/admin-content/billing-content.json" with { type: "json" };

const screens = {
  reservations: {
    reservationHistory: reservations.ui,
    reservation: reservation.content,
  },
  invoices: { billingHistory: invoices.ui, billing: billing.content },
  vehicles: { vehicles: vehicles.ui },
  finance: { finance: finance.ui },
  "pending-money": { pendingMoney: pending.content },
  dashboard: { dashboard: dashboard.content },
};
export function pageContent(key: keyof typeof screens): RequestHandler {
  return (_req, res, next) => {
    const json = res.json.bind(res);
    res.json = (body: unknown) => {
      if (
        res.statusCode >= 200 &&
        res.statusCode < 300 &&
        body &&
        typeof body === "object"
      ) {
        const pageKey = key;
        const page =
          admin.content.pages[pageKey as keyof typeof admin.content.pages];
        return json({
          ...body,
          content: {
            pages: page ? { [pageKey]: page } : {},
            screens: screens[key],
          },
        });
      }
      return json(body);
    };
    next();
  };
}
