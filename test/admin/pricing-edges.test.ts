/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { afterEach, expect, it, vi } from "vitest";
import {
  reservationTotal,
  calculateBilling,
} from "../../src/lib/admin/pricing.js";
import { reservationQuoteSchema } from "../../src/lib/admin/schemas.js";
import { invoiceStatusWhere } from "../../src/lib/admin/invoice-status.js";
const rental = {
  pickupAt: "2027-01-01T00:00:00Z",
  returnAt: "2027-01-02T00:00:00Z",
  billingScheme: "PACKAGE",
  packageAmountRupees: 1000,
  paymentMethod: "CASH",
  terrain: "highway",
  plannedDistanceKm: 0,
  pickupLocation: "Town",
  destination: "Town",
};
afterEach(() => {
  vi.doUnmock("../../src/content/admin-content/reservation-content.json");
  vi.resetModules();
});
it("rejects reversed dates even when called directly", () => {
  const input = reservationQuoteSchema.parse(rental);
  input.returnAt = new Date(0);
  expect(() => reservationTotal(input)).toThrow("Return must be after pickup");
});
it("includes custom charges in the calculated invoice", () => {
  const { terrain, plannedDistanceKm, pickupLocation, destination, ...input } =
    rental;
  expect([
    terrain,
    plannedDistanceKm,
    pickupLocation,
    destination,
  ]).toHaveLength(4);
  const result = calculateBilling({
    ...input,
    createdBy: "9432",
    referredBy: "booked-from-web",
    customCharges: [{ description: "Parking", amountRupees: 150 }],
  });
  expect(result.totalRupees).toBe(1150);
  expect(result.lineItems[1].description).toBe("Parking");
});
it("handles a missing terrain configuration with the documented zero surcharge fallback", async () => {
  vi.resetModules();
  vi.doMock("../../src/content/admin-content/reservation-content.json", () => ({
    default: { content: { terrainProfiles: [] } },
  }));
  const { reservationTotal: total } =
    await import("../../src/lib/admin/pricing.js");
  expect(total(reservationQuoteSchema.parse(rental))).toBe(1000);
});
it("builds explicit paid and void filters", () => {
  expect(invoiceStatusWhere("PAID")).toEqual({ status: "PAID" });
  expect(invoiceStatusWhere("VOID")).toEqual({ status: "VOID" });
});
