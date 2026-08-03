import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { TaxType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';

export enum CurrencyCode {
  LKR = 'LKR',
  USD = 'USD',
}

export class RegisterDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  ownerName!: string;

  @IsEmail()
  email!: string;

  /** Sri Lankan mobile: +947XXXXXXXX / 07XXXXXXXX */
  @Transform(({ value }) =>
    typeof value === 'string' ? value.replace(/[\s()-]/g, '') : value,
  )
  @IsString()
  @Matches(/^(?:\+94|0)?7\d{8}$/, {
    message: 'phone must be a valid Sri Lankan mobile number (+94)',
  })
  phone!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  restaurantName!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(255)
  branchLocation!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(64)
  cuisineType!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  tableCount!: number;

  @IsEnum(CurrencyCode)
  currency!: CurrencyCode;

  @IsEnum(TaxType)
  taxSelection!: TaxType;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  branchName?: string;
}
