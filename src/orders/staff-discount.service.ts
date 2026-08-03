import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { OrderStatus, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { money } from './tax.util';

const STAFF_MEAL_ROLES: UserRole[] = [
  UserRole.OWNER,
  UserRole.MANAGER,
  UserRole.CASHIER,
  UserRole.WAITER,
  UserRole.KITCHEN,
];

export type StaffDiscountResolution = {
  recipientId: string;
  recipientName: string;
  recipientRole: UserRole;
  percentage: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
};

@Injectable()
export class StaffDiscountService {
  constructor(private readonly prisma: PrismaService) {}

  async getOrCreateConfig(tenantId: string) {
    const existing = await this.prisma.staffDiscountConfig.findUnique({
      where: { tenantId },
    });
    if (existing) return existing;

    return this.prisma.staffDiscountConfig.create({
      data: { tenantId },
    });
  }

  /**
   * Validates recipient + daily limit and computes the audited discount amount.
   * `baseAmount` should be the pre-discount bill (after tax/service, before loyalty).
   */
  async resolveStaffDiscount(
    tenantId: string,
    staffRecipientId: string,
    baseAmount: Prisma.Decimal,
    opts?: { excludeOrderId?: string },
  ): Promise<StaffDiscountResolution> {
    const config = await this.getOrCreateConfig(tenantId);
    if (!config.isActive) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Staff discount program is not active',
      });
    }

    const recipient = await this.prisma.user.findFirst({
      where: {
        id: staffRecipientId,
        tenantId,
        isActive: true,
        role: { in: STAFF_MEAL_ROLES },
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        role: true,
      },
    });

    if (!recipient) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Staff recipient not found or not eligible for staff meals',
      });
    }

    const start = startOfLocalDay(new Date());
    const end = endOfLocalDay(new Date());

    const usedToday = await this.prisma.order.count({
      where: {
        tenantId,
        staffRecipientId: recipient.id,
        isStaffDiscount: true,
        status: { not: OrderStatus.CANCELLED },
        createdAt: { gte: start, lte: end },
        ...(opts?.excludeOrderId ? { id: { not: opts.excludeOrderId } } : {}),
      },
    });

    if (usedToday >= config.maxPerDay) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: `${recipient.firstName} has already used their staff meal discount today (max ${config.maxPerDay}/day)`,
      });
    }

    const percentage = money(config.staffDiscountPercentage);
    if (percentage.lessThanOrEqualTo(0) || percentage.greaterThan(1)) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Invalid staff discount percentage configured',
      });
    }

    const discountAmount = money(baseAmount.mul(percentage));
    if (discountAmount.greaterThan(baseAmount)) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Staff discount cannot exceed the order total',
      });
    }

    return {
      recipientId: recipient.id,
      recipientName: `${recipient.firstName} ${recipient.lastName}`.trim(),
      recipientRole: recipient.role,
      percentage,
      discountAmount,
    };
  }
}

function startOfLocalDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function endOfLocalDay(d: Date) {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}
