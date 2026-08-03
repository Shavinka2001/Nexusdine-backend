import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/types/jwt-payload';
import { UpsertWhatsappByokDto } from './dto/upsert-whatsapp-byok.dto';
import { RestaurantsService } from './restaurants.service';

@Controller('restaurants')
export class RestaurantsController {
  constructor(private readonly restaurantsService: RestaurantsService) {}

  @Get('me/whatsapp')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.OWNER, UserRole.MANAGER)
  getMyWhatsapp(@CurrentUser() user: AuthenticatedUser) {
    return this.restaurantsService.getWhatsappStatus(user.tenantId);
  }

  @Post('me/whatsapp-credentials')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.OWNER)
  saveWhatsappCredentials(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertWhatsappByokDto,
  ) {
    return this.restaurantsService.upsertWhatsappByok(user.tenantId, dto);
  }

  @Get('branches')
  getBranches(@Headers('x-tenant-id') tenantId: string) {
    return this.restaurantsService.findBranches(tenantId);
  }

  @Get('branches/:branchId/tables')
  getTables(@Param('branchId') branchId: string) {
    return this.restaurantsService.findTables(branchId);
  }

  @Get(':slug')
  getBySlug(@Param('slug') slug: string) {
    return this.restaurantsService.findTenantBySlug(slug);
  }
}
