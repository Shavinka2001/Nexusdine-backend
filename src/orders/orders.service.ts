import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  LoyaltyTxnType,
  OrderStatus,
  Prisma,
  TableStatus,
} from '@prisma/client';
import { WhatsAppService } from '../common/whatsapp.service';
import { EventsGateway } from '../events/events.gateway';
import { PrismaService } from '../prisma/prisma.service';
import { StockService } from '../recipes/stock.service';
import { CompleteOrderDto } from './dto/complete-order.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { UpdateOrderItemsDto } from './dto/update-order-items.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import {
  calculateOrderTotals,
  money,
  parseBranchTaxConfig,
} from './tax.util';
import {
  StaffDiscountService,
  type StaffDiscountResolution,
} from './staff-discount.service';

const OPEN_ORDER_STATUSES: OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
  OrderStatus.PREPARING,
  OrderStatus.READY,
  OrderStatus.SERVED,
];

const STATUS_MESSAGES: Partial<Record<OrderStatus, string>> = {
  PENDING: 'Your order has been received by the kitchen.',
  CONFIRMED: 'Your order has been confirmed.',
  PREPARING: 'Chef has started cooking your food!',
  READY: 'Your food is ready and on its way!',
  SERVED: 'Your food has been served. Enjoy!',
  COMPLETED: 'Order completed. Thank you!',
  CANCELLED: 'This order was cancelled.',
};

