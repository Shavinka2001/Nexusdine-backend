import { Type } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpsertWhatsappByokDto {
  @IsString()
  @MinLength(10)
  @MaxLength(128)
  accountSid!: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  authToken?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(64)
  fromNumber!: string;
}
