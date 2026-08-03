import {
  IsEmail,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

/** Staff roles accepted from clients (CHEF maps to Prisma KITCHEN). */
export enum StaffRoleInput {
  MANAGER = 'MANAGER',
  CASHIER = 'CASHIER',
  WAITER = 'WAITER',
  CHEF = 'CHEF',
  KITCHEN = 'KITCHEN',
}

export class CreateStaffDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsEnum(StaffRoleInput)
  role!: StaffRoleInput;

  @IsString()
  @MinLength(1)
  branchId!: string;
}
