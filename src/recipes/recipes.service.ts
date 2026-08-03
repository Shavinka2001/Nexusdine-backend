import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertRecipeDto } from './dto/upsert-recipe.dto';

@Injectable()
export class RecipesService {
  constructor(private readonly prisma: PrismaService) {}

  async getRecipe(tenantId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, tenantId },
      select: { id: true, name: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const items = await this.prisma.recipeItem.findMany({
      where: { productId },
      include: {
        ingredient: {
          select: {
            id: true,
            name: true,
            unit: true,
            sku: true,
            currentStock: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return {
      productId: product.id,
      productName: product.name,
      items: items.map((row) => ({
        id: row.id,
        ingredientId: row.ingredientId,
        quantityRequired: Number(row.quantityRequired),
        ingredient: {
          ...row.ingredient,
          currentStock: Number(row.ingredient.currentStock),
        },
      })),
    };
  }

  async upsertRecipe(
    tenantId: string,
    productId: string,
    dto: UpsertRecipeDto,
  ) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, tenantId },
      select: { id: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const ingredientIds = dto.items.map((i) => i.ingredientId);
    const uniqueIds = new Set(ingredientIds);
    if (uniqueIds.size !== ingredientIds.length) {
      throw new BadRequestException('Duplicate ingredients in recipe');
    }

    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        id: { in: ingredientIds },
        tenantId,
        isActive: true,
      },
      select: { id: true },
    });

    if (ingredients.length !== ingredientIds.length) {
      throw new BadRequestException(
        'One or more ingredients are invalid for this tenant',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.recipeItem.deleteMany({ where: { productId } });

      await tx.recipeItem.createMany({
        data: dto.items.map((line) => ({
          productId,
          ingredientId: line.ingredientId,
          quantityRequired: new Prisma.Decimal(line.quantityRequired),
        })),
      });
    });

    return this.getRecipe(tenantId, productId);
  }
}
