import { Type, Transform } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import {
  BOOKING_STATUSES,
  type BookingStatus,
} from 'src/common/helpers/booking-query';

const toOptionalDateValue = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return value;
};

export class QueryBookingDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  pageSize?: number;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(BOOKING_STATUSES)
  trang_thai?: BookingStatus;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  ma_nguoi_dat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  ma_phong?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  host_id?: number;

  @IsOptional()
  @Transform(toOptionalDateValue)
  @IsDateString()
  ngay_den_from?: string;

  @IsOptional()
  @Transform(toOptionalDateValue)
  @IsDateString()
  ngay_den_to?: string;

  @IsOptional()
  @Transform(toOptionalDateValue)
  @IsDateString()
  created_from?: string;

  @IsOptional()
  @Transform(toOptionalDateValue)
  @IsDateString()
  created_to?: string;
}
