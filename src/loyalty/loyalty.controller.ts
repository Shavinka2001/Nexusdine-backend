import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/types/jwt-payload';
import { UpsertLoyaltyConfigDto } from './dto/upsert-loyalty-config.dto';
import { LoyaltyService } from './loyalty.service';

@Controller('loyalty')
@UseGuards(JwtAuthGuard, RolesGuard)
export class LoyaltyController {
  constructor(private readonly loyaltyService: LoyaltyService) {}

  @Get('config')
  @Roles(UserRole.OWNER, UserRole.MANAGER, UserRole.CASHIER)
  getConfig(@CurrentUser() user: AuthenticatedUser) {
    return this.loyaltyService.getConfig(user.tenantId);
  }

  @Post('config')
  @Roles(UserRole.OWNER)
  upsertConfig(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertLoyaltyConfigDto,
  ) {
    return this.loyaltyService.upsertConfig(user.tenantId, dto);
  }
}
