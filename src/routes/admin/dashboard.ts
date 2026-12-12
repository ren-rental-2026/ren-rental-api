/*
 * @author Sathis Kumar Chandran <sathiskumarc0304@gmail.com>
 * GitHub: sathiskumar-c
 */
import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { invoiceStatusWhere } from "../../lib/admin/invoice-status.js";
export const dashboardRouter = Router();
dashboardRouter.get("/summary", async (_req, res) => {
  const now = new Date();
  const [
    total,
    confirmed,
    completed,
    cancelled,
    deposits,
    vehicles,
    invoiced,
    paid,
    pending,
    overdue,
    customers,
    collected,
    pendingPayments,
    overduePayments,
  ] = await prisma.$transaction(
    [
      prisma.reservation.count(),
      prisma.reservation.count({ where: { status: "CONFIRMED" } }),
      prisma.reservation.count({ where: { status: "COMPLETED" } }),
      prisma.reservation.count({ where: { status: "CANCELLED" } }),
      prisma.reservation.aggregate({
        where: { status: "CONFIRMED" },
        _sum: { securityDepositRupees: true },
      }),
      prisma.reservation.findMany({
        where: {
          status: "CONFIRMED",
          pickupAt: { lte: now },
          returnAt: { gt: now },
        },
        select: { vehicleId: true },
        distinct: ["vehicleId"],
      }),
      prisma.invoice.aggregate({
        where: { status: { not: "VOID" } },
        _sum: { totalRupees: true },
        _count: true,
      }),
      prisma.invoice.aggregate({
        where: { status: "PAID" },
        _sum: { totalRupees: true },
        _count: true,
      }),
      prisma.invoice.aggregate({
        where: invoiceStatusWhere("PENDING"),
        _sum: { totalRupees: true },
        _count: true,
      }),
      prisma.invoice.aggregate({
        where: invoiceStatusWhere("OVERDUE"),
        _sum: { totalRupees: true },
        _count: true,
      }),
      prisma.customer.count(),
      prisma.invoicePayment.aggregate({ _sum: { amountRupees: true } }),
      prisma.invoicePayment.aggregate({
        where: { invoice: invoiceStatusWhere("PENDING") },
        _sum: { amountRupees: true },
      }),
      prisma.invoicePayment.aggregate({
        where: { invoice: invoiceStatusWhere("OVERDUE") },
        _sum: { amountRupees: true },
      }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  res.json({
    data: {
      reservations: { total, confirmed, completed, cancelled },
      vehiclesOnRent: vehicles.length,
      depositsHeldRupees: deposits._sum.securityDepositRupees ?? 0,
      customers,
      invoices: {
        total: invoiced._count,
        totalAmountRupees: invoiced._sum.totalRupees ?? 0,
        paid: paid._count,
        paidAmountRupees: collected._sum.amountRupees ?? 0,
        pending: pending._count,
        pendingAmountRupees:
          (pending._sum.totalRupees ?? 0) -
          (pendingPayments._sum.amountRupees ?? 0),
        overdue: overdue._count,
        overdueAmountRupees:
          (overdue._sum.totalRupees ?? 0) -
          (overduePayments._sum.amountRupees ?? 0),
      },
    },
  });
});
