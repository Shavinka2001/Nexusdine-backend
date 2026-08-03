import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CreateSubscriptionPlanDto } from './dto/create-subscription-plan.dto';
import { PatchTenantStatusDto } from './dto/patch-tenant-status.dto';
import { PatchTenantWhatsappConfigDto } from './dto/patch-tenant-whatsapp.dto';
import { UpsertGlobalSettingsDto } from './dto/upsert-global-settings.dto';
import { SuperAdminService } from './super-admin.service';

/** Platform control plane — gated by SuperAdminGuard */
@Controller('super-admin')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
export class SuperAdminController {
  constructor(private readonly superAdmin: SuperAdminService) {}

  @Get('stats')
  getStats() {
    return this.superAdmin.getStats();
  }

  @Get('tenants')
  listTenants() {
    return this.superAdmin.listTenants();
  }

  @Patch('tenants/:id/status')
  patchTenantStatus(
    @Param('id') id: string,
    @Body() dto: PatchTenantStatusDto,
  ) {
    return this.superAdmin.patchTenantStatus(id, dto);
  }

  @Get('plans')
  listPlans() {
    return this.superAdmin.listPlans();
  }

  @Post('plans')
  createPlan(@Body() dto: CreateSubscriptionPlanDto) {
    return this.superAdmin.createPlan(dto);
  }

  @Get('global-settings')
  getGlobalSettings() {
    return this.superAdmin.getGlobalSettings();
  }

  @Post('global-settings')
  upsertGlobalSettings(@Body() dto: UpsertGlobalSettingsDto) {
    return this.superAdmin.upsertGlobalSettings(dto);
  }

  @Patch('tenants/:id/whatsapp-config')
  patchTenantWhatsapp(
    @Param('id') id: string,
    @Body() dto: PatchTenantWhatsappConfigDto,
  ) {
    return this.superAdmin.patchTenantWhatsapp(id, dto);
  }
}
