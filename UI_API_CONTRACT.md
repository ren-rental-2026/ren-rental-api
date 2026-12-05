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
| reservationId                                      | reference; retain the same reference when retrying; API UUID id is used for edits                                                                                                      |
| pickupDate/time, returnDate/time                   | pickupAt, returnAt ISO timestamps, using +05:30 for India input                                                                                                                        |
| pickupLocation, destination, terrain               | Same named fields; terrain highway/hills/rural/urban                                                                                                                                   |
| plannedDistance                                    | plannedDistanceKm                                                                                                                                                                      |
| billingScheme                                      | day → DAY; km → KILOMETRE; package → PACKAGE                                                                                                                                           |
| dailyRate, extraHourRate, perKmRate, packageAmount | dailyRateRupees, extraHourRateRupees, perKmRateRupees, packageAmountRupees                                                                                                             |
| advancePaid, securityDeposit                       | advancePaidRupees, securityDepositRupees                                                                                                                                               |
| paymentMode                                        | cash → CASH; upi → UPI                                                                                                                                                                 |
| dispatchChecks                                     | Array of supported checklist IDs                                                                                                                                                       |
| calculated total                                   | totalAmountRupees is calculated by API; optional supplied value must match                                                                                                             |

Create or select the customer first, then POST /reservations with customerId/vehicleId. For editing, update customer fields via PATCH /customers/:id and reservation fields via PATCH /reservations/:id. These are separate requests, not an atomic combined edit; the frontend must report/save their outcomes accurately. GET /reservations/:id supplies the preview and edit prefill. Eye remains read-only; pencil uses the intake page; cancellation is a status operation, not deletion.

## Billing intake

POST /invoices/intake accepts { reference, reservationId, dueAt?, intake }. Resolve the UI bookingId through reservation search and use its UUID. The invoice reference is distinct from the booking reference.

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

A single paymentMethod applies to the initial payments in /invoices/intake. For different advance/return methods, create the invoice with zero initial payments then append each actual payment with its method through /invoices/:id/payments. Do not record the same advance twice.

The generic POST /invoices endpoint remains available for itemized staff invoices and validates line arithmetic. The intake endpoint is preferred for the current billing screen because it preserves the odometers, rates, charge breakdown and verification checks. GET /invoices/:id returns intakeSnapshot, customerSnapshot, vehicleSnapshot, lineItems and payments; the preview must prefer issued snapshots to mutable related records.

## Drafts, list filters and public content

Draft payloads preserve incomplete UI input as { kind: reservation|billing, form, dispatchChecks, customCharges? }; billing custom charges here retain UI { id, label, amount }. Draft schemas are bounded and reject unknown fields; final submission has stricter required-field rules. Drafts belong to the verified staff subject.

Reservation sort maps recent → createdAt/desc, departure → pickupAt/asc, amount → totalAmountRupees/desc. Invoice history supports createdAt or issuedAt. Search includes reference, customer name and phone. Month filtering uses year and month together. Pagination is optional client state; API query parameters do not require changing the browser URL.

Homepage/founders/locations use public content GET routes. Form options, admin labels and preview labels use protected content routes. Static company details come from configuration; customer, booking and financial values come from the selected saved record. Public callback POST accepts optional name/email, mobile and travelDate. It captures the enquiry; the existing browser EmailJS/WhatsApp behavior is not automatically replaced or duplicated.

## Integration status

Backend contracts exist; the frontend still uses mock/localStorage flows. The UI must be wired to these routes in a dedicated integration change. Field names above intentionally distinguish normalized customer/vehicle records from editable rental fields. No claim is made that mock screens now persist to the API. Cloudflare account configuration and live PostgreSQL validation remain deployment tasks.
