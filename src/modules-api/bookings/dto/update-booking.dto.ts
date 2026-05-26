import { Transform } from 'class-transformer';
import { IsDateString, IsInt, IsOptional } from 'class-validator';

const toOptionalNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return Number(value);
};

const toOptionalValue = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return value;
};

export class UpdateBookingDto {
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  ma_phong?: number;

  @IsOptional()
  @Transform(toOptionalValue)
  @IsDateString()
  ngay_den?: string;

  @IsOptional()
  @Transform(toOptionalValue)
  @IsDateString()
  ngay_di?: string;

  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  so_luong_khach?: number;
}
