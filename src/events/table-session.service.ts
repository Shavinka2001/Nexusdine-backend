import {
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { OrderStatus, TableStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  calculateOrderTotals,
  money,
  parseBranchTaxConfig,
} from '../orders/tax.util';
import type {
  SharedCartItem,
  TableDiner,
  TableSessionState,
} from './table-session.types';

const DINER_COLORS = [
  '#FF6B35',
  '#2F3E46',
  '#0D9488',
  '#7C3AED',
  '#DB2777',
  '#2563EB',
  '#CA8A04',
  '#059669',
];

@Injectable()
export class TableSessionService {
  private readonly logger = new Logger(TableSessionService.name);
  /** In-memory collaborative cart / presence per table (single-node). */
  private readonly sessions = new Map<string, TableSessionState>();
  /** socketId → tableId for disconnect cleanup */
  private readonly socketTables = new Map<string, string>();

  constructor(private readonly prisma: PrismaService) {}

  getOrCreate(
    tableId: string,
    meta?: { tenantId?: string; branchId?: string },
  ): TableSessionState {
    let session = this.sessions.get(tableId);
    if (!session) {
      session = {
        tableId,
        tenantId: meta?.tenantId ?? null,
        branchId: meta?.branchId ?? null,
        items: [],
        diners: new Map(),
        version: 0,
        updatedAt: new Date().toISOString(),
      };
      this.sessions.set(tableId, session);
    } else {
      if (meta?.tenantId) session.tenantId = meta.tenantId;
      if (meta?.branchId) session.branchId = meta.branchId;
    }
    return session;
  }

  get(tableId: string): TableSessionState | undefined {
    return this.sessions.get(tableId);
  }

  upsertDiner(
    tableId: string,
    diner: Omit<TableDiner, 'joinedAt' | 'color'> & { color?: string },
    meta?: { tenantId?: string; branchId?: string },
  ): TableSessionState {
    const session = this.getOrCreate(tableId, meta);
    const existing = session.diners.get(diner.guestId);
    const color =
      diner.color ??
      existing?.color ??
      DINER_COLORS[session.diners.size % DINER_COLORS.length];

    session.diners.set(diner.guestId, {
      guestId: diner.guestId,
      displayName: diner.displayName || existing?.displayName || 'Guest',
      color,
      socketId: diner.socketId,
      joinedAt: existing?.joinedAt ?? new Date().toISOString(),
    });
    this.socketTables.set(diner.socketId, tableId);
    return session;
  }

  removeDinerBySocket(socketId: string): {
    tableId: string;
    session: TableSessionState;
  } | null {
    const tableId = this.socketTables.get(socketId);
    if (!tableId) return null;
    this.socketTables.delete(socketId);

    const session = this.sessions.get(tableId);
    if (!session) return null;

    for (const [guestId, diner] of session.diners) {
      if (diner.socketId === socketId) {
        session.diners.delete(guestId);
        break;
      }
    }

    if (session.diners.size === 0 && session.items.length === 0) {
      this.sessions.delete(tableId);
    }

    return { tableId, session };
  }

  leaveDiner(tableId: string, guestId: string, socketId?: string) {
    const session = this.sessions.get(tableId);
    if (!session) return null;
    const diner = session.diners.get(guestId);
    if (diner) {
      session.diners.delete(guestId);
      if (socketId) this.socketTables.delete(socketId);
      else this.socketTables.delete(diner.socketId);
    }
    if (session.diners.size === 0 && session.items.length === 0) {
      this.sessions.delete(tableId);
    }
    return session;
  }

  setCart(
    tableId: string,
    items: SharedCartItem[],
    meta?: { tenantId?: string; branchId?: string },
  ): TableSessionState {
    const session = this.getOrCreate(tableId, meta);
    session.items = Array.isArray(items) ? items : [];
    session.version += 1;
    session.updatedAt = new Date().toISOString();
    return session;
  }

  clearCart(tableId: string): TableSessionState | null {
    const session = this.sessions.get(tableId);
    if (!session) return null;
    session.items = [];
    session.version += 1;
    session.updatedAt = new Date().toISOString();
    return session;
  }

  presencePayload(session: TableSessionState) {
    const diners = [...session.diners.values()].map(
      ({ guestId, displayName, color, joinedAt }) => ({
        guestId,
        displayName,
        color,
        joinedAt,
      }),
    );
    return {
      tableId: session.tableId,
      diners,
      count: diners.length,
    };
  }

  /**
   * Compile shared cart → single PENDING order, then clear the session cart.
   */
  async placeOrder(params: {
    tableId: string;
    tenantId: string;
    branchId: string;
  }) {
    const session = this.getOrCreate(params.tableId, {
      tenantId: params.tenantId,
      branchId: params.branchId,
    });

    if (session.items.length === 0) {
      throw new BadRequestException('Shared cart is empty');
    }

    const qtyByProduct = new Map<string, number>();
    for (const item of session.items) {
      qtyByProduct.set(
        item.productId,
        (qtyByProduct.get(item.productId) ?? 0) + item.quantity,
      );
    }

    const productIds = [...qtyByProduct.keys()];
    const branch = await this.prisma.branch.findFirst({
      where: {
        id: params.branchId,
        tenantId: params.tenantId,
        isActive: true,
      },
    });
    if (!branch) {
      throw new BadRequestException('Branch not found for this restaurant');
    }

    const table = await this.prisma.table.findFirst({
      where: { id: params.tableId, branchId: params.branchId },
    });
    if (!table) {
      throw new BadRequestException('Table not found on this branch');
    }

    const products = await this.prisma.product.findMany({
      where: {
        id: { in: productIds },
        tenantId: params.tenantId,
        isActive: true,
      },
    });
    if (products.length !== productIds.length) {
      throw new BadRequestException(
        'One or more products are invalid or inactive',
      );
    }

    const productMap = new Map(products.map((p) => [p.id, p]));
    const lineItems = [...qtyByProduct.entries()].map(
      ([productId, quantity]) => {
        const product = productMap.get(productId)!;
        const unitPrice = money(product.price);
        return {
          productId: product.id,
          quantity,
          unitPrice,
          totalPrice: money(unitPrice.mul(quantity)),
          taxType: product.taxType,
          taxRate: product.taxRate,
        };
      },
    );

    const subTotal = lineItems.reduce(
      (sum, line) => money(sum.add(line.totalPrice)),
      money(0),
    );
    const rates = parseBranchTaxConfig(branch.taxConfig);
    const totals = calculateOrderTotals(subTotal, rates);

    const order = await this.prisma.$transaction(async (tx) => {
      const count = await tx.order.count({
        where: { branchId: params.branchId },
      });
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
          tenantId: params.tenantId,
          branchId: params.branchId,
          tableId: params.tableId,
          createdById: null,
          orderNumber,
          status: OrderStatus.PENDING,
          subTotal: totals.subTotal,
          taxTotal: totals.taxTotal,
          serviceCharge: totals.serviceCharge,
          grandTotal: totals.grandTotal,
          notes: 'QR shared-table order',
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
        where: { id: params.tableId },
        data: { status: TableStatus.OCCUPIED },
      });

      return created;
    });

    this.clearCart(params.tableId);
    this.logger.log(
      `Shared cart placed ${order.orderNumber} for table ${params.tableId}`,
    );
    return order;
  }
}
