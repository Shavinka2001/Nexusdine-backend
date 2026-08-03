import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateSubscriptionPlanDto {
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  name!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10_000_000)
  priceMonthly!: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100_000_000)
  priceYearly!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  maxBranches!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100_000)
  maxProducts!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  maxUsers!: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
