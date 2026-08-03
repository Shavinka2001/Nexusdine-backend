import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, TableStatus } from '@prisma/client';
import { EventsGateway } from '../events/events.gateway';
import { PrismaService } from '../prisma/prisma.service';
import {
  calculateOrderTotals,
  money,
  parseBranchTaxConfig,
} from '../orders/tax.util';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';

const STATUS_MESSAGES: Record<string, string> = {
  PENDING: 'Your order has been received by the kitchen.',
  CONFIRMED: 'Your order has been confirmed.',
  PREPARING: 'Chef has started cooking your food!',
  READY: 'Your food is ready and on its way!',
  SERVED: 'Your food has been served. Enjoy!',
  COMPLETED: 'Order completed. Thank you!',
  CANCELLED: 'This order was cancelled.',
};

@Injectable()
export class PublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsGateway,
  ) {}

  async getMenu(tenantId: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { id: true, name: true, slug: true },
    });
    if (!tenant) {
      throw new NotFoundException('Restaurant not found');
    }

    const [categories, products] = await Promise.all([
      this.prisma.category.findMany({
        where: { tenantId, isActive: true },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          description: true,
          _count: { select: { products: true } },
        },
      }),
      this.prisma.product.findMany({
        where: { tenantId, isActive: true },
        orderBy: { name: 'asc' },
        include: {
          category: { select: { id: true, name: true } },
          variants: {
            where: { isActive: true },
            orderBy: { sortOrder: 'asc' },
          },
          addOns: {
            where: { isActive: true },
            orderBy: { name: 'asc' },
          },
        },
      }),
    ]);

    return { tenant, categories, products };
  }

  async lookupTable(tenantId: string, branchId: string, tableNumber: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId, isActive: true },
      select: { id: true, name: true, tenantId: true },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found for this restaurant');
    }

    const normalized = tableNumber.trim();
    const table = await this.prisma.table.findFirst({
      where: {
        branchId,
        tableNumber: { equals: normalized, mode: 'insensitive' },
      },
    });

    if (!table) {
      throw new NotFoundException(
        `Table "${normalized}" was not found at this branch`,
      );
    }

    return { ...table, branch };
  }

  async getTableById(tenantId: string, tableId: string, branchId?: string) {
    const table = await this.prisma.table.findFirst({
      where: {
        id: tableId,
        ...(branchId ? { branchId } : {}),
        branch: { tenantId, isActive: true },
      },
      include: {
        branch: { select: { id: true, name: true, tenantId: true } },
      },
    });
    if (!table) {
      throw new NotFoundException('Table not found for this restaurant');
    }
    return table;
  }

  async listTables(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId, isActive: true },
      select: { id: true },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found for this restaurant');
    }

    return this.prisma.table.findMany({
      where: { branchId },
      orderBy: { tableNumber: 'asc' },
      select: {
        id: true,
        tableNumber: true,
        capacity: true,
        status: true,
        branchId: true,
      },
    });
  }

  async createOrder(dto: CreatePublicOrderDto) {
    const branch = await this.prisma.branch.findFirst({
      where: {
        id: dto.branchId,
        tenantId: dto.tenantId,
        isActive: true,
      },
    });
    if (!branch) {
      throw new BadRequestException('Branch not found for this restaurant');
    }

    const table = await this.prisma.table.findFirst({
      where: { id: dto.tableId, branchId: dto.branchId },
    });
    if (!table) {
      throw new BadRequestException('Table not found on this branch');
    }

    const productIds = [...new Set(dto.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: productIds },
        tenantId: dto.tenantId,
        isActive: true,
      },
    });
    if (products.length !== productIds.length) {
      throw new BadRequestException(
        'One or more products are invalid or inactive',
      );
    }

    const productMap = new Map(products.map((p) => [p.id, p]));
    const lineItems = dto.items.map((item) => {
      const product = productMap.get(item.productId)!;
      const unitPrice = money(product.price);
      return {
        productId: product.id,
        quantity: item.quantity,
        unitPrice,
        totalPrice: money(unitPrice.mul(item.quantity)),
        taxType: product.taxType,
        taxRate: product.taxRate,
      };
    });

    const subTotal = lineItems.reduce(
      (sum, line) => money(sum.add(line.totalPrice)),
      money(0),
    );
    const rates = parseBranchTaxConfig(branch.taxConfig);
    const totals = calculateOrderTotals(subTotal, rates);

    const order = await this.prisma.$transaction(async (tx) => {
      const count = await tx.order.count({ where: { branchId: dto.branchId } });
      const seq = String(count + 1).padStart(4, '0');
      const date = new Date();
      const ymd = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
      ].join('');
      const orderNumber = `ORD-${ymd}-${seq}`;

      const created = await tx.order.create({
        data: {
          tenantId: dto.tenantId,
          branchId: dto.branchId,
          tableId: dto.tableId,
          createdById: null,
          orderNumber,
          status: OrderStatus.PENDING,
          subTotal: totals.subTotal,
          taxTotal: totals.taxTotal,
          serviceCharge: totals.serviceCharge,
          grandTotal: totals.grandTotal,
          notes: dto.notes?.trim() || 'QR self-order',
          items: {
            create: lineItems.map((line) => ({
              productId: line.productId,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              totalPrice: line.totalPrice,
              taxType: line.taxType,
              taxRate: line.taxRate,
              taxAmount: money(0),
            })),
          },
        },
        include: {
          items: {
            include: {
              product: { select: { id: true, name: true, imageUrl: true } },
            },
          },
          table: true,
        },
      });

      await tx.table.update({
        where: { id: dto.tableId },
        data: { status: TableStatus.OCCUPIED },
      });

      return created;
    });

    this.events.emitOrderCreated({
      orderId: order.id,
      tableId: order.tableId,
      branchId: order.branchId,
      status: order.status,
      orderNumber: order.orderNumber,
      message: STATUS_MESSAGES.PENDING,
    });

    this.events.emitOrderStatusUpdated({
      orderId: order.id,
      tableId: order.tableId,
      branchId: order.branchId,
      status: order.status,
      orderNumber: order.orderNumber,
      message: STATUS_MESSAGES.PENDING,
    });

    return order;
  }

  async getOrderStatus(orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        tableId: true,
        branchId: true,
        tenantId: true,
        grandTotal: true,
        subTotal: true,
        createdAt: true,
        updatedAt: true,
        table: { select: { id: true, tableNumber: true } },
        items: {
          select: {
            id: true,
            quantity: true,
            unitPrice: true,
            totalPrice: true,
            product: { select: { id: true, name: true, imageUrl: true } },
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Order not found');
    }

    return {
      ...order,
      message: STATUS_MESSAGES[order.status] ?? 'Order update',
    };
  }
}
