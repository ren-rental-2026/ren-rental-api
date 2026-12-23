/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { expect, it } from "vitest";
import request from "supertest";
import { app, db, id, key, rental } from "../../support/route-test-context.js";
import defaults from "../../../src/content/admin-content/settings-defaults.json" with { type: "json" };

const vehicle = {
  make: "Renault",
  model: "Triber",
  modelYear: 2026,
  registrationNumber: "TN01EL0007",
  seatCount: 7,
  transmission: "Manual",
  fuelType: "Petrol",
  dailyRateRupees: 2500,
};
const customer = { fullName: "O’Connor & தமிழ்", phoneNumber: "9876543210" };
const bad = "<img src=x onerror=alert(1)>";

it.each([
  bad,
  "&lt;script&gt;",
  "%3Cscript%3E",
  "%253Cscript%253E",
  "＜script＞",
  "abc\u0000def",
])("rejects unsafe customer text %s before writes", async (fullName) => {
  const response = await request(app)
    .post("/api/v1/customers")
    .send({ ...customer, fullName });
  expect(response.status).toBe(400);
  expect(db.customer.create).not.toHaveBeenCalled();
  expect(db.customer.findUnique).not.toHaveBeenCalled();
});
it("preserves Unicode, apostrophes and ordinary punctuation as data", async () => {
  db.customer.findUnique.mockResolvedValue(null);
  db.customer.create.mockResolvedValue({ id, ...customer });
  expect(
    (await request(app).post("/api/v1/customers").send(customer)).status,
  ).toBe(201);
  expect(db.customer.create).toHaveBeenCalledWith({ data: customer });
});
it.each([
  { make: bad },
  { registrationNumber: "TN01<script>" },
  { imageUrl: "javascript:alert(1)" },
  { imageUrl: "https://user:secret@example.com/car.png" },
  { modelYear: "2026" },
  { seatCount: 101 },
  { active: true },
])("rejects unsafe vehicle fields %j", async (changes) => {
  expect(
    (
      await request(app)
        .post("/api/v1/vehicles")
        .send({ ...vehicle, ...changes })
    ).status,
  ).toBe(400);
  expect(db.vehicle.create).not.toHaveBeenCalled();
});
it.each([
  [
    "reservations/quote",
    {
      ...rental,
      destination: bad,
      pickupLocation: "Salem",
      terrain: "highway",
      plannedDistanceKm: 10,
    },
  ],
  [
    "invoices/quote",
    { ...rental, customCharges: [{ description: bad, amountRupees: 10 }] },
  ],
  ["invoices/" + id + "/void", { reason: bad }],
  [
    "invoices/" + id + "/payments",
    { method: "UPI", amountRupees: 10, externalReference: bad },
  ],
  [
    "finance/transactions",
    {
      requestId: key,
      month: "2026-12",
      date: "2026-12-01",
      type: "Credit",
      category: "Rent",
      description: bad,
      amountRupees: 10,
    },
  ],
  [
    "pending-money",
    {
      name: "Test",
      partyType: "CUSTOMER",
      pendingSince: "2026-12-01",
      details: bad,
      amountRupees: 1,
    },
  ],
  ["drafts", { kind: "reservation", form: { customerName: bad } }],
])(
  "rejects malformed or unsafe POST %s before database work",
  async (path, body) => {
    const response = await request(app)
      .post("/api/v1/" + path)
      .set("Idempotency-Key", key)
      .send(body);
    expect(response.status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.intakeDraft.create).not.toHaveBeenCalled();
    expect(db.pendingMoneyEntry.create).not.toHaveBeenCalled();
  },
);
it.each([
  "customers?page=0x1",
  "vehicles?page[]=1",
  "reservations?search=%3Cscript%3E",
  "invoices?unknown=1",
  "finance?__proto__=x",
  "pending-money?status=PAID&status=PENDING",
  "drafts?pageSize=101",
])("rejects invalid query %s", async (path) => {
  expect((await request(app).get("/api/v1/" + path)).status).toBe(400);
  expect(db.$transaction).not.toHaveBeenCalled();
});
it.each(["phone", "email", "gstin"])("validates business %s", async (field) => {
  const settings = structuredClone(defaults);
  settings.business[field as "phone" | "email" | "gstin"] = "invalid";
  expect(
    (await request(app).patch("/api/v1/settings").send({ settings })).status,
  ).toBe(400);
  expect(db.adminThemePreference.upsert).not.toHaveBeenCalled();
});
it("rejects invalid deposits and ignored action properties", async () => {
  const settings = structuredClone(defaults);
  settings.reservations.deposit = "-1";
  expect(
    (await request(app).patch("/api/v1/settings").send({ settings })).status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .patch("/api/v1/pending-money/" + id + "/paid")
        .send({ amountRupees: 1 })
    ).status,
  ).toBe(400);
  expect(
    (
      await request(app)
        .post("/api/v1/finance/months/2026-12/complete")
        .send({ isClosed: false })
    ).status,
  ).toBe(400);
  expect(db.$transaction).not.toHaveBeenCalled();
});
it("rejects prototype property names and malformed encoded paths", async () => {
  const response = await request(app)
    .post("/api/v1/customers")
    .set("Content-Type", "application/json")
    .send(
      '{"fullName":"Test","phoneNumber":"9876543210","__proto__":{"admin":true}}',
    );
  expect(response.status).toBe(400);
  expect(db.customer.create).not.toHaveBeenCalled();
  for (const key of ["constructor", "toString", "__proto__"])
    expect((await request(app).get("/api/v1/content/" + key)).status).toBe(404);
  expect((await request(app).get("/api/v1/vehicles/%E0%A4%A")).status).toBe(
    400,
  );
});
it("rejects unsafe public callback data without storing it", async () => {
  expect(
    (
      await request(app)
        .post("/api/v1/inquiries/callback")
        .send({ name: bad, mobile: "9876543210", travelDate: "2099-01-01" })
    ).status,
  ).toBe(400);
  expect(db.customerInquiry.create).not.toHaveBeenCalled();
});
