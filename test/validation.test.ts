/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { describe, expect, it } from "vitest";
import {
  reservationCreateSchema,
  reservationIntakeSchema,
  reservationUpdateSchema,
  invoiceCreateSchema,
  moneySchema,
} from "../src/lib/schemas.js";
import { reservationTotal, calculateBilling } from "../src/lib/pricing.js";
import { indiaMonthRange } from "../src/lib/dates.js";
import { draftSchema } from "../src/routes/drafts.js";
import {
  invoiceStatusWhere,
  withCurrentInvoiceStatus,
} from "../src/lib/invoice-status.js";
const rental = {
  pickupAt: "2027-01-01T10:00:00+05:30",
  returnAt: "2027-01-02T12:00:00+05:30",
  billingScheme: "DAY",
  dailyRateRupees: 2000,
  extraHourRateRupees: 100,
};
const reservation = {
  ...rental,
  reference: "RR-1",
  customerId: "11111111-1111-4111-8111-111111111111",
  vehicleId: "22222222-2222-4222-8222-222222222222",
  pickupLocation: "Komarapalayam",
  destination: "Salem",
  terrain: "highway",
  plannedDistanceKm: 100,
  paymentMethod: "CASH",
};
const billedRental = {
  ...rental,
  createdBy: "9432",
  referredBy: "booked-from-web",
};
const reservationIntake = {
  ...billedRental,
  requestId: "22222222-2222-4222-8222-222222222222",
  customer: { fullName: "Test Guest", phoneNumber: "9876543210" },
  vehicleRegistrationNumber: "TN 01 AA 1234",
  takenBy: "CUSTOMER",
  pickupLocation: "Komarapalayam",
  destination: "Salem",
  terrain: "highway",
  plannedDistanceKm: 100,
  paymentCollection: "AT_PICKUP",
};
describe("intake and pricing", () => {
  it.each([
    [{ createdBy: undefined }, ["createdBy"]],
    [{ referredBy: undefined }, ["referredBy"]],
    [
      { customer: { ...reservationIntake.customer, emergencyPhone: "12345" } },
      ["customer", "emergencyPhone"],
    ],
    [{ advancePaidRupees: 100 }, ["paymentMethod"]],
    [{ paymentCollection: "AT_BOOKING" }, ["paymentCollection"]],
  ] as const)(
    "rejects invalid reservation intake %j at %j",
    (changes, path) => {
      const parsed = reservationIntakeSchema.safeParse({
        ...reservationIntake,
        ...changes,
      });
      expect(parsed.error?.issues).toEqual(
        expect.arrayContaining([expect.objectContaining({ path })]),
      );
    },
  );
  it("requires a payment method for return money on a billing intake", () => {
    expect(() =>
      calculateBilling({ ...billedRental, returnPaidRupees: 100 }),
    ).toThrow("Payment method is required when payment is received.");
  });
  it("calculates reservation totals using the current UI rule", () => {
    expect(reservationTotal(reservationCreateSchema.parse(reservation))).toBe(
      2200,
    );
    expect(
      reservationTotal(
        reservationCreateSchema.parse({
          ...reservation,
          terrain: "hills",
          securityDepositRupees: 5000,
        }),
      ),
    ).toBe(7700);
  });
  it("rejects fabricated totals and excessive advances", () => {
    expect(() =>
      reservationTotal(
        reservationCreateSchema.parse({ ...reservation, totalAmountRupees: 1 }),
      ),
    ).toThrow();
    expect(() =>
      reservationTotal(
        reservationCreateSchema.parse({
          ...reservation,
          advancePaidRupees: 9999,
        }),
      ),
    ).toThrow();
  });
  it("preserves unspecified fields in PATCH rather than applying defaults", () => {
    expect(reservationUpdateSchema.parse({ destination: "Erode" })).toEqual({
      destination: "Erode",
    });
    expect(() => reservationUpdateSchema.parse({})).toThrow();
  });
  it.each([
    { pickupAt: null },
    { pickupAt: "2027-01-01" },
    { returnAt: "2020-01-01T00:00:00Z" },
    { status: "COMPLETED" },
    { currency: "USD" },
    { paymentMethod: "BANK" },
  ])("rejects invalid reservation input %j", (value) => {
    expect(() =>
      reservationCreateSchema.parse({ ...reservation, ...value }),
    ).toThrow();
  });
  it.each([-1, 1.5, 2_147_483_648, Infinity, NaN, "500"])(
    "rejects invalid money %s",
    (value) => expect(() => moneySchema.parse(value)).toThrow(),
  );
  it("checks invoice sum, unknown fields and excessive discounts", () => {
    const value = {
      reference: "INV-1",
      reservationId: reservation.customerId,
      subtotalRupees: 100,
      lineItems: [
        { description: "Rental", quantity: 1, unitAmountRupees: 100 },
      ],
    };
    expect(invoiceCreateSchema.parse(value).subtotalRupees).toBe(100);
    for (const extra of [
      { subtotalRupees: 99 },
      { discountRupees: 101 },
      { status: "PAID" },
    ])
      expect(() => invoiceCreateSchema.parse({ ...value, ...extra })).toThrow();
  });
  it("calculates billing charges, tax, discount and payment balance", () => {
    const result = calculateBilling({
      ...billedRental,
      paymentMethod: "UPI",
      tollChargesRupees: 200,
      discountRupees: 400,
      gstRate: 18,
      advancePaidRupees: 1000,
    });
    expect(result.subtotalRupees).toBe(2400);
    expect(result.taxRupees).toBe(360);
    expect(result.totalRupees).toBe(2360);
    expect(result.balanceRupees).toBe(1360);
  });
  it("handles kilometre and package billing", () => {
    expect(
      calculateBilling({
        ...billedRental,
        paymentMethod: "CASH",
        billingScheme: "KILOMETRE",
        perKmRateRupees: 10,
        odometerStartKm: 100,
        odometerReturnKm: 160,
        includedDistanceKm: 10,
      }).totalRupees,
    ).toBe(500);
    expect(
      calculateBilling({
        ...billedRental,
        paymentMethod: "CASH",
        billingScheme: "PACKAGE",
        packageAmountRupees: 3000,
      }).totalRupees,
    ).toBe(3000);
  });
  it.each([
    { odometerStartKm: 100, odometerReturnKm: 99 },
    { returnPaidRupees: 9999 },
    { discountRupees: 9999 },
    { dailyRateRupees: undefined },
  ])("rejects invalid billing values %j", (value) => {
    expect(() =>
      calculateBilling({ ...billedRental, paymentMethod: "CASH", ...value }),
    ).toThrow();
  });
  it("accepts only known draft fields", () => {
    expect(
      draftSchema.parse({
        kind: "reservation",
        form: { customerName: "", dailyRate: "" },
      }).kind,
    ).toBe("reservation");
    expect(() =>
      draftSchema.parse({ kind: "reservation", form: { isAdmin: true } }),
    ).toThrow();
  });
  it("filters India calendar months across UTC boundaries", () => {
    expect(indiaMonthRange(2027, 1)?.gte.toISOString()).toBe(
      "2026-12-31T18:30:00.000Z",
    );
    expect(indiaMonthRange(2027, 1)?.lt.toISOString()).toBe(
      "2027-01-31T18:30:00.000Z",
    );
  });
  it("derives overdue state without overwriting paid/void invoices", () => {
    expect(
      withCurrentInvoiceStatus({ status: "PENDING", dueAt: new Date(0) })
        .status,
    ).toBe("OVERDUE");
    expect(
      withCurrentInvoiceStatus({ status: "PAID", dueAt: new Date(0) }).status,
    ).toBe("PAID");
    expect(invoiceStatusWhere("PENDING")).toHaveProperty("OR");
  });
});
