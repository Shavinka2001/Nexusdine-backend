import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  BadRequestException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicService } from './public.service';

/**
 * Unauthenticated customer-facing QR ordering APIs.
 * Rate-limited to reduce abuse; tenant isolation is enforced in the service layer.
 */
@Controller('public')
export class PublicController {
  constructor(private readonly publicService: PublicService) {}

  @Get('menu/:tenantId')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  getMenu(@Param('tenantId') tenantId: string) {
    return this.publicService.getMenu(tenantId);
  }

  @Get('tables/:tenantId')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  listTables(
    @Param('tenantId') tenantId: string,
    @Query('branchId') branchId?: string,
  ) {
    if (!branchId?.trim()) {
      throw new BadRequestException('branchId query parameter is required');
    }
    return this.publicService.listTables(tenantId, branchId);
  }

  @Get('tables/:tenantId/lookup')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  lookupTable(
    @Param('tenantId') tenantId: string,
    @Query('branchId') branchId?: string,
    @Query('tableNumber') tableNumber?: string,
  ) {
    if (!branchId?.trim() || !tableNumber?.trim()) {
      throw new BadRequestException(
        'branchId and tableNumber query parameters are required',
      );
    }
    return this.publicService.lookupTable(tenantId, branchId, tableNumber);
  }

  @Get('tables/:tenantId/id/:tableId')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  getTableById(
    @Param('tenantId') tenantId: string,
    @Param('tableId') tableId: string,
    @Query('branchId') branchId?: string,
  ) {
    return this.publicService.getTableById(tenantId, tableId, branchId);
  }

  @Post('orders')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  createOrder(@Body() dto: CreatePublicOrderDto) {
    return this.publicService.createOrder(dto);
  }

  @Get('orders/:id/status')
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  getOrderStatus(@Param('id') id: string) {
    return this.publicService.getOrderStatus(id);
  }
}
