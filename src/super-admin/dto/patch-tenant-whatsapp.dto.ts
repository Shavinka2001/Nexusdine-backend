import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { WhatsAppMode } from '@prisma/client';

export class PatchTenantWhatsappConfigDto {
  @IsOptional()
  @IsEnum(WhatsAppMode)
  whatsappMode?: WhatsAppMode;

  /** Absolute credit balance after top-up / adjustment */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  whatsappCredits?: number;

  /** Add this many credits (alternative to absolute set) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  creditsTopUp?: number;
}
