import {
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateBranchDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  /** Short unique code per tenant, e.g. MAIN, GALLE */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9_-]{2,16}$/i, {
    message: 'code must be 2–16 alphanumeric characters',
  })
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  address?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  /** e.g. { vat: 18, sscl: 2.5, serviceCharge: 10 } */
  @IsOptional()
  @IsObject()
  taxConfig?: Record<string, number | boolean | string>;
}
