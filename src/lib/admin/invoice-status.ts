/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { Prisma, InvoiceStatus } from "../../generated/prisma/client.js";
export function invoiceStatusWhere(
  status?: InvoiceStatus,
  now = new Date(),
): Prisma.InvoiceWhereInput {
  if (status === "OVERDUE")
    return { status: { in: ["PENDING", "OVERDUE"] }, dueAt: { lt: now } };
  if (status === "PENDING")
    return {
      status: { in: ["PENDING", "OVERDUE"] },
      OR: [{ dueAt: null }, { dueAt: { gte: now } }],
    };
  return status ? { status } : {};
}
export function withCurrentInvoiceStatus<
  T extends { status: InvoiceStatus; dueAt: Date | null },
>(invoice: T): T {
  if (invoice.status === "PAID" || invoice.status === "VOID") return invoice;
  return {
    ...invoice,
    status: invoice.dueAt && invoice.dueAt < new Date() ? "OVERDUE" : "PENDING",
  };
}
