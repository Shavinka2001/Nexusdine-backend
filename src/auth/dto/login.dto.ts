import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(8)
  password!: string;

  /** Optional when the same email exists across multiple tenants */
  @IsOptional()
  @IsString()
  tenantSlug?: string;
}
