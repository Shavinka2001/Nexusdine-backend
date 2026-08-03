import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WhatsAppMode } from '@prisma/client';
import { WhatsAppService } from '../common/whatsapp.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertWhatsappByokDto } from './dto/upsert-whatsapp-byok.dto';

@Injectable()
export class RestaurantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppService,
  ) {}

  findTenantBySlug(slug: string) {
    return this.prisma.tenant.findUnique({
      where: { slug },
      include: { branches: true },
    });
  }

  findBranches(tenantId: string) {
    return this.prisma.branch.findMany({
      where: { tenantId, isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  findTables(branchId: string) {
    return this.prisma.table.findMany({
      where: { branchId },
      orderBy: { tableNumber: 'asc' },
    });
  }

  async getWhatsappStatus(tenantId: string) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        name: true,
        whatsappMode: true,
        whatsappCredits: true,
        settings: true,
      },
    });
    if (!tenant) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Restaurant not found',
      });
    }

    const byok = this.whatsapp.readByok(tenant.settings);
    return {
      whatsappMode: tenant.whatsappMode,
      whatsappCredits: tenant.whatsappCredits,
      customConfigured: Boolean(
        byok?.accountSid && byok?.authToken && byok?.fromNumber,
      ),
      custom: {
        accountSid: byok?.accountSid ?? '',
        fromNumber: byok?.fromNumber ?? '',
        authTokenSet: Boolean(byok?.authToken),
      },
    };
  }

  async upsertWhatsappByok(tenantId: string, dto: UpsertWhatsappByokDto) {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, whatsappMode: true, settings: true },
    });
    if (!tenant) {
      throw new NotFoundException({
        statusCode: 404,
        error: 'Not Found',
        message: 'Restaurant not found',
      });
    }
    if (tenant.whatsappMode !== WhatsAppMode.CUSTOM) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message:
          'Custom WhatsApp credentials can only be saved when mode is CUSTOM. Contact NexusDine support to switch.',
      });
    }

    const existing = this.whatsapp.readByok(tenant.settings) ?? {};
    const authToken =
      dto.authToken?.trim() || existing.authToken?.trim() || '';
    if (!authToken) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Auth token is required for first-time BYOK setup',
      });
    }

    const from = dto.fromNumber.trim();
    const nextSettings: Prisma.InputJsonObject = {
      ...((tenant.settings as Prisma.JsonObject) ?? {}),
      whatsappByok: {
        accountSid: dto.accountSid.trim(),
        authToken,
        fromNumber: from.startsWith('whatsapp:') ? from : `whatsapp:${from}`,
      },
    };

    await this.prisma.tenant.update({
      where: { id: tenantId },
      data: { settings: nextSettings },
    });

    return this.getWhatsappStatus(tenantId);
  }
}
