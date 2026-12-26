<!--
@author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
GitHub: sathiskumar-c
-->

# UI-to-API field map

Source reviewed: the current frontend reservation intake, billing intake, record lists/previews, admin navigation and callback widget. Use the same records returned by the API for previews; never fill actual values from UI label JSON.

## Reservation intake

| UI input                                           | API field / source                                                                                                                                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| customerName, customerPhone, customerEmail         | POST/PATCH customer: fullName, phoneNumber, email; reservation stores customerId                                                                                                       |
| governmentId, emergencyContact                     | Customer governmentId, emergencyPhone (free-text contact, including relationship)                                                                                                      |
| vehicleName, vehicleRegistration                   | GET /vehicles returns make/model/variant/registrationNumber; choose vehicleId. Fleet configuration is authoritative; the UI vehicle override must not silently alter the fleet record. |
| reservationId                                      | API-generated `RES-...` reference is for display/search; UUID `id` is used when linking billing and when editing                                                                       |
| pickupDate/time, returnDate/time                   | pickupAt, returnAt ISO timestamps, using +05:30 for India input                                                                                                                        |
| pickupLocation, destination, terrain               | Same named fields; terrain highway/hills/rural/urban                                                                                                                                   |
| plannedDistance                                    | plannedDistanceKm                                                                                                                                                                      |
| billingScheme                                      | day → DAY; km → KILOMETRE; package → PACKAGE                                                                                                                                           |
| dailyRate, extraHourRate, perKmRate, packageAmount | dailyRateRupees, extraHourRateRupees, perKmRateRupees, packageAmountRupees                                                                                                             |
| advancePaid, securityDeposit                       | advancePaidRupees, securityDepositRupees                                                                                                                                               |
| paymentMode                                        | cash → CASH; upi → UPI                                                                                                                                                                 |
| dispatchChecks                                     | Array of supported checklist IDs                                                                                                                                                       |
| calculated total                                   | totalAmountRupees is calculated by API; optional supplied value must match                                                                                                             |

Create or select the customer first, then POST /reservations with customerId/vehicleId. In the current edit flow, GET /reservations/:id supplies the full preview/edit record and PATCH /reservations/:id saves reservation and customer snapshot changes in one database transaction. The API validates the merged record, recalculates the total, checks vehicle availability and rejects edits to completed/cancelled reservations. Eye remains read-only; pencil opens the intake editor; cancellation is a status operation, not deletion.

## Billing intake

POST /invoices/intake accepts { requestId, reservationId, dueAt?, intake }. Resolve the displayed reservation reference through reservation search, then send the existing reservation UUID. The API generates a stable invoice reference and uses requestId for safe retries.

| UI input                                                                                   | intake / source                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| customerName/phone/email, vehicle/variant                                                  | Linked reservation customer and vehicle; immutable invoice snapshots are created when saving. If correcting customer details, PATCH customer first. Arbitrary invoice-only identity/vehicle overrides are not accepted. |
| pickup/return dates and times                                                              | pickupAt, returnAt timestamps                                                                                                                                                                                           |
| billingScheme and rates                                                                    | Same enum/rate mapping as reservation                                                                                                                                                                                   |
| odometerStart, odometerReturn, includedDistance                                            | odometerStartKm, odometerReturnKm, includedDistanceKm                                                                                                                                                                   |
| tollCharges, fuelCharges, driverCharges, cleaningCharges, lateReturnCharges, damageCharges | Same names with Rupees suffix                                                                                                                                                                                           |
| customCharges label/amount                                                                 | customCharges [{ description, amountRupees }]                                                                                                                                                                           |
| discount, gstRate                                                                          | discountRupees, gstRate                                                                                                                                                                                                 |
| advancePaid, returnPaid, securityDeposit                                                   | Same names with Rupees suffix                                                                                                                                                                                           |
| payment method                                                                             | paymentMethod CASH/UPI: source from the linked reservation in the current UI, or add explicit selection when integrating if the return payment differs                                                                  |
| dispatchChecks                                                                             | Supported billing checklist IDs                                                                                                                                                                                         |
| invoice totals                                                                             | Calculated and returned by the API, never trusted from browser calculations                                                                                                                                             |

A single paymentMethod applies to the initial payments in /invoices/intake. A Pending invoice can be marked Paid in full from its preview; the UI payment modal collects method, collection point and optional external reference, then posts the remaining balance to /invoices/:id/payments with an Idempotency-Key. For different advance/return methods, create the invoice with zero initial payments then append each actual payment with its method through /invoices/:id/payments. Do not record the same advance twice. Payment status is Paid or Pending; VOID is a separate invoice state and OVERDUE is not used.

