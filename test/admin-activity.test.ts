/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { beforeEach, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
const db = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  reservation: { findUnique: vi.fn() },
  financeTransaction: { findUnique: vi.fn() },
  pendingMoneyEntry: { findUnique: vi.fn() },
  invoice: { findUnique: vi.fn() },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: db }));
import { adminActivityRecorder } from "../src/middleware/admin-activity.js";

const id = "11111111-1111-4111-8111-111111111111";
const reservation = {
  totalAmountRupees: 1000,
  advancePaidRupees: 100,
  securityDepositRupees: 0,
};
beforeEach(() => {
  vi.resetAllMocks();
  db.$executeRaw.mockResolvedValue(1);
  db.reservation.findUnique.mockResolvedValue(reservation);
  db.financeTransaction.findUnique.mockResolvedValue({
    amountPaisa: 25000,
    type: "CREDIT",
  });
  db.pendingMoneyEntry.findUnique.mockResolvedValue({
    amountRupees: 250,
    status: "PENDING",
  });
  db.invoice.findUnique.mockResolvedValue({
    totalRupees: 1000,
    status: "PENDING",
  });
});

async function invoke(
  path: string,
  method: string,
  body: unknown = {},
  data: unknown = { id, reference: "REF-1" },
  status = 200,
  actor: string | null = "staff",
  empty = false,
) {
  const req = { originalUrl: "/api/v1/" + path, method, body } as Request;
  let finish!: (value: unknown) => void;
  const sent = new Promise((resolve) => {
    finish = resolve;
  });
  const res = {
    statusCode: status,
    locals: { actorId: actor, requestId: "request" },
    json: vi.fn((value) => {
      finish(value);
      return res;
    }),
    end: vi.fn(() => {
      finish(null);
      return res;
    }),
  };
  const next = vi.fn();
  await adminActivityRecorder(
    req,
    res as unknown as Response,
    next as NextFunction,
  );
  expect(next).toHaveBeenCalledOnce();
  if (empty) res.end();
  else res.json({ data });
  await sent;
  return res;
}

it.each([
  ["reservations", "POST", "created", false],
  ["reservations/intake", "POST", "created", false],
  ["reservations/" + id + "/status", "PATCH", "completed", false],
  ["reservations/" + id + "/cancellation", "PATCH", "cancelled", false],
  ["vehicles", "POST", "created", false],
  ["vehicles/" + id, "PATCH", "updated", false],
  ["vehicles/" + id, "DELETE", "archived", false],
  ["invoices", "POST", "issued", true],
  ["invoices/intake", "POST", "issued", true],
  ["invoices/" + id + "/payments", "POST", "payment recorded", true],
  ["invoices/" + id + "/void", "POST", "voided", true],
  ["finance/transactions", "POST", "created", true],
  ["finance/transactions/" + id, "PATCH", "updated", true],
  ["finance/transactions/" + id, "DELETE", "deleted", true],
  ["finance/months/2026-12/complete", "POST", "month closed", true],
  ["pending-money", "POST", "pending entry created", true],
  ["pending-money/" + id + "/paid", "PATCH", "marked paid", true],
  ["pending-money/" + id, "PATCH", "pending entry updated", true],
  ["pending-money/" + id, "DELETE", "pending entry deleted", true],
  ["settings", "PATCH", "updated", false],
  ["customers", "POST", "created", false],
  ["customers/" + id, "PATCH", "updated", false],
])("records %s %s", async (path, method, action, financial) => {
  await invoke(
    path,
    method,
    { reason: "Correction", amountRupees: 250 },
    { id, reference: "REF-1" },
    method === "DELETE" && path.startsWith("finance/") ? 204 : 200,
    "staff",
    method === "DELETE" && path.startsWith("finance/"),
  );
  const values = db.$executeRaw.mock.calls[0]!;
  expect(values).toContain(action);
  expect(values).toContain(financial);
  expect(values).toContain("staff");
  expect(JSON.parse(values.at(-1))).toMatchObject({ reason: "Correction" });
});