const ALLOWED_TRANSITIONS: Partial<Record<OrderStatus, OrderStatus[]>> = {
  PENDING: [OrderStatus.CONFIRMED, OrderStatus.PREPARING, OrderStatus.CANCELLED],
  CONFIRMED: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  PREPARING: [OrderStatus.READY, OrderStatus.CANCELLED],
  READY: [OrderStatus.SERVED, OrderStatus.COMPLETED],
  SERVED: [OrderStatus.COMPLETED],
};

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
    private readonly events: EventsGateway,
    private readonly whatsapp: WhatsAppService,
    private readonly staffDiscount: StaffDiscountService,
  ) {}

  async create(tenantId: string, userId: string | null, dto: CreateOrderDto) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: dto.branchId, tenantId, isActive: true },
    });
    if (!branch) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Branch not found for this restaurant',
      });
    }

    if (dto.tableId) {
      const table = await this.prisma.table.findFirst({
        where: { id: dto.tableId, branchId: dto.branchId },
      });
      if (!table) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Table not found on this branch',
        });
      }
    }

    const productIds = [...new Set(dto.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: productIds },
        tenantId,
        isActive: true,
      },
    });

    if (products.length !== productIds.length) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'One or more products are invalid or inactive',
      });
    }

    const productMap = new Map(products.map((p) => [p.id, p]));
    const lineItems = dto.items.map((item) => {
      const product = productMap.get(item.productId)!;
      const unitPrice = money(product.price);
      const totalPrice = money(unitPrice.mul(item.quantity));
      return {
        productId: product.id,
        quantity: item.quantity,
        unitPrice,
        totalPrice,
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

    // Resolve customer + loyalty redemption before opening the transaction
    let customer: { id: string; loyaltyPoints: number } | null = null;
    if (dto.customerId) {
      customer = await this.prisma.customer.findFirst({
        where: { id: dto.customerId, tenantId },
        select: { id: true, loyaltyPoints: true },
      });
      if (!customer) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Customer not found for this restaurant',
        });
      }
    }

    const pointsToRedeem = dto.loyaltyPointsRedeemed ?? 0;
    let loyaltyDiscount = money(0);
    const loyaltyConfig = await this.prisma.loyaltyConfig.findUnique({
      where: { tenantId },
    });

    // Staff meal discount — validated server-side (never trust client amounts)
    let staffDiscount: StaffDiscountResolution | null = null;
    const wantsStaffDiscount =
      dto.isStaffDiscount === true || Boolean(dto.staffRecipientId);
    if (wantsStaffDiscount) {
      if (!dto.staffRecipientId?.trim()) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'staffRecipientId is required when applying a staff discount',
        });
      }
      staffDiscount = await this.staffDiscount.resolveStaffDiscount(
        tenantId,
        dto.staffRecipientId.trim(),
        totals.grandTotal,
      );
    }

    const afterStaff = staffDiscount
      ? money(totals.grandTotal.sub(staffDiscount.discountAmount))
      : totals.grandTotal;

    if (pointsToRedeem > 0) {
      if (!customer) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'A customer is required to redeem loyalty points',
        });
      }
      if (!loyaltyConfig?.isActive) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Loyalty program is not active',
        });
      }
      if (pointsToRedeem > customer.loyaltyPoints) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Customer does not have enough loyalty points',
        });
      }

      loyaltyDiscount = money(
        new Prisma.Decimal(pointsToRedeem).mul(loyaltyConfig.valuePerPoint),
      );
      if (loyaltyDiscount.greaterThan(afterStaff)) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Loyalty discount cannot exceed the order total',
        });
      }
    }

    const grandTotal = money(afterStaff.sub(loyaltyDiscount));

    // Points earned on the amount actually paid
    const pointsEarned =
      customer && loyaltyConfig?.isActive
        ? Math.floor(Number(grandTotal.mul(loyaltyConfig.pointsPerLkr)))
        : 0;

    return this.prisma.$transaction(async (tx) => {
      const orderNumber = await this.nextOrderNumber(tx, dto.branchId);

      const order = await tx.order.create({
        data: {
          tenantId,
          branchId: dto.branchId,
          tableId: dto.tableId,
          customerId: customer?.id,
          createdById: userId,
          orderNumber,
          status: OrderStatus.PENDING,
          paymentMethod: dto.paymentMethod,
          subTotal: totals.subTotal,
          taxTotal: totals.taxTotal,
          serviceCharge: totals.serviceCharge,
          grandTotal,
          discountAmount: staffDiscount?.discountAmount ?? money(0),
          isStaffDiscount: Boolean(staffDiscount),
          staffRecipientId: staffDiscount?.recipientId,
          notes: dto.notes?.trim(),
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
          items: { include: { product: true } },
          table: true,
          branch: { select: { id: true, name: true, taxConfig: true } },
          customer: {
            select: { id: true, name: true, phone: true, loyaltyPoints: true },
          },
          staffRecipient: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              role: true,
            },
          },
        },
      });

      if (dto.tableId) {
        await tx.table.update({
          where: { id: dto.tableId },
          data: { status: TableStatus.OCCUPIED },
        });
      }

      if (customer && (pointsToRedeem > 0 || pointsEarned > 0)) {
        if (pointsToRedeem > 0) {
          await tx.loyaltyTransaction.create({
            data: {
              customerId: customer.id,
              orderId: order.id,
              points: pointsToRedeem,
              type: LoyaltyTxnType.REDEEMED,
              note: `Redeemed on order ${orderNumber}`,
            },
          });
        }
        if (pointsEarned > 0) {
          await tx.loyaltyTransaction.create({
            data: {
              customerId: customer.id,
              orderId: order.id,
              points: pointsEarned,
              type: LoyaltyTxnType.EARNED,
              note: `Earned on order ${orderNumber}`,
            },
          });
        }
        await tx.customer.update({
          where: { id: customer.id },
          data: {
            loyaltyPoints: {
              increment: pointsEarned - pointsToRedeem,
            },
          },
        });
      }

      return {
        ...order,
        loyaltyDiscount,
        loyaltyPointsRedeemed: pointsToRedeem,
        loyaltyPointsEarned: pointsEarned,
        taxBreakdown: totals.breakdown,
      };
    }).then((result) => {
      this.emitStatus(result);
      return result;
    });
  }

  async findAll(
    tenantId: string,
    branchId: string,
    status?: OrderStatus,
  ) {
    if (!branchId?.trim()) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'branchId query parameter is required',
      });
    }

    await this.ensureBranch(tenantId, branchId);

    return this.prisma.order.findMany({
      where: {
        tenantId,
        branchId,
        ...(status ? { status } : {}),
      },
      include: {
        items: {
          include: {
            product: { select: { id: true, name: true, imageUrl: true } },
          },
        },
        table: true,
        customer: {
          select: { id: true, name: true, phone: true, loyaltyPoints: true },
        },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, role: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findActiveByTable(tenantId: string, tableId: string) {
    const table = await this.prisma.table.findFirst({
      where: { id: tableId, branch: { tenantId } },
      select: { id: true },
    });
    if (!table) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Table not found',
      });
    }

    const order = await this.prisma.order.findFirst({
      where: {
        tenantId,
        tableId,
        status: { in: OPEN_ORDER_STATUSES },
      },
      include: {
        items: {
          include: {
            product: { select: { id: true, name: true, imageUrl: true } },
          },
        },
        table: true,
        customer: {
          select: { id: true, name: true, phone: true, loyaltyPoints: true },
        },
        createdBy: {
          select: { id: true, firstName: true, lastName: true, role: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!order) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'No active order found for this table',
      });
    }

    return order;
  }

  async updateStatus(
    tenantId: string,
    orderId: string,
    dto: UpdateOrderStatusDto,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
    });

    if (!order) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Order not found',
      });
    }

    if (
      order.status === OrderStatus.COMPLETED ||
      order.status === OrderStatus.CANCELLED
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: `Cannot change status of a ${order.status.toLowerCase()} order`,
      });
    }

    // COMPLETED must go through the complete endpoint (stock deduction)
    if (dto.status === OrderStatus.COMPLETED) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Use PATCH /orders/:id/complete to finalize payment and stock',
      });
    }

    // CANCELLED must go through the audited cancel endpoint
    if (dto.status === OrderStatus.CANCELLED) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Use PATCH /orders/:id/cancel to cancel with an audit reason',
      });
    }

    const allowed = ALLOWED_TRANSITIONS[order.status] ?? [];
    if (!allowed.includes(dto.status)) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: `Cannot transition from ${order.status} to ${dto.status}`,
      });
    }

    const updated = await this.prisma.order.update({
      where: { id: orderId },
      data: { status: dto.status },
      include: {
        items: {
          include: {
            product: { select: { id: true, name: true, imageUrl: true } },
          },
        },
        table: true,
      },
    });

    this.emitStatus(updated);
    return updated;
  }

  /** Replace the items of an open order (dine-in re-KOT / recall editing) */
  async updateItems(
    tenantId: string,
    orderId: string,
    dto: UpdateOrderItemsDto,
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      include: { branch: true },
    });

    if (!order) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Order not found',
      });
    }

    if (!OPEN_ORDER_STATUSES.includes(order.status)) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Only open orders can be modified',
      });
    }

    const productIds = [...new Set(dto.items.map((i) => i.productId))];
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, tenantId, isActive: true },
    });
    if (products.length !== productIds.length) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'One or more products are invalid or inactive',
      });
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
    const rates = parseBranchTaxConfig(order.branch.taxConfig);
    const totals = calculateOrderTotals(subTotal, rates);

    return this.prisma.$transaction(async (tx) => {
      await tx.orderItem.deleteMany({ where: { orderId } });

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          subTotal: totals.subTotal,
          taxTotal: totals.taxTotal,
          serviceCharge: totals.serviceCharge,
          // Recalc clears prior discounts — settle re-applies staff/loyalty from DTO
          grandTotal: totals.grandTotal,
          discountAmount: money(0),
          isStaffDiscount: false,
          staffRecipientId: null,
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() } : {}),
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
          items: { include: { product: true } },
          table: true,
          customer: {
            select: { id: true, name: true, phone: true, loyaltyPoints: true },
          },
        },
      });

      return { ...updated, taxBreakdown: totals.breakdown };
    });
  }

  async complete(tenantId: string, orderId: string, dto?: CompleteOrderDto) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
      include: {
        table: true,
        items: true,
        customer: { select: { id: true, loyaltyPoints: true } },
      },
    });

    if (!order) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Order not found',
      });
    }

    if (order.status === OrderStatus.COMPLETED) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Order is already completed',
      });
    }

    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Cancelled orders cannot be completed',
      });
    }

    // Settle-time loyalty redemption (dine-in recall flow)
    const pointsToRedeem = dto?.loyaltyPointsRedeemed ?? 0;
    let loyaltyDiscount = money(0);

    // Staff meal at settle — skip if already applied on create
    let staffDiscount: StaffDiscountResolution | null = null;
    const wantsStaffDiscount =
      !order.isStaffDiscount &&
      (dto?.isStaffDiscount === true || Boolean(dto?.staffRecipientId));

    // Base for discounts: stored grandTotal is pre-settle (after updateItems, no staff/loyalty)
    // If create already applied staff discount, don't recompute.
    let workingTotal = money(order.grandTotal);
    let discountAmount = money(order.discountAmount);

    if (wantsStaffDiscount) {
      if (!dto?.staffRecipientId?.trim()) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'staffRecipientId is required when applying a staff discount',
        });
      }
      staffDiscount = await this.staffDiscount.resolveStaffDiscount(
        tenantId,
        dto.staffRecipientId.trim(),
        workingTotal,
        { excludeOrderId: order.id },
      );
      discountAmount = staffDiscount.discountAmount;
      workingTotal = money(workingTotal.sub(staffDiscount.discountAmount));
    }

    if (pointsToRedeem > 0) {
      if (!order.customer) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Order has no customer to redeem loyalty points for',
        });
      }
      const loyaltyConfig = await this.prisma.loyaltyConfig.findUnique({
        where: { tenantId },
      });
      if (!loyaltyConfig?.isActive) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Loyalty program is not active',
        });
      }
      if (pointsToRedeem > order.customer.loyaltyPoints) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Customer does not have enough loyalty points',
        });
      }
      loyaltyDiscount = money(
        new Prisma.Decimal(pointsToRedeem).mul(loyaltyConfig.valuePerPoint),
      );
      if (loyaltyDiscount.greaterThan(workingTotal)) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Loyalty discount cannot exceed the order total',
        });
      }
      workingTotal = money(workingTotal.sub(loyaltyDiscount));
    }

    const shouldRewriteTotal =
      Boolean(staffDiscount) || pointsToRedeem > 0;

    return this.prisma.$transaction(async (tx) => {
      await this.stockService.deductForOrder(tx, tenantId, orderId);

      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          status: OrderStatus.COMPLETED,
          completedAt: new Date(),
          ...(dto?.paymentMethod
            ? { paymentMethod: dto.paymentMethod }
            : {}),
          ...(shouldRewriteTotal ? { grandTotal: workingTotal } : {}),
          ...(staffDiscount
            ? {
                isStaffDiscount: true,
                staffRecipientId: staffDiscount.recipientId,
                discountAmount,
              }
            : {}),
        },
        include: {
          items: { include: { product: true } },
          table: true,
          branch: {
            select: {
              id: true,
              name: true,
              tenant: { select: { id: true, name: true } },
            },
          },
          customer: {
            select: { id: true, name: true, phone: true, loyaltyPoints: true },
          },
          staffRecipient: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              role: true,
            },
          },
        },
      });

      if (pointsToRedeem > 0 && order.customer) {
        await tx.loyaltyTransaction.create({
          data: {
            customerId: order.customer.id,
            orderId: order.id,
            points: pointsToRedeem,
            type: LoyaltyTxnType.REDEEMED,
            note: `Redeemed on order ${order.orderNumber}`,
          },
        });
        await tx.customer.update({
          where: { id: order.customer.id },
          data: { loyaltyPoints: { decrement: pointsToRedeem } },
        });
      }

      // Earn loyalty on settle if not already earned for this order
      let pointsEarned = 0;
      if (order.customerId) {
        const existingEarn = await tx.loyaltyTransaction.findFirst({
          where: {
            orderId: order.id,
            type: LoyaltyTxnType.EARNED,
          },
        });
        if (existingEarn) {
          pointsEarned = existingEarn.points;
        } else {
          const loyaltyConfig = await tx.loyaltyConfig.findUnique({
            where: { tenantId },
          });
          if (loyaltyConfig?.isActive) {
            const paidTotal = money(updated.grandTotal);
            pointsEarned = Math.floor(
              Number(paidTotal.mul(loyaltyConfig.pointsPerLkr)),
            );
            if (pointsEarned > 0) {
              await tx.loyaltyTransaction.create({
                data: {
                  customerId: order.customerId,
                  orderId: order.id,
                  points: pointsEarned,
                  type: LoyaltyTxnType.EARNED,
                  note: `Earned on order ${order.orderNumber}`,
                },
              });
              await tx.customer.update({
                where: { id: order.customerId },
                data: { loyaltyPoints: { increment: pointsEarned } },
              });
            }
          }
        }
      }

      if (order.tableId) {
        const openOnTable = await tx.order.count({
          where: {
            tableId: order.tableId,
            id: { not: orderId },
            status: { in: OPEN_ORDER_STATUSES },
          },
        });

        if (openOnTable === 0) {
          await tx.table.update({
            where: { id: order.tableId },
            data: { status: TableStatus.AVAILABLE, guestCount: 0 },
          });
        }
      }

      return {
        ...updated,
        loyaltyDiscount,
        loyaltyPointsRedeemed: pointsToRedeem,
        loyaltyPointsEarned: pointsEarned,
        staffDiscountAmount: Number(updated.discountAmount),
        isStaffDiscount: updated.isStaffDiscount,
      };
    }).then((result) => {
      this.emitStatus(result);
      this.queueDigitalReceipt(result);
      return result;
    });
  }

  /** Fire-and-forget WhatsApp receipt when customer has a phone */
  private queueDigitalReceipt(order: {
    id: string;
    tenantId: string;
    orderNumber: string;
    subTotal: Prisma.Decimal | number | string;
    taxTotal: Prisma.Decimal | number | string;
    serviceCharge: Prisma.Decimal | number | string;
    grandTotal: Prisma.Decimal | number | string;
    paymentMethod?: string | null;
    loyaltyPointsEarned?: number;
    table?: { tableNumber: string } | null;
    branch?: {
      name: string;
      tenant?: { name: string } | null;
    } | null;
    customer?: {
      name: string;
      phone: string;
    } | null;
    items?: {
      quantity: number;
      totalPrice: Prisma.Decimal | number | string;
      product: { name: string };
    }[];
  }) {
    const phone = order.customer?.phone?.trim();
    if (!phone || !order.customer) return;

    const pointsEarned = order.loyaltyPointsEarned ?? 0;
    void this.whatsapp
      .sendDigitalReceipt(
        order.tenantId,
        phone,
        order.customer.name,
        {
          orderNumber: order.orderNumber,
          restaurantName: order.branch?.tenant?.name,
          branchName: order.branch?.name,
          tableNumber: order.table?.tableNumber ?? null,
          items: (order.items ?? []).map((i) => ({
            name: i.product.name,
            quantity: i.quantity,
            totalPrice: Number(i.totalPrice),
          })),
          subTotal: Number(order.subTotal),
          taxTotal: Number(order.taxTotal),
          serviceCharge: Number(order.serviceCharge),
          grandTotal: Number(order.grandTotal),
          paymentMethod: order.paymentMethod ?? null,
        },
        pointsEarned,
      )
      .catch(() => undefined);
  }

  /**
   * Audited cancellation — OWNER / MANAGER only (enforced at controller).
   * Frees the table back to AVAILABLE when linked.
   */
  async cancel(
    tenantId: string,
    orderId: string,
    dto: CancelOrderDto,
    actor: { email: string; firstName: string; lastName: string },
  ) {
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'A cancellation reason is required for auditing',
      });
    }

    const order = await this.prisma.order.findFirst({
      where: { id: orderId, tenantId },
    });

    if (!order) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Order not found',
      });
    }

    if (order.status === OrderStatus.COMPLETED) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Cannot cancel a completed order',
      });
    }

    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Order is already cancelled',
      });
    }

    const name = [actor.firstName, actor.lastName]
      .map((p) => p?.trim())
      .filter(Boolean)
      .join(' ');
    const canceledBy = name
      ? `${name} <${actor.email}>`
      : actor.email;

    const updated = await this.prisma.$transaction(async (tx) => {
      const cancelled = await tx.order.update({
        where: { id: order.id },
        data: {
          status: OrderStatus.CANCELLED,
          cancelReason: reason,
          canceledBy,
        },
        include: {
          items: {
            include: {
              product: { select: { id: true, name: true, imageUrl: true } },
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
      });

      if (order.tableId) {
        await tx.table.update({
          where: { id: order.tableId },
          data: {
            status: TableStatus.AVAILABLE,
            guestCount: 0,
          },
        });
      }

      return cancelled;
    });

    this.emitStatus(updated);
    return updated;
  }

  private emitStatus(order: {
    id: string;
    tableId: string | null;
    branchId: string;
    status: OrderStatus;
    orderNumber?: string;
  }) {
    this.events.emitOrderStatusUpdated({
      orderId: order.id,
      tableId: order.tableId,
      branchId: order.branchId,
      status: order.status,
      orderNumber: order.orderNumber,
      message: STATUS_MESSAGES[order.status] ?? 'Order updated',
    });
  }

  private async ensureBranch(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId },
    });
    if (!branch) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Branch does not belong to your restaurant',
      });
    }
    return branch;
  }

  private async nextOrderNumber(
    tx: Prisma.TransactionClient,
    branchId: string,
  ): Promise<string> {
    const count = await tx.order.count({ where: { branchId } });
    const seq = String(count + 1).padStart(4, '0');
    const date = new Date();
    const ymd = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('');
    return `ORD-${ymd}-${seq}`;
  }
}
