import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * Payload VietQR gửi tới API Transaction Sync (tên field giữ nguyên theo tài liệu VietQR).
 */
export class VietQrTransactionSyncDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  bankaccount: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  amount: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(5)
  transType: string;

  @IsString()
  @MaxLength(500)
  content: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  transactionid?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  transactiontime?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  referencenumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  orderId?: string;
}
