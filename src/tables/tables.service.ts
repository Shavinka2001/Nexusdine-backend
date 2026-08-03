import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, Prisma, TableStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableStatusDto } from './dto/update-table-status.dto';

const ACTIVE_ORDER_STATUSES = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PREPARING,
  OrderStatus.READY,
  OrderStatus.SERVED,
] as const;

@Injectable()
export class TablesService {
  constructor(private readonly prisma: PrismaService) {}

  private async assertBranchInTenant(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId, isActive: true },
      select: { id: true },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found for this tenant');
    }
    return branch;
  }

  async create(tenantId: string, dto: CreateTableDto) {
    await this.assertBranchInTenant(tenantId, dto.branchId);

    const tableNumber = dto.tableNumber.trim();

    try {
      return await this.prisma.table.create({
        data: {
          branchId: dto.branchId,
          tableNumber,
          capacity: dto.capacity,
          status: TableStatus.AVAILABLE,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `Table "${tableNumber}" already exists in this branch`,
        );
      }
      throw error;
    }
  }

  async findByBranch(tenantId: string, branchId: string) {
    await this.assertBranchInTenant(tenantId, branchId);

    return this.prisma.table.findMany({
      where: { branchId },
      orderBy: { tableNumber: 'asc' },
    });
  }

  async findStatusByBranch(tenantId: string, branchId: string) {
    await this.assertBranchInTenant(tenantId, branchId);

    const tables = await this.prisma.table.findMany({
      where: { branchId },
      include: {
        orders: {
          where: {
            tenantId,
            status: { in: [...ACTIVE_ORDER_STATUSES] },
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            items: {
              include: {
                product: {
                  select: { id: true, name: true, imageUrl: true },
                },
              },
            },
            table: true,
            customer: {
              select: {
                id: true,
                name: true,
                phone: true,
                loyaltyPoints: true,
              },
            },
          },
        },
      },
      orderBy: { tableNumber: 'asc' },
    });

    return tables.map(({ orders, ...table }) => ({
      ...table,
      activeOrder: orders[0] ?? null,
    }));
  }

  async updateStatus(
    tenantId: string,
    id: string,
    dto: UpdateTableStatusDto,
  ) {
    const table = await this.prisma.table.findFirst({
      where: { id, branch: { tenantId } },
      select: { id: true, capacity: true },
    });
    if (!table) {
      throw new NotFoundException('Table not found');
    }
    if (
      dto.status === TableStatus.OCCUPIED &&
      (dto.guestCount === undefined || dto.guestCount < 1)
    ) {
      throw new BadRequestException(
        'guestCount must be at least 1 when occupying a table',
      );
    }

    const guestCount =
      dto.status === TableStatus.AVAILABLE
        ? 0
        : Math.min(dto.guestCount ?? 0, table.capacity);

    return this.prisma.table.update({
      where: { id },
      data: {
        status: dto.status,
        ...(dto.guestCount !== undefined || dto.status === TableStatus.AVAILABLE
          ? { guestCount }
          : {}),
      },
    });
  }

  async remove(tenantId: string, id: string) {
    const table = await this.prisma.table.findFirst({
      where: { id, branch: { tenantId } },
      select: { id: true },
    });
    if (!table) {
      throw new NotFoundException('Table not found');
    }

    await this.prisma.table.delete({ where: { id } });
    return { id, deleted: true };
  }
}
