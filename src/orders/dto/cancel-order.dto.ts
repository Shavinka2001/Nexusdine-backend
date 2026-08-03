import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';

export class CancelOrderDto {
  @IsString()
  @IsNotEmpty({ message: 'A cancellation reason is required for auditing' })
  @MinLength(3, { message: 'Reason must be at least 3 characters' })
  @MaxLength(1000)
  reason!: string;
}
