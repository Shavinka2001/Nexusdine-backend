import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(tenantId: string, dto: CreateBranchDto) {
    const code = (dto.code ?? this.slugCode(dto.name)).toUpperCase();

    const existing = await this.prisma.branch.findUnique({
      where: { tenantId_code: { tenantId, code } },
    });
    if (existing) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: `Branch code '${code}' already exists for this restaurant`,
      });
    }

    return this.prisma.branch.create({
      data: {
        tenantId,
        name: dto.name.trim(),
        code,
        address: dto.address?.trim(),
        phone: dto.phone?.trim(),
        taxConfig: (dto.taxConfig ?? {
          vat: 18,
          sscl: 0,
          serviceCharge: 0,
        }) as Prisma.InputJsonValue,
      },
    });
  }

  findAll(tenantId: string) {
    return this.prisma.branch.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { tables: true, users: true } },
      },
    });
  }

  async update(tenantId: string, id: string, dto: UpdateBranchDto) {
    await this.ensureOwned(tenantId, id);

    return this.prisma.branch.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        address: dto.address?.trim(),
        phone: dto.phone?.trim(),
        taxConfig:
          dto.taxConfig !== undefined
            ? (dto.taxConfig as Prisma.InputJsonValue)
            : undefined,
        isActive: dto.isActive,
      },
    });
  }

  private async ensureOwned(tenantId: string, id: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, tenantId },
    });
    if (!branch) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Branch not found',
      });
    }
    return branch;
  }

  private slugCode(name: string) {
    const base = name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '')
      .slice(0, 8);
    return base || 'BR';
  }
}
