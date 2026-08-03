import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertLoyaltyConfigDto } from './dto/upsert-loyalty-config.dto';

@Injectable()
export class LoyaltyService {
  constructor(private readonly prisma: PrismaService) {}

  private toResponse(config: {
    id: string;
    tenantId: string;
    pointsPerLkr: Prisma.Decimal;
    valuePerPoint: Prisma.Decimal;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const pointsPerLkr = Number(config.pointsPerLkr);
    const valuePerPoint = Number(config.valuePerPoint);
    return {
      id: config.id,
      tenantId: config.tenantId,
      pointsPerLkr,
      valuePerPoint,
      isActive: config.isActive,
      /** UX helper: LKR spend required for 1 point */
      spendPerPoint:
        pointsPerLkr > 0 ? Math.round((1 / pointsPerLkr) * 100) / 100 : 0,
      createdAt: config.createdAt,
      updatedAt: config.updatedAt,
    };
  }

  async getConfig(tenantId: string) {
    const existing = await this.prisma.loyaltyConfig.findUnique({
      where: { tenantId },
    });

    if (existing) return this.toResponse(existing);

    // Sensible defaults for first visit (not persisted until owner saves)
    return {
      id: null,
      tenantId,
      pointsPerLkr: 0.01,
      valuePerPoint: 1,
      isActive: false,
      spendPerPoint: 100,
      createdAt: null,
      updatedAt: null,
    };
  }

  async upsertConfig(tenantId: string, dto: UpsertLoyaltyConfigDto) {
    const config = await this.prisma.loyaltyConfig.upsert({
      where: { tenantId },
      create: {
        tenantId,
        pointsPerLkr: new Prisma.Decimal(dto.pointsPerLkr),
        valuePerPoint: new Prisma.Decimal(dto.valuePerPoint),
        isActive: dto.isActive,
      },
      update: {
        pointsPerLkr: new Prisma.Decimal(dto.pointsPerLkr),
        valuePerPoint: new Prisma.Decimal(dto.valuePerPoint),
        isActive: dto.isActive,
      },
    });

    return this.toResponse(config);
  }
}
