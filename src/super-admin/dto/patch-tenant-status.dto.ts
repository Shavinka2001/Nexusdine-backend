import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { TenantStatus } from '@prisma/client';

export class PatchTenantStatusDto {
  @IsEnum(TenantStatus)
  status!: TenantStatus;

  /** Extend trial by N days from now (or from current trialEndsAt if later) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  extendTrialDays?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  subscriptionPlanId?: string;
}
