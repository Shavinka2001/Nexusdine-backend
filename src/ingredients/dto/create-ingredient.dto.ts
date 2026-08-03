import { IngredientUnit } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateIngredientDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9_-]{2,32}$/i, {
    message: 'SKU must be 2–32 alphanumeric characters',
  })
  sku?: string;

  @IsEnum(IngredientUnit)
  unit!: IngredientUnit;

  @IsOptional()
  @Type(() => Number)
  @Min(0)
  currentStock?: number;

  @IsOptional()
  @Type(() => Number)
  @Min(0)
  minStockLevel?: number;

  @IsOptional()
  @Type(() => Number)
  @Min(0)
  costPerUnit?: number;

  @IsOptional()
  @IsString()
  supplierId?: string;
}
