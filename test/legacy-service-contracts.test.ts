import { expect, it } from "vitest";
import {
  app,
  db,
  booking,
  seedFinance,
  id,
} from "./support/route-test-context.js";
import request from "supertest";
import { listReservations } from "../src/services/admin/reservation-service.js";
import { listInvoices } from "../src/services/admin/invoice-service.js";
import { getFinanceLedger } from "../src/services/admin/finance-service.js";

it("retains unpaginated reservation and invoice service contracts", async () => {
  db.reservation.findMany.mockResolvedValue([booking]);
  const result = await listReservations({});
  expect(result.data).toHaveLength(1);
  expect(result.summary.confirmedCount).toBe(1);
  db.invoice.findMany.mockResolvedValue([]);
  expect((await listInvoices({})).pagination.total).toBe(0);
});
it("returns paginated finance totals independently of the visible page", async () => {
  seedFinance();
  db.$queryRaw.mockImplementation(async (query) => {
    const sql = Array.isArray(query)
      ? query.join("?")
      : String(query?.sql ?? query?.text ?? "");
    return sql.includes("count(*)") ? [{ count: 4n }] : [];
  });
  const result = await getFinanceLedger("2026-12", 2, 2, {
    type: "CREDIT",
    search: "rent",
  });
  expect(result.pagination).toEqual({
    page: 2,
    pageSize: 2,
    total: 4,
    totalPages: 2,
  });
});

it("loads reservation history with numeric and textual searches", async () => {
  db.reservation.findMany.mockResolvedValue([]);
  db.reservation.groupBy.mockResolvedValue([
    { status: "CONFIRMED", _count: { _all: 1 } },
  ]);
  db.$queryRaw.mockResolvedValue([{ month: "2026-12" }]);
  for (const search of ["1234", "Confirmed", "9999999999"]) {
    const result = await listReservations({
      history: true,
      page: 1,
      year: 2026,
      month: 12,
      search,
    });
    expect(result.history?.months).toEqual(["2026-12"]);
  }
});

it("loads reservation billing details using both reference formats", async () => {
  const { getReservation } =
    await import("../src/services/admin/reservation-service.js");
  for (const identifier of [id, "RR-1"]) {
    await getReservation(identifier, {
      forBilling: true,
      canCreateInvoice: true,
    });
  }
  expect(db.reservation.findUnique).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ reference: "RR-1" }),
    }),
  );
});

it("quotes billing and legacy reservations", async () => {
  const response = await request(app).post("/api/v1/invoices/quote").send({
    pickupAt: "2027-01-01T00:00:00Z",
    returnAt: "2027-01-02T00:00:00Z",
    billingScheme: "PACKAGE",
    packageAmountRupees: 1000,
    createdBy: "9432",
    referredBy: "booked-from-web",
  });
  expect(response.status).toBe(200);
  const { createReservation } =
    await import("../src/services/admin/reservation-service.js");
  db.vehicle.findUnique.mockResolvedValue({ id, active: true });
  db.reservation.findFirst.mockResolvedValue(null);
  db.reservation.create.mockResolvedValue(booking);
  await createReservation({
    ...booking,
    pickupAt: booking.pickupAt,
    returnAt: booking.returnAt,
  } as never);
  expect(db.reservation.create).toHaveBeenCalled();
});

it("rejects ledger changes and closure outside supported balances", async () => {
  const { updateFinanceTransaction, completeFinanceMonth } =
    await import("../src/services/admin/finance-service.js");
  const { financeMonth, financeTransaction } =
    await import("./support/route-test-context.js");
  seedFinance();
  db.financeTransaction.findUnique.mockResolvedValue({
    ...financeTransaction,
    month: financeMonth,
  });
  db.financeTransaction.groupBy.mockResolvedValue([]);
  await expect(
    updateFinanceTransaction(
      id,
      { type: "Debit", amountRupees: 100000 },
      "staff",
    ),
  ).rejects.toMatchObject({ code: "FINANCE_BALANCE_OUT_OF_RANGE" });
  db.financeMonth.findFirst
    .mockResolvedValueOnce({
      ...financeMonth,
      openingBalancePaisa: -100,
      transactions: [],
    })
    .mockResolvedValueOnce(financeMonth);
  await expect(completeFinanceMonth("2026-12", "staff")).rejects.toMatchObject({
    code: "FINANCE_BALANCE_OUT_OF_RANGE",
  });
});
