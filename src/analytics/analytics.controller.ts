import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/types/jwt-payload';
import { AnalyticsService } from './analytics.service';

@Controller('analytics')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.OWNER, UserRole.MANAGER)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('financial-summary')
  financialSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.analyticsService.financialSummary(user.tenantId, {
      from,
      to,
      branchId,
    });
  }

  /** Anti-fraud void audit — OWNER only (managers must not self-review) */
  @Get('cancelled-orders')
  @Roles(UserRole.OWNER)
  cancelledOrders(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.cancelledOrders(user.tenantId);
  }

  /** Audited staff meal / employee discount report — OWNER only */
  @Get('staff-meals')
  @Roles(UserRole.OWNER)
  staffMeals(@CurrentUser() user: AuthenticatedUser) {
    return this.analyticsService.staffMeals(user.tenantId);
  }
}
