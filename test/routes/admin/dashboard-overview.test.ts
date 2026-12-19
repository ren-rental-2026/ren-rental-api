import { describe, expect, it } from "vitest";
import request from "supertest";
import { app, db } from "../../support/route-test-context.js";
import { dashboardFinance } from "../../../src/services/admin/dashboard-service.js";

const month = {
  month: "2026-12",
  openingBalancePaisa: 10000,
  closingBalancePaisa: null,
  isClosed: false,
  transactions: [
    {
      date: new Date("2026-12-01"),
      type: "CREDIT" as const,
      amountPaisa: 5000,
    },
    { date: new Date("2026-12-02"), type: "DEBIT" as const, amountPaisa: 1000 },
  ],
};

describe("dashboard finance", () => {
  it("handles an uninitialized account and empty months", () => {
    expect(dashboardFinance(null).currentBalanceRupees).toBeNull();
    expect(
      dashboardFinance({ minimumBalancePaisa: 0, months: [] }).history,
    ).toEqual([]);
  });
  it("summarizes active and closed months and excludes future months", () => {
    const account = {
      minimumBalancePaisa: 0,
      months: [
        {
          ...month,
          month: "2027-01",
          isClosed: true,
          closingBalancePaisa: 12300,
        },
        month,
        { ...month, month: "2026-11", isClosed: true },
      ],
    };
    const result = dashboardFinance(account);
    expect(result.currentBalanceRupees).toBe(140);
    expect(result.history).toHaveLength(2);
    expect(result.transactions[1]?.type).toBe("Debit");
    expect(
      dashboardFinance({
        ...account,
        months: [{ ...month, isClosed: true, closingBalancePaisa: 9000 }],
      }).currentBalanceRupees,
    ).toBe(90);
    expect(
      dashboardFinance({ ...account, months: [{ ...month, isClosed: true }] })
        .currentBalanceRupees,
    ).toBe(140);
  });
  it("returns dashboard data with minimal recent records and standalone pending totals", async () => {
    const vehicle = {
      id: "v",
      make: "Renault",
      model: "Triber",
      modelYear: 2026,
      registrationNumber: "TN",
      variant: null,
    };
    const reservation = {
      reference: "R1",
      createdAt: new Date("2026-12-01"),
      returnAt: new Date("2027-01-01"),
      status: "CONFIRMED",
      totalAmountRupees: 100,
      customerSnapshot: { fullName: "Snapshot" },
      customer: { fullName: "Fallback" },
      vehicleId: "v",
      vehicle,
    };
    db.reservation.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([reservation])
      .mockResolvedValueOnce([reservation]);
    db.invoice.findMany.mockResolvedValue([
      {
        reference: "I1",
        status: "PAID",
        issuedAt: new Date("2026-12-01"),
        totalRupees: 100,
      },
    ]);
    db.financeAccount.findUnique.mockResolvedValue({
      minimumBalancePaisa: 0,
      months: [{ ...month, id: "month-id" }],
    });
    db.financeTransaction.groupBy.mockResolvedValue([
      {
        monthId: "month-id",
        date: month.transactions[0].date,
        type: "CREDIT",
        _sum: { amountPaisa: 5000 },
      },
    ]);
    db.pendingMoneyEntry.aggregate
      .mockResolvedValueOnce({ _sum: { amountRupees: 70 } })
      .mockResolvedValueOnce({ _sum: { amountRupees: 30 } });
    const response = await request(app).get("/api/v1/admin/dashboard/summary");
    expect(response.status).toBe(200);
    expect(response.body.data.overview.rentedCount).toBe(1);
    expect(response.body.data.overview.currentRental.customerName).toBe(
      "Snapshot",
    );
    expect(response.body.data.overview.pending.summary.pendingAmount).toBe(100);
    expect(response.body.data.overview.invoices[0].invoiceId).toBe("I1");
    expect(db.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 5 }),
    );
    expect(response.body.data.overview.history[0].credit).toBe(50);
    expect(response.body.data.overview.transactions[0].amountRupees).toBe(50);
  });
  it("handles empty dashboard and missing snapshot names", async () => {
    const row = {
      reference: "R",
      customerSnapshot: null,
      customer: { fullName: "Fallback" },
      vehicleId: "v",
      vehicle: {},
      returnAt: new Date(),
      totalAmountRupees: 0,
    };
    db.reservation.findMany.mockResolvedValue([row]);
    const response = await request(app).get("/api/v1/admin/dashboard/summary");
    expect(
      response.body.data.overview.recentReservations[0].customerSnapshot
        .fullName,
    ).toBe("Fallback");
    expect(response.body.data.overview.pending.summary.pendingAmount).toBe(0);
  });
});

it("treats null grouped ledger totals as zero", async () => {
  db.financeAccount.findUnique.mockResolvedValue({
    minimumBalancePaisa: 0,
    months: [{ ...month, id: "month-id" }],
  });
  db.financeTransaction.groupBy.mockResolvedValue([
    {
      monthId: "month-id",
      date: month.transactions[0].date,
      type: "CREDIT",
      _sum: { amountPaisa: null },
    },
  ]);
  const response = await request(app).get("/api/v1/admin/dashboard/summary");
  expect(response.status).toBe(200);
  expect(response.body.data.overview.history[0].credit).toBe(0);
});
