import { OrderStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';

export class ListOrdersDto {
  @IsString()
  branchId!: string;

  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;
}
