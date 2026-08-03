import { BadRequestException, Injectable } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

function round2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function monthKey(d: Date) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function monthLabel(key: string) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async financialSummary(
    tenantId: string,
    opts: { from?: string; to?: string; branchId?: string },
  ) {
    const to = opts.to ? new Date(opts.to) : new Date();
    const from = opts.from
      ? new Date(opts.from)
      : new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 5, 1));

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('Invalid date range');
    }
    if (from > to) {
      throw new BadRequestException('"from" must be before "to"');
    }

    const branchFilter = opts.branchId ? { branchId: opts.branchId } : {};

    const [orders, expenses] = await Promise.all([
      this.prisma.order.findMany({
        where: {
          tenantId,
          status: OrderStatus.COMPLETED,
          ...branchFilter,
          OR: [
            { completedAt: { gte: from, lte: to } },
            {
              completedAt: null,
              createdAt: { gte: from, lte: to },
            },
          ],
        },
        select: {
          grandTotal: true,
          completedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.expense.findMany({
        where: {
          tenantId,
          ...branchFilter,
          date: { gte: from, lte: to },
        },
        select: { amount: true, date: true },
      }),
    ]);

    let totalIncome = 0;
    let totalExpenses = 0;
    const buckets = new Map<string, { income: number; expenses: number }>();

    const ensureBucket = (key: string) => {
      if (!buckets.has(key)) {
        buckets.set(key, { income: 0, expenses: 0 });
      }
      return buckets.get(key)!;
    };

    // Seed months in range for stable chart axes
    const cursor = new Date(
      Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1),
    );
    const endMonth = new Date(
      Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1),
    );
    while (cursor <= endMonth) {
      ensureBucket(monthKey(cursor));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }

    for (const order of orders) {
      const amount = Number(order.grandTotal);
      totalIncome += amount;
      const when = order.completedAt ?? order.createdAt;
      ensureBucket(monthKey(when)).income += amount;
    }

    for (const expense of expenses) {
      const amount = Number(expense.amount);
      totalExpenses += amount;
      ensureBucket(monthKey(expense.date)).expenses += amount;
    }

    totalIncome = round2(totalIncome);
    totalExpenses = round2(totalExpenses);
    const netProfit = round2(totalIncome - totalExpenses);

    const monthlyTrend = [...buckets.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, values]) => ({
        month: key,
        label: monthLabel(key),
        income: round2(values.income),
        expenses: round2(values.expenses),
        net: round2(values.income - values.expenses),
      }));

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      totalIncome,
      totalExpenses,
      netProfit,
      monthlyTrend,
      meta: {
        completedOrders: orders.length,
        expenseCount: expenses.length,
        currency: 'LKR',
      },
    };
  }

  /**
   * Owner-only void audit — cancelled tickets with reason + actor for fraud review.
   */
  async cancelledOrders(tenantId: string) {
    if (!tenantId) {
      throw new BadRequestException('Tenant context is required');
    }

    const orders = await this.prisma.order.findMany({
      where: {
        tenantId,
        status: OrderStatus.CANCELLED,
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        subTotal: true,
        grandTotal: true,
        cancelReason: true,
        canceledBy: true,
        createdAt: true,
        updatedAt: true,
        branch: {
          select: { id: true, name: true, code: true },
        },
        table: {
          select: { id: true, tableNumber: true },
        },
      },
    });

    let totalVoidedAmount = 0;
    for (const order of orders) {
      totalVoidedAmount += Number(order.grandTotal);
    }
    totalVoidedAmount = round2(totalVoidedAmount);

    return {
      totalVoidedAmount,
      totalVoidedTickets: orders.length,
      currency: 'LKR',
      orders: orders.map((order) => ({
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        subTotal: Number(order.subTotal),
        grandTotal: Number(order.grandTotal),
        cancelReason: order.cancelReason,
        canceledBy: order.canceledBy,
        createdAt: order.createdAt.toISOString(),
        updatedAt: order.updatedAt.toISOString(),
        branch: order.branch
          ? {
              id: order.branch.id,
              name: order.branch.name,
              code: order.branch.code,
            }
          : null,
        table: order.table
          ? {
              id: order.table.id,
              tableNumber: order.table.tableNumber,
            }
          : null,
      })),
    };
  }

  /**
   * Owner-only staff meal audit — every employee discount order with items + savings.
   */
  async staffMeals(tenantId: string) {
    if (!tenantId) {
      throw new BadRequestException('Tenant context is required');
    }

    const orders = await this.prisma.order.findMany({
      where: {
        tenantId,
        isStaffDiscount: true,
        status: { not: OrderStatus.CANCELLED },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        subTotal: true,
        grandTotal: true,
        discountAmount: true,
        createdAt: true,
        completedAt: true,
        updatedAt: true,
        staffRecipient: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            email: true,
          },
        },
        branch: {
          select: { id: true, name: true, code: true },
        },
        items: {
          select: {
            quantity: true,
            unitPrice: true,
            totalPrice: true,
            product: { select: { id: true, name: true } },
          },
        },
      },
    });

    let totalDiscountAmount = 0;
    let totalOriginalBill = 0;
    for (const order of orders) {
      const discount = Number(order.discountAmount);
      totalDiscountAmount += discount;
      totalOriginalBill += Number(order.grandTotal) + discount;
    }

    return {
      totalStaffMeals: orders.length,
      totalDiscountAmount: round2(totalDiscountAmount),
      totalOriginalBill: round2(totalOriginalBill),
      currency: 'LKR',
      orders: orders.map((order) => {
        const discount = Number(order.discountAmount);
        const paid = Number(order.grandTotal);
        return {
          id: order.id,
          orderNumber: order.orderNumber,
          status: order.status,
          dateTime: (order.completedAt ?? order.createdAt).toISOString(),
          createdAt: order.createdAt.toISOString(),
          completedAt: order.completedAt?.toISOString() ?? null,
          employee: order.staffRecipient
            ? {
                id: order.staffRecipient.id,
                name: `${order.staffRecipient.firstName} ${order.staffRecipient.lastName}`.trim(),
                role: order.staffRecipient.role,
                email: order.staffRecipient.email,
              }
            : null,
          branch: order.branch
            ? {
                id: order.branch.id,
                name: order.branch.name,
                code: order.branch.code,
              }
            : null,
          items: order.items.map((item) => ({
            productId: item.product.id,
            name: item.product.name,
            quantity: item.quantity,
            unitPrice: Number(item.unitPrice),
            totalPrice: Number(item.totalPrice),
          })),
          originalBill: round2(paid + discount),
          discountAmount: round2(discount),
          amountPaid: round2(paid),
        };
      }),
    };
  }
}
