import { Type } from 'class-transformer';
import { IsBoolean, IsNumber, Max, Min } from 'class-validator';

export class UpsertLoyaltyConfigDto {
  /**
   * Points earned per LKR spent.
   * Example: 0.01 → spend LKR 100 to earn 1 point.
   */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(100)
  pointsPerLkr!: number;

  /**
   * Cash value of 1 loyalty point in LKR.
   * Example: 1 → 1 point = LKR 1.00 discount.
   */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000)
  valuePerPoint!: number;

  @IsBoolean()
  isActive!: boolean;
}
