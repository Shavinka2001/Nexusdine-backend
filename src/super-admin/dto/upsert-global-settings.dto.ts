import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UpsertGlobalSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(128)
  globalWhatsappSid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  globalWhatsappToken?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  globalWhatsappPhone?: string;
}
