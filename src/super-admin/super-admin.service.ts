import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MessageChannel,
  PlatformPaymentStatus,
  Prisma,
  TenantStatus,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateSubscriptionPlanDto } from './dto/create-subscription-plan.dto';
import { PatchTenantStatusDto } from './dto/patch-tenant-status.dto';
import { PatchTenantWhatsappConfigDto } from './dto/patch-tenant-whatsapp.dto';
import { UpsertGlobalSettingsDto } from './dto/upsert-global-settings.dto';

const PLATFORM_SLUG = 'nexusdine-platform';

@Injectable()
export class SuperAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async getStats() {
    const restaurantWhere = { slug: { not: PLATFORM_SLUG } };

    const [
      activeTenants,
      trialTenants,
      suspendedTenants,
      pendingPayments,
      whatsappUsage,
      smsUsage,
      creditsRemaining,
      payingTenants,
    ] = await Promise.all([
      this.prisma.tenant.count({
        where: { ...restaurantWhere, status: TenantStatus.ACTIVE },
      }),
      this.prisma.tenant.count({
        where: { ...restaurantWhere, status: TenantStatus.TRIAL },
      }),
      this.prisma.tenant.count({
        where: { ...restaurantWhere, status: TenantStatus.SUSPENDED },
      }),
      this.prisma.platformPayment.count({
        where: { status: PlatformPaymentStatus.PENDING },
      }),
      this.prisma.messageUsageLog.count({
        where: { channel: MessageChannel.WHATSAPP },
      }),
      this.prisma.messageUsageLog.count({
        where: { channel: MessageChannel.SMS },
      }),
      this.prisma.tenant.aggregate({
        where: restaurantWhere,
        _sum: { whatsappCredits: true },
      }),
      this.prisma.tenant.findMany({
        where: {
          ...restaurantWhere,
          status: TenantStatus.ACTIVE,
          subscriptionPlanId: { not: null },
        },
        select: {
          billingInterval: true,
          subscriptionPlan: {
            select: { priceMonthly: true, priceYearly: true },
          },
        },
      }),
    ]);

    let mrr = 0;
    for (const t of payingTenants) {
      const plan = t.subscriptionPlan;
      if (!plan) continue;
      if (t.billingInterval === 'YEARLY') {
        mrr += Number(plan.priceYearly) / 12;
      } else {
        mrr += Number(plan.priceMonthly);
      }
    }

    const growth = await this.buildGrowthSeries();

