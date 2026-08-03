import { PaymentMethod } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';

export class CompleteOrderDto {
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  /** Points redeemed at settle time (dine-in recall flow) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  loyaltyPointsRedeemed?: number;

  /** Audited employee meal discount applied at settle */
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isStaffDiscount?: boolean;

  @ValidateIf((o: CompleteOrderDto) => o.isStaffDiscount === true)
  @IsString()
  staffRecipientId?: string;
}
