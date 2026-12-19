import { expect, it } from "vitest";
import request from "supertest";
import { app, db } from "../../support/route-test-context.js";

it.each([null, 200])(
  "calculates dashboard totals with aggregate %s",
  async (amount) => {
    const aggregate = {
      _sum: {
        totalRupees: amount,
        amountRupees: amount,
        securityDepositRupees: amount,
      },
      _count: 1,
    };
    db.reservation.aggregate.mockResolvedValue(aggregate);
    db.invoice.aggregate.mockResolvedValue(aggregate);
    db.invoicePayment.aggregate.mockResolvedValue(aggregate);
    const response = await request(app).get("/api/v1/admin/dashboard/summary");
    expect(response.status).toBe(200);
    expect(response.body.data.depositsHeldRupees).toBe(amount ?? 0);
    expect(response.body.data.invoices.pendingAmountRupees).toBe(0);
  },
);
