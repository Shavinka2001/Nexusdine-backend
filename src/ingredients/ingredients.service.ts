import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateIngredientDto } from './dto/create-ingredient.dto';

@Injectable()
export class IngredientsService {
  constructor(private readonly prisma: PrismaService) {}

  private ingredientInclude = {
    supplier: {
      select: { id: true, name: true, phone: true },
    },
  } satisfies Prisma.IngredientInclude;

  async create(tenantId: string, dto: CreateIngredientDto) {
    if (dto.supplierId) {
      const supplier = await this.prisma.supplier.findFirst({
        where: { id: dto.supplierId, tenantId, isActive: true },
        select: { id: true },
      });
      if (!supplier) {
        throw new NotFoundException('Supplier not found');
      }
    }

    try {
      return await this.prisma.ingredient.create({
        data: {
          tenantId,
          supplierId: dto.supplierId || null,
          name: dto.name.trim(),
          sku: dto.sku?.trim().toUpperCase() || null,
          unit: dto.unit,
          currentStock: new Prisma.Decimal(dto.currentStock ?? 0),
          minStockLevel: new Prisma.Decimal(dto.minStockLevel ?? 0),
          costPerUnit: new Prisma.Decimal(dto.costPerUnit ?? 0),
        },
        include: this.ingredientInclude,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('An ingredient with this SKU already exists');
      }
      throw error;
    }
  }

  async findAll(tenantId: string) {
    const items = await this.prisma.ingredient.findMany({
      where: { tenantId, isActive: true },
      include: this.ingredientInclude,
      orderBy: { name: 'asc' },
    });

    return items.map((item) => ({
      ...item,
      currentStock: Number(item.currentStock),
      minStockLevel: Number(item.minStockLevel),
      costPerUnit: Number(item.costPerUnit),
      isLowStock: Number(item.currentStock) <= Number(item.minStockLevel),
    }));
  }
}
