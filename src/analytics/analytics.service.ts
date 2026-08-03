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
}
