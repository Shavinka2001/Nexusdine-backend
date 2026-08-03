import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Deduct ingredient stock for a completed order inside an existing transaction.
   * Uses row locks (FOR UPDATE) to prevent race conditions on concurrent completions.
   */
  async deductForOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    orderId: string,
  ) {
    const orderItems = await tx.orderItem.findMany({
      where: { orderId },
      select: { productId: true, quantity: true },
    });

    if (orderItems.length === 0) return;

    const productIds = [...new Set(orderItems.map((i) => i.productId))];
    const recipeRows = await tx.recipeItem.findMany({
      where: { productId: { in: productIds } },
      include: {
        ingredient: {
          select: {
            id: true,
            tenantId: true,
            name: true,
            currentStock: true,
          },
        },
      },
    });

    if (recipeRows.length === 0) return;

    const qtyByProduct = new Map(
      orderItems.map((i) => [i.productId, i.quantity]),
    );

    const deductionByIngredient = new Map<string, Prisma.Decimal>();

    for (const row of recipeRows) {
      if (row.ingredient.tenantId !== tenantId) continue;
      const orderQty = qtyByProduct.get(row.productId) ?? 0;
      if (orderQty <= 0) continue;

      const required = new Prisma.Decimal(row.quantityRequired).mul(orderQty);
      const existing =
        deductionByIngredient.get(row.ingredientId) ?? new Prisma.Decimal(0);
      deductionByIngredient.set(
        row.ingredientId,
        existing.add(required),
      );
    }

    for (const [ingredientId, deductAmount] of deductionByIngredient) {
      const locked = await tx.$queryRaw<
        { id: string; current_stock: Prisma.Decimal; name: string }[]
      >`
        SELECT id, current_stock, name
        FROM ingredients
        WHERE id = ${ingredientId} AND tenant_id = ${tenantId}
        FOR UPDATE
      `;

      const row = locked[0];
      if (!row) {
        throw new BadRequestException(
          `Ingredient ${ingredientId} not found for stock deduction`,
        );
      }

      const current = new Prisma.Decimal(row.current_stock);
      const next = current.sub(deductAmount);

      if (next.lt(0)) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Insufficient stock',
          message: `Insufficient stock for "${row.name}". Required ${deductAmount.toString()}, available ${current.toString()}.`,
        });
      }

      await tx.ingredient.update({
        where: { id: ingredientId },
        data: { currentStock: next },
      });
    }
  }
}