it("records changed financial values and suppresses unchanged ones", async () => {
  db.reservation.findUnique
    .mockResolvedValueOnce(reservation)
    .mockResolvedValueOnce({ ...reservation, totalAmountRupees: 2000 });
  await invoke("reservations/" + id, "PATCH", { dailyRateRupees: 2000 });
  expect(db.$executeRaw.mock.calls[0]).toContain(true);
  expect(JSON.parse(db.$executeRaw.mock.calls[0]!.at(-1))).toMatchObject({
    previous: { totalRupees: 1000 },
    current: { totalRupees: 2000 },
  });
  await invoke("reservations/" + id, "PATCH", { pickupLocation: "Town" });
  expect(db.$executeRaw.mock.calls[1]).toContain(false);
});

it("handles payment envelopes, missing ids and optional details", async () => {
  await invoke(
    "invoices/" + id + "/payments",
    "POST",
    {},
    { payment: { id, amountRupees: 500, reference: "PAY-1" } },
  );
  await invoke(
    "settings",
    "PATCH",
    { settings: { themes: {}, "bad-key": true } },
    null,
  );
  expect(JSON.parse(db.$executeRaw.mock.calls[1]!.at(-1))).toEqual({
    changedFields: ["themes"],
  });
});

it("skips reads, quotes, unsupported routes, failed responses and missing actors", async () => {
  await invoke("reservations", "GET");
  await invoke("reservations/quote", "POST");
  await invoke("invoices/quote", "POST");
  await invoke("unknown", "POST");
  await invoke("vehicles", "POST", {}, {}, 400);
  await invoke("vehicles", "POST", {}, {}, 200, null);
  expect(db.$executeRaw).not.toHaveBeenCalled();
});

it("continues when snapshots or activity writes fail", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  db.reservation.findUnique.mockRejectedValue(new Error("snapshot"));
  db.$executeRaw.mockRejectedValue(new Error("write"));
  await invoke("reservations/" + id, "PATCH", {});
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

it("handles missing snapshots and non-object payloads", async () => {
  db.pendingMoneyEntry.findUnique.mockResolvedValue(null);
  await invoke("pending-money/" + id + "/paid", "PATCH", null, null);
  await invoke("reservations", "POST", { advancePaidRupees: 1 }, {});
  expect(db.$executeRaw).toHaveBeenCalledTimes(2);
});

it("handles unsupported methods and incomplete activity paths", async () => {
  for (const [path, method] of [
    ["vehicles", "PATCH"],
    ["finance", "POST"],
    ["finance/transactions", "PATCH"],
    ["finance/months", "POST"],
    ["pending-money", "PATCH"],
    ["customers", "PATCH"],
    ["settings", "GET"],
    ["invoices/" + id + "/other", "POST"],
  ])
    await invoke(path!, method!);
  expect(db.$executeRaw).not.toHaveBeenCalled();
});

it("handles missing snapshots, invalid IDs, and non-displayable values", async () => {
  db.reservation.findUnique.mockResolvedValue(null);
  db.financeTransaction.findUnique.mockResolvedValue(null);
  db.pendingMoneyEntry.findUnique.mockResolvedValue(null);
  db.invoice.findUnique.mockResolvedValue(null);
  for (const path of [
    "reservations/" + id,
    "finance/transactions/" + id,
    "pending-money/" + id,
    "invoices/" + id + "/void",
  ]) {
    await invoke(
      path,
      path.includes("/void") ? "POST" : "PATCH",
      { amountRupees: NaN, amount: "x".repeat(33), type: false },
      {},
    );
  }
  await invoke("finance/months/2026-12/complete", "POST");
  expect(db.$executeRaw).toHaveBeenCalledTimes(5);
});

it("handles repeated response methods without writing twice", async () => {
  const res = {
    statusCode: 204,
    locals: { actorId: "staff" },
    json: vi.fn(),
    end: vi.fn(),
  };
  await adminActivityRecorder(
    {
      originalUrl: "/api/v1/finance/transactions/" + id,
      method: "DELETE",
      body: {},
    } as Request,
    res as unknown as Response,
    vi.fn(),
  );
  res.end();
  await vi.waitFor(() => expect(db.$executeRaw).toHaveBeenCalledOnce());
  await new Promise((resolve) => setTimeout(resolve, 0));
  res.end();
  res.json({});
  res.json({});
  expect(db.$executeRaw).toHaveBeenCalledOnce();
});
