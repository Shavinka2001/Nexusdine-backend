import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateFeedbackDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  orderId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  tenantId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  branchId?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}
