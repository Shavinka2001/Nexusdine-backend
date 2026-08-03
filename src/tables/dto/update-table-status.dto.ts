import { TableStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateTableStatusDto {
  @IsEnum(TableStatus)
  status!: TableStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  guestCount?: number;
}