The generic POST /invoices endpoint remains available for itemized staff invoices and validates line arithmetic; the API generates its invoice reference too. New references use `BILL-DDMMYYYY-DDMMYYYY-NN`. The intake endpoint is preferred for the current billing screen because it preserves the odometers, rates, charge breakdown and verification checks. GET /invoices/:id returns intakeSnapshot, customerSnapshot, vehicleSnapshot, lineItems and payments; the preview must prefer issued snapshots to mutable related records.

Reservation intake generates `RES-DDMMYYYY-DDMMYYYY-NN`; the first date is the API booking date and the second is pickup date. The UI sends no reservation reference when creating a reservation. Payments receive `PAY-DDMMYYYY-DDMMYYYY-NN`; for invoice payments, the second date is the linked trip's pickup date. For Finance ledger entries, which have no linked reservation, both dates use the ledger transaction date. An optional `externalReference` is a separate bank/UPI reference supplied by staff.

## Drafts, list filters and public content

The API draft endpoints preserve incomplete UI input as { kind: reservation|billing, form, dispatchChecks, customCharges? }; billing custom charges here retain UI { id, label, amount }. Draft schemas are bounded and reject unknown fields; final submission has stricter required-field rules. Drafts belong to the verified staff subject. The current UI intake forms still save drafts in browser localStorage and do not call these API endpoints.

Reservation sort maps recent → createdAt/desc, departure → pickupAt/asc, amount → totalAmountRupees/desc. The UI invoice history filters by createdAt and provides All, Paid, Pending and Voided views; Voided records are excluded from All and financial summaries. Search includes reference, customer name and phone. Month filtering uses year and month together. Pagination is client-side over the current collection response; the UI currently requests the full matching reservation/invoice collection without pagination parameters.

Pending Queue also requests the full collection matching its selected month, party type, status, and search filters; the table applies pagination locally, consistent with Reservations and Billing.

Homepage/founders/locations use public content GET routes. Form options, admin labels and preview labels use protected content routes. Static company details come from configuration; customer, booking and financial values come from the selected saved record. Public callback POST accepts optional name/email, mobile and travelDate. It captures the enquiry, attempts server-side EmailJS delivery, and returns `emailSent`. The browser continues to open WhatsApp separately.

## Admin static content

The protected GET /api/v1/content/admin response is the source for the admin shell and screen copy. Its screens map includes reservation intake, billing intake, reservation history, billing history, vehicles and Finance. Finance UI labels, descriptions and payment category choices come from src/content/admin-content/finance-ui.json. The admin content also supplies Finance navigation, breadcrumbs, and Dashboard/Settings page header copy.

Static JSON is for versioned presentation content and controlled form options. Finance transactions, account balances and month-close state are protected ledger data, not static content; do not copy the UI finance-data mock ledger into this bundle.

## Finance ledger

Finance ledger data is protected staff data, separate from the static admin content bundle. All money values are stored as integer paisa; request/response DTOs expose rupees.

- `GET /api/v1/finance?month=YYYY-MM` returns account details, the selected month, available historical months, open/closed state, live current and available balances, month totals, closing balance, and transactions. Omitting `month` selects the active open month.
- `POST /api/v1/finance/transactions` accepts `{ requestId, month, date, type, category, description, amountRupees }`. `requestId` is a stable UUID for safe retries, and the date must belong to the active open month. The API returns a UUID `id` and a generated `PAY-...` reference; the UI displays the reference and refreshes the ledger from the API after a successful save.
- `PATCH /api/v1/finance/transactions/:id` accepts one or more editable transaction fields. Closed-month transactions cannot be changed.
- `POST /api/v1/finance/months/:month/complete` atomically stores the closing balance and creates the next month with that balance as its opening balance. It is allowed only for the active open month.
- Clients may review any provisioned month up to the active month. Future months are not created or readable until the active month is completed. Closed months remain immutable, while account current/available balance cards continue to reflect the latest active ledger balance.
- The API returns `FINANCE_NOT_INITIALIZED` until the Finance migration is applied and the primary account/month records are provisioned. The migration is source-only until explicitly applied to a database.

## Integration status

The UI is wired to protected admin endpoints for reservation list/detail/edit/status/cancellation, invoice list/intake/payment/void, fleet reads, Finance ledger loading/writes, and the standalone Pending Queue. Pending Queue records use their own API/database model and do not link to reservations, invoices, or Finance ledger transactions. Reservation and invoice drafts remain browser-local; the API draft endpoints are not integrated in these forms. Vehicle writes, dashboard summary UI and Settings workflows are not implemented in the current UI. Field names above distinguish normalized customer/vehicle records from editable rental fields. Cloudflare account configuration, applying the Finance and Pending Queue migrations, provisioning initial ledger data, and live PostgreSQL validation remain deployment tasks.
