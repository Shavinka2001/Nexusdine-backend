import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateExpenseDto } from './dto/create-expense.dto';

const DEFAULT_CATEGORIES = [
  'Salaries',
  'Ingredients',
  'Rent',
  'Utilities',
  'Marketing',
] as const;

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureDefaultCategories(tenantId: string) {
    const count = await this.prisma.expenseCategory.count({
      where: { tenantId },
    });
    if (count > 0) return;

    await this.prisma.expenseCategory.createMany({
      data: DEFAULT_CATEGORIES.map((name) => ({ tenantId, name })),
      skipDuplicates: true,
    });
  }

  async listCategories(tenantId: string) {
    await this.ensureDefaultCategories(tenantId);
    return this.prisma.expenseCategory.findMany({
      where: { tenantId, isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        isActive: true,
        createdAt: true,
      },
    });
  }

  async create(tenantId: string, dto: CreateExpenseDto) {
    const category = await this.prisma.expenseCategory.findFirst({
      where: { id: dto.categoryId, tenantId, isActive: true },
      select: { id: true },
    });
    if (!category) {
      throw new NotFoundException('Expense category not found');
    }

    if (dto.branchId) {
      const branch = await this.prisma.branch.findFirst({
        where: { id: dto.branchId, tenantId, isActive: true },
        select: { id: true },
      });
      if (!branch) {
        throw new NotFoundException('Branch not found for this tenant');
      }
    }

    return this.prisma.expense.create({
      data: {
        tenantId,
        branchId: dto.branchId || null,
        categoryId: dto.categoryId,
        amount: new Prisma.Decimal(dto.amount),
        description: dto.description?.trim() || null,
        date: new Date(dto.date),
        paymentMethod: dto.paymentMethod,
      },
      include: {
        category: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async findAll(
    tenantId: string,
    filters: { branchId?: string; from?: string; to?: string },
  ) {
    const from = filters.from ? new Date(filters.from) : undefined;
    const to = filters.to ? new Date(filters.to) : undefined;

    if (from && Number.isNaN(from.getTime())) {
      throw new BadRequestException('Invalid from date');
    }
    if (to && Number.isNaN(to.getTime())) {
      throw new BadRequestException('Invalid to date');
    }

    return this.prisma.expense.findMany({
      where: {
        tenantId,
        ...(filters.branchId ? { branchId: filters.branchId } : {}),
        ...(from || to
          ? {
              date: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      include: {
        category: { select: { id: true, name: true } },
        branch: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
  }
}
