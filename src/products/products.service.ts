import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(tenantId: string, dto: CreateProductDto) {
    const category = await this.prisma.category.findFirst({
      where: { id: dto.categoryId, tenantId },
    });
    if (!category) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Category not found for this restaurant',
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          tenantId,
          categoryId: dto.categoryId,
          name: dto.name.trim(),
          description: dto.description?.trim(),
          price: new Prisma.Decimal(dto.price),
          imageUrl: dto.imageUrl,
          isActive: dto.isActive ?? true,
          taxType: dto.taxType,
          taxRate:
            dto.taxRate !== undefined
              ? new Prisma.Decimal(dto.taxRate)
              : undefined,
          sku: dto.sku?.trim() || null,
          variants: dto.variants?.length
            ? {
                create: dto.variants.map((v, index) => ({
                  name: v.name.trim(),
                  additionalPrice: new Prisma.Decimal(v.additionalPrice),
                  sortOrder: index,
                })),
              }
            : undefined,
          addOns: dto.addOns?.length
            ? {
                create: dto.addOns.map((a) => ({
                  tenantId,
                  name: a.name.trim(),
                  price: new Prisma.Decimal(a.price),
                })),
              }
            : undefined,
        },
        include: {
          category: true,
          variants: true,
          addOns: true,
        },
      });

      return product;
    });
  }

  findAll(tenantId: string, categoryId?: string) {
    return this.prisma.product.findMany({
      where: {
        tenantId,
        ...(categoryId ? { categoryId } : {}),
      },
      include: {
        category: { select: { id: true, name: true } },
        variants: { where: { isActive: true }, orderBy: { sortOrder: 'asc' } },
        addOns: { where: { isActive: true }, orderBy: { name: 'asc' } },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async update(tenantId: string, id: string, dto: UpdateProductDto) {
    await this.ensureOwned(tenantId, id);

    if (dto.categoryId) {
      const category = await this.prisma.category.findFirst({
        where: { id: dto.categoryId, tenantId },
      });
      if (!category) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Category not found for this restaurant',
        });
      }
    }

    return this.prisma.product.update({
      where: { id },
      data: {
        categoryId: dto.categoryId,
        name: dto.name?.trim(),
        description: dto.description?.trim(),
        price:
          dto.price !== undefined ? new Prisma.Decimal(dto.price) : undefined,
        imageUrl: dto.imageUrl === undefined ? undefined : dto.imageUrl,
        isActive: dto.isActive,
        taxType: dto.taxType,
        taxRate:
          dto.taxRate !== undefined
            ? new Prisma.Decimal(dto.taxRate)
            : undefined,
        sku: dto.sku === undefined ? undefined : dto.sku?.trim() || null,
      },
      include: {
        category: true,
        variants: true,
        addOns: true,
      },
    });
  }

  private async ensureOwned(tenantId: string, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, tenantId },
    });
    if (!product) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Product not found',
      });
    }
    return product;
  }
}