    return {
      mrr: Math.round(mrr * 100) / 100,
      activeTenants,
      trialTenants,
      suspendedTenants,
      totalTenants: activeTenants + trialTenants + suspendedTenants,
      pendingPayments,
      whatsappUsage,
      smsUsage,
      messageUsageTotal: whatsappUsage + smsUsage,
      apiCreditsRemaining: creditsRemaining._sum.whatsappCredits ?? 0,
      platformGrowthPct: growth.growthPct,
      series: growth.series,
    };
  }

  async listTenants() {
    const tenants = await this.prisma.tenant.findMany({
      where: { slug: { not: PLATFORM_SLUG } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        isActive: true,
        trialEndsAt: true,
        billingInterval: true,
        whatsappMode: true,
        whatsappCredits: true,
        createdAt: true,
        subscriptionPlan: {
          select: {
            id: true,
            name: true,
            priceMonthly: true,
            priceYearly: true,
          },
        },
        users: {
          where: { role: UserRole.OWNER },
          take: 1,
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        _count: {
          select: { branches: true, users: true, products: true },
        },
        platformPayments: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            amount: true,
            currency: true,
            status: true,
            description: true,
            createdAt: true,
            paidAt: true,
          },
        },
      },
    });

    return tenants.map((t) => {
      const owner = t.users[0] ?? null;
      return {
        id: t.id,
        name: t.name,
        slug: t.slug,
        status: t.status,
        isActive: t.isActive,
        trialEndsAt: t.trialEndsAt,
        billingInterval: t.billingInterval,
        whatsappMode: t.whatsappMode,
        whatsappCredits: t.whatsappCredits,
        createdAt: t.createdAt,
        plan: t.subscriptionPlan
          ? {
              id: t.subscriptionPlan.id,
              name: t.subscriptionPlan.name,
              priceMonthly: Number(t.subscriptionPlan.priceMonthly),
              priceYearly: Number(t.subscriptionPlan.priceYearly),
            }
          : null,
        owner: owner
          ? {
              id: owner.id,
              name: `${owner.firstName} ${owner.lastName}`.trim(),
              email: owner.email,
            }
          : null,
        branchCount: t._count.branches,
        userCount: t._count.users,
        productCount: t._count.products,
        billingHistory: t.platformPayments.map((p) => ({
          id: p.id,
          amount: Number(p.amount),
          currency: p.currency,
          status: p.status,
          description: p.description,
          createdAt: p.createdAt,
          paidAt: p.paidAt,
        })),
      };
    });
  }

  async patchTenantStatus(tenantId: string, dto: PatchTenantStatusDto) {
    const existing = await this.prisma.tenant.findFirst({
      where: { id: tenantId, slug: { not: PLATFORM_SLUG } },
    });
    if (!existing) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Tenant not found',
      });
    }

    if (dto.subscriptionPlanId) {
      const plan = await this.prisma.subscriptionPlan.findUnique({
        where: { id: dto.subscriptionPlanId },
      });
      if (!plan) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Subscription plan not found',
        });
      }
    }

    let trialEndsAt = existing.trialEndsAt;
    if (dto.extendTrialDays) {
      const base =
        trialEndsAt && trialEndsAt.getTime() > Date.now()
          ? trialEndsAt
          : new Date();
      trialEndsAt = new Date(base);
      trialEndsAt.setDate(trialEndsAt.getDate() + dto.extendTrialDays);
    }

    if (dto.status === TenantStatus.TRIAL && !trialEndsAt) {
      trialEndsAt = new Date();
      trialEndsAt.setDate(trialEndsAt.getDate() + (dto.extendTrialDays ?? 14));
    }

    const updated = await this.prisma.tenant.update({
      where: { id: tenantId },
      data: {
        status: dto.status,
        isActive: dto.status !== TenantStatus.SUSPENDED,
        trialEndsAt:
          dto.status === TenantStatus.TRIAL || dto.extendTrialDays
            ? trialEndsAt
            : dto.status === TenantStatus.ACTIVE
              ? null
              : existing.trialEndsAt,
        ...(dto.subscriptionPlanId
          ? { subscriptionPlanId: dto.subscriptionPlanId }
          : {}),
      },
      select: {
        id: true,
        name: true,
        status: true,
        isActive: true,
        trialEndsAt: true,
        subscriptionPlanId: true,
        updatedAt: true,
      },
    });

    return updated;
  }

  async listPlans() {
    const plans = await this.prisma.subscriptionPlan.findMany({
      orderBy: { priceMonthly: 'asc' },
      include: { _count: { select: { tenants: true } } },
    });
    return plans.map((p) => ({
      id: p.id,
      name: p.name,
      priceMonthly: Number(p.priceMonthly),
      priceYearly: Number(p.priceYearly),
      maxBranches: p.maxBranches,
      maxProducts: p.maxProducts,
      maxUsers: p.maxUsers,
      isActive: p.isActive,
      tenantCount: p._count.tenants,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }));
  }

  async createPlan(dto: CreateSubscriptionPlanDto) {
    const name = dto.name.trim();
    try {
      const plan = await this.prisma.subscriptionPlan.create({
        data: {
          name,
          priceMonthly: new Prisma.Decimal(dto.priceMonthly),
          priceYearly: new Prisma.Decimal(dto.priceYearly),
          maxBranches: dto.maxBranches,
          maxProducts: dto.maxProducts,
          maxUsers: dto.maxUsers,
          isActive: dto.isActive ?? true,
        },
      });
      return {
        id: plan.id,
        name: plan.name,
        priceMonthly: Number(plan.priceMonthly),
        priceYearly: Number(plan.priceYearly),
        maxBranches: plan.maxBranches,
        maxProducts: plan.maxProducts,
        maxUsers: plan.maxUsers,
        isActive: plan.isActive,
        tenantCount: 0,
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt,
      };
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message: `Plan "${name}" already exists`,
        });
      }
      throw err;
    }
  }

  async getGlobalSettings() {
    const row = await this.ensureGlobalSettings();
    return this.maskGlobal(row);
  }

  async upsertGlobalSettings(dto: UpsertGlobalSettingsDto) {
    await this.ensureGlobalSettings();

    const data: Prisma.GlobalSettingUpdateInput = {};
    if (dto.globalWhatsappSid !== undefined) {
      data.globalWhatsappSid = dto.globalWhatsappSid.trim() || null;
    }
    if (dto.globalWhatsappToken !== undefined) {
      const token = dto.globalWhatsappToken.trim();
      if (token && !token.includes('•')) {
        data.globalWhatsappToken = token;
      }
    }
    if (dto.globalWhatsappPhone !== undefined) {
      data.globalWhatsappPhone = dto.globalWhatsappPhone.trim() || null;
    }

    const row = await this.prisma.globalSetting.update({
      where: { id: 'default' },
      data,
    });

    return this.maskGlobal(row);
  }

  async patchTenantWhatsapp(tenantId: string, dto: PatchTenantWhatsappConfigDto) {
    const existing = await this.prisma.tenant.findFirst({
      where: { id: tenantId, slug: { not: PLATFORM_SLUG } },
      select: { id: true, whatsappCredits: true },
    });
    if (!existing) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Tenant not found',
      });
    }

    const data: Prisma.TenantUpdateInput = {};
    if (dto.whatsappMode !== undefined) {
      data.whatsappMode = dto.whatsappMode;
    }
    if (dto.whatsappCredits !== undefined) {
      data.whatsappCredits = dto.whatsappCredits;
    } else if (dto.creditsTopUp !== undefined) {
      data.whatsappCredits = { increment: dto.creditsTopUp };
    }

    return this.prisma.tenant.update({
      where: { id: tenantId },
      data,
      select: {
        id: true,
        name: true,
        slug: true,
        whatsappMode: true,
        whatsappCredits: true,
        updatedAt: true,
      },
    });
  }

  private async buildGrowthSeries() {
    const now = new Date();
    const series: {
      month: string;
      label: string;
      activeTenants: number;
      mrr: number;
    }[] = [];

    for (let i = 11; i >= 0; i--) {
      const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 0, 23, 59, 59);
      const start = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const label = start.toLocaleString('en-US', {
        month: 'short',
        year: '2-digit',
      });
      const monthKey = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;

      const tenants = await this.prisma.tenant.findMany({
        where: {
          slug: { not: PLATFORM_SLUG },
          createdAt: { lte: end },
          OR: [
            { status: { in: [TenantStatus.ACTIVE, TenantStatus.TRIAL] } },
            {
              status: TenantStatus.SUSPENDED,
              updatedAt: { gt: end },
            },
          ],
        },
        select: {
          status: true,
          billingInterval: true,
          createdAt: true,
          subscriptionPlan: {
            select: { priceMonthly: true, priceYearly: true },
          },
        },
      });

      let mrr = 0;
      let active = 0;
      for (const t of tenants) {
        if (t.status === TenantStatus.SUSPENDED && t.createdAt > end) continue;
        if (
          t.status === TenantStatus.ACTIVE ||
          t.status === TenantStatus.TRIAL
        ) {
          active += 1;
        }
        if (t.status === TenantStatus.ACTIVE && t.subscriptionPlan) {
          if (t.billingInterval === 'YEARLY') {
            mrr += Number(t.subscriptionPlan.priceYearly) / 12;
          } else {
            mrr += Number(t.subscriptionPlan.priceMonthly);
          }
        }
      }

      series.push({
        month: monthKey,
        label,
        activeTenants: active,
        mrr: Math.round(mrr * 100) / 100,
      });
    }

    const last = series[series.length - 1]?.activeTenants ?? 0;
    const prev = series[series.length - 2]?.activeTenants ?? 0;
    const growthPct =
      prev === 0 ? (last > 0 ? 100 : 0) : Math.round(((last - prev) / prev) * 1000) / 10;

    return { series, growthPct };
  }

  private async ensureGlobalSettings() {
    return this.prisma.globalSetting.upsert({
      where: { id: 'default' },
      create: { id: 'default' },
      update: {},
    });
  }

  private maskGlobal(row: {
    id: string;
    globalWhatsappSid: string | null;
    globalWhatsappToken: string | null;
    globalWhatsappPhone: string | null;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      globalWhatsappSid: row.globalWhatsappSid,
      globalWhatsappToken: row.globalWhatsappToken
        ? this.maskSecret(row.globalWhatsappToken)
        : null,
      globalWhatsappTokenSet: Boolean(row.globalWhatsappToken),
      globalWhatsappPhone: row.globalWhatsappPhone,
      updatedAt: row.updatedAt,
    };
  }

  private maskSecret(value: string) {
    if (value.length <= 8) return '••••••••';
    return `${value.slice(0, 4)}••••${value.slice(-4)}`;
  }
}
