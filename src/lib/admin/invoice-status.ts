/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import type { Prisma, InvoiceStatus } from "../../generated/prisma/client.js";
export function invoiceStatusWhere(
  status?: "PENDING" | "PAID" | "VOID",
): Prisma.InvoiceWhereInput {
  if (status === "PENDING") return { status: "PENDING" };
  return status ? { status } : {};
}
export function withCurrentInvoiceStatus<
  T extends { status: InvoiceStatus; dueAt: Date | null },
>(invoice: T): T {
  if (invoice.status === "PAID" || invoice.status === "VOID") return invoice;
  return { ...invoice, status: "PENDING" };
}
