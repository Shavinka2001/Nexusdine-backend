import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateStaffDto,
  StaffRoleInput,
} from './dto/create-staff.dto';

const BCRYPT_ROUNDS = 12;

const STAFF_ROLES: UserRole[] = [
  UserRole.MANAGER,
  UserRole.CASHIER,
  UserRole.WAITER,
  UserRole.KITCHEN,
];

function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] ?? 'Staff';
  const lastName = parts.slice(1).join(' ') || '-';
  return { firstName, lastName };
}

function toPrismaRole(role: StaffRoleInput): UserRole {
  if (role === StaffRoleInput.CHEF || role === StaffRoleInput.KITCHEN) {
    return UserRole.KITCHEN;
  }
  if (role === StaffRoleInput.MANAGER) return UserRole.MANAGER;
  if (role === StaffRoleInput.CASHIER) return UserRole.CASHIER;
  return UserRole.WAITER;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string) {
    return this.prisma.user.findUnique({ where: { id } });
  }

  findByEmail(tenantId: string, email: string) {
    return this.prisma.user.findUnique({
      where: { tenantId_email: { tenantId, email } },
    });
  }

  findByEmailAnyTenant(email: string) {
    return this.prisma.user.findMany({
      where: { email: email.trim().toLowerCase() },
      include: {
        tenant: {
          select: { id: true, name: true, slug: true, isActive: true },
        },
      },
    });
  }

  findProfileById(id: string) {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        tenantId: true,
        branchId: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        tenant: {
          select: { id: true, name: true, slug: true, settings: true },
        },
        branch: {
          select: { id: true, name: true, code: true, address: true },
        },
      },
    });
  }

  findByTenant(tenantId: string) {
    return this.prisma.user.findMany({
      where: { tenantId },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        branchId: true,
        isActive: true,
        createdAt: true,
      },
    });
  }

  async createStaff(tenantId: string, dto: CreateStaffDto) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: dto.branchId, tenantId, isActive: true },
      select: { id: true },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found for this tenant');
    }

    const role = toPrismaRole(dto.role);
    if (!STAFF_ROLES.includes(role)) {
      throw new BadRequestException('Invalid staff role');
    }

    const { firstName, lastName } = splitName(dto.name);
    const email = dto.email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    try {
      return await this.prisma.user.create({
        data: {
          tenantId,
          branchId: dto.branchId,
          email,
          passwordHash,
          firstName,
          lastName,
          role,
          isActive: true,
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          branchId: true,
          isActive: true,
          createdAt: true,
          branch: {
            select: { id: true, name: true, code: true },
          },
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A user with this email already exists for this restaurant',
        );
      }
      throw error;
    }
  }

  findStaff(tenantId: string) {
    return this.prisma.user.findMany({
      where: {
        tenantId,
        role: { in: STAFF_ROLES },
        isActive: true,
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        branchId: true,
        isActive: true,
        createdAt: true,
        branch: {
          select: { id: true, name: true, code: true },
        },
      },
      orderBy: [{ role: 'asc' }, { firstName: 'asc' }],
    });
  }

  async getStaffDiscountConfig(tenantId: string) {
    const existing = await this.prisma.staffDiscountConfig.findUnique({
      where: { tenantId },
    });
    const config =
      existing ??
      (await this.prisma.staffDiscountConfig.create({
        data: { tenantId },
      }));

    return {
      staffDiscountPercentage: Number(config.staffDiscountPercentage),
      maxPerDay: config.maxPerDay,
      isActive: config.isActive,
    };
  }

  async deactivateStaff(tenantId: string, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, tenantId },
      select: { id: true, role: true, isActive: true },
    });

    if (!user) {
      throw new NotFoundException('Staff member not found');
    }
    if (user.role === UserRole.OWNER) {
      throw new BadRequestException('Cannot deactivate the owner account');
    }
    if (!STAFF_ROLES.includes(user.role)) {
      throw new BadRequestException('User is not a staff member');
    }

    return this.prisma.user.update({
      where: { id },
      data: { isActive: false },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
      },
    });
  }
}
