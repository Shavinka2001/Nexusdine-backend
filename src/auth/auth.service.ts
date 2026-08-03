import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { User, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { AuthenticatedUser, JwtPayload } from './types/jwt-payload';

const BCRYPT_ROUNDS = 12;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  async register(dto: RegisterDto) {
    const email = dto.email.trim().toLowerCase();
    const slug = await this.buildUniqueSlug(dto.restaurantName);
    const { firstName, lastName } = this.splitOwnerName(dto.ownerName);
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const phone = this.normalizePhone(dto.phone);

    const existing = await this.usersService.findByEmailAnyTenant(email);
    if (existing.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: 'An account with this email already exists',
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const trialEndsAt = new Date();
      trialEndsAt.setDate(trialEndsAt.getDate() + 14);

      const starterPlan = await tx.subscriptionPlan.findFirst({
        where: { name: 'Starter', isActive: true },
        select: { id: true },
      });

      const tenant = await tx.tenant.create({
        data: {
          name: dto.restaurantName.trim(),
          slug,
          status: 'TRIAL',
          trialEndsAt,
          subscriptionPlanId: starterPlan?.id,
          settings: {
            currency: dto.currency,
            taxType: dto.taxSelection,
            cuisineType: dto.cuisineType,
            phone,
            onboardingComplete: true,
          },
        },
      });

      const branch = await tx.branch.create({
        data: {
          tenantId: tenant.id,
          name: dto.branchName?.trim() || 'Main Branch',
          code: 'MAIN',
          address: dto.branchLocation.trim(),
          phone,
          taxConfig: {
            vat: dto.taxSelection === 'VAT' ? 18 : 0,
            sscl: dto.taxSelection === 'SSCL' ? 2.5 : 0,
            serviceCharge: 0,
            defaultTaxType: dto.taxSelection,
          },
          settings: {
            tableCount: dto.tableCount,
            currency: dto.currency,
          },
        },
      });

      if (dto.tableCount > 0) {
        await tx.table.createMany({
          data: Array.from({ length: dto.tableCount }, (_, index) => ({
            branchId: branch.id,
            tableNumber: String(index + 1),
            capacity: 4,
          })),
        });
      }

      const user = await tx.user.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          email,
          passwordHash,
          firstName,
          lastName,
          role: UserRole.OWNER,
        },
      });

      return { tenant, branch, user };
    });

    const accessToken = await this.signToken(result.user);

    return {
      accessToken,
      tokenType: 'Bearer',
      user: this.toPublicUser(result.user),
      tenant: {
        id: result.tenant.id,
        name: result.tenant.name,
        slug: result.tenant.slug,
      },
      branch: {
        id: result.branch.id,
        name: result.branch.name,
        code: result.branch.code,
      },
    };
  }

  async login(dto: LoginDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.validateUser(email, dto.password, dto.tenantSlug);

    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    const accessToken = await this.signToken(user);

    const tenant = user.tenantId
      ? await this.prisma.tenant.findUnique({
          where: { id: user.tenantId },
          select: { id: true, name: true, slug: true, settings: true },
        })
      : null;

    const settings =
      tenant?.settings && typeof tenant.settings === 'object'
        ? (tenant.settings as Record<string, unknown>)
        : {};

    return {
      accessToken,
      tokenType: 'Bearer',
      user: this.toPublicUser(user),
      tenant: tenant
        ? {
            id: tenant.id,
            name: tenant.name,
            slug: tenant.slug,
            logoUrl:
              typeof settings.logoUrl === 'string' ? settings.logoUrl : null,
          }
        : null,
    };
  }

  async validateUser(
    email: string,
    password: string,
    tenantSlug?: string,
  ): Promise<User> {
    const matches = await this.usersService.findByEmailAnyTenant(email);

    if (matches.length === 0) {
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid email or password',
      });
    }

    let candidates = matches;

    // Prefer platform SUPER_ADMIN when no restaurant slug is supplied
    const platformAdmin = matches.find(
      (u) => u.role === UserRole.SUPER_ADMIN && u.tenantId == null,
    );
    if (!tenantSlug && platformAdmin) {
      candidates = [platformAdmin];
    } else if (tenantSlug) {
      candidates = matches.filter(
        (u) => u.tenant?.slug === tenantSlug,
      );
      if (candidates.length === 0) {
        throw new UnauthorizedException({
          statusCode: 401,
          error: 'Unauthorized',
          message: 'Invalid email, password, or restaurant',
        });
      }
    } else if (matches.length > 1) {
      const restaurantMatches = matches.filter((u) => u.tenant != null);
      if (restaurantMatches.length > 1) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message:
            'Multiple restaurants found for this email. Provide tenantSlug to continue.',
          tenants: restaurantMatches.map((u) => ({
            slug: u.tenant!.slug,
            name: u.tenant!.name,
          })),
        });
      }
      candidates = restaurantMatches.length === 1 ? restaurantMatches : matches;
    }

    const user = candidates[0];

    if (!user.isActive) {
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'This account has been deactivated',
      });
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Invalid email or password',
      });
    }

    return user;
  }

  async getProfile(authUser: AuthenticatedUser) {
    const user = await this.usersService.findProfileById(authUser.id);

    if (!user) {
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'User profile not found',
      });
    }

    return user;
  }

  private async signToken(user: User): Promise<string> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      tenantId: user.tenantId,
      branchId: user.branchId,
      role: user.role,
    };

    const expiresIn =
      this.configService.get<string>('JWT_EXPIRES_IN') ?? '7d';

    return this.jwtService.signAsync(payload, {
      secret:
        this.configService.get<string>('JWT_SECRET') ??
        'nexusdine-dev-jwt-secret',
      expiresIn: expiresIn as `${number}d` | `${number}h` | `${number}s`,
    });
  }

  private toPublicUser(user: User) {
    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      tenantId: user.tenantId,
      branchId: user.branchId,
    };
  }

  private splitOwnerName(ownerName: string) {
    const parts = ownerName.trim().split(/\s+/);
    const firstName = parts[0] || 'Owner';
    const lastName = parts.slice(1).join(' ') || firstName;
    return { firstName, lastName };
  }

  private normalizePhone(phone: string) {
    const cleaned = phone.replace(/[\s()-]/g, '');
    if (cleaned.startsWith('+94')) return cleaned;
    if (cleaned.startsWith('0')) return `+94${cleaned.slice(1)}`;
    if (cleaned.startsWith('7') && cleaned.length === 9) return `+94${cleaned}`;
    return cleaned;
  }

  private async buildUniqueSlug(restaurantName: string): Promise<string> {
    const base =
      restaurantName
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'restaurant';

    let slug = base;
    let suffix = 1;

    while (await this.prisma.tenant.findUnique({ where: { slug } })) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }

    return slug;
  }
}
