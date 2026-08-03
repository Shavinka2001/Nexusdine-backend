import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/types/jwt-payload';
import { CustomersService } from './customers.service';
import { UpsertCustomerDto } from './dto/upsert-customer.dto';

@Controller('customers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.OWNER, UserRole.MANAGER, UserRole.CASHIER)
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post()
  upsert(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertCustomerDto,
  ) {
    return this.customersService.upsert(user.tenantId, dto);
  }

  @Get()
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('q') q?: string,
  ) {
    return this.customersService.findAll(user.tenantId, q);
  }

  @Get('search')
  search(
    @CurrentUser() user: AuthenticatedUser,
    @Query('phone') phone?: string,
  ) {
    if (!phone?.trim()) {
      throw new BadRequestException('phone query parameter is required');
    }
    return this.customersService.searchByPhone(user.tenantId, phone);
  }

  @Get(':id/history')
  history(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.customersService.getHistory(user.tenantId, id);
  }
}
