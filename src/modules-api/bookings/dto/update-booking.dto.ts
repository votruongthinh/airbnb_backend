import { Transform } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const VIETNAM_PHONE_REGEX = /^(?:\+?84|0)(?:3|5|7|8|9)\d{8}$/;

const toOptionalTrimmedText = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) {
    return undefined;
  }
  const str = String(value).trim();
  return str.length > 0 ? str : undefined;
};

const toOptionalVietnamPhone = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) {
    return undefined;
  }
  const str = String(value).trim().replace(/[\s.-]+/g, '');
  return str.length > 0 ? str : undefined;
};

const toOptionalNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? Number.NaN : Number(trimmed);
  }
  return Number.NaN;
};

const toOptionalValue = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return value;
};

const toOptionalIntArray = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  if (!Array.isArray(value)) {
    return value;
  }

  return value.map((item) => {
    if (typeof item === 'number') {
      return item;
    }
    if (typeof item === 'string') {
      const trimmed = item.trim();
      return trimmed === '' ? Number.NaN : Number(trimmed);
    }
    return Number.NaN;
  });
};

export class UpdateBookingDto {
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  ma_phong?: number;

  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  loai_phong_id?: number;

  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(50)
  so_luong_phong_dat?: number;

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
  @Min(1)
  so_luong_khach?: number;

  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(255)
  so_nguoi_lon?: number;

  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(0)
  @Max(255)
  so_tre_em?: number;

  @IsOptional()
  @Transform(toOptionalIntArray)
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(17, { each: true })
  do_tuoi_tre_em?: number[];

  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(0)
  @Max(255)
  so_thu_cung?: number;

  @IsOptional()
  @Transform(toOptionalTrimmedText)
  @IsString()
  @MaxLength(100)
  ten_nguoi_dat?: string;

  @IsOptional()
  @Transform(toOptionalVietnamPhone)
  @IsString()
  @MaxLength(20)
  @Matches(VIETNAM_PHONE_REGEX, {
    message: 'Số điện thoại người đặt không đúng định dạng Việt Nam',
  })
  sdt_nguoi_dat?: string;

  @IsOptional()
  @Transform(toOptionalTrimmedText)
  @IsEmail({}, { message: 'Email người đặt không hợp lệ' })
  @MaxLength(150)
  email_nguoi_dat?: string;

  @IsOptional()
  @Transform(toOptionalTrimmedText)
  @IsString()
  @MaxLength(1000)
  yeu_cau_dac_biet?: string;
}

export class CancelBookingDto {
  @IsOptional()
  @Transform(toOptionalTrimmedText)
  @IsString()
  @MaxLength(255)
  ly_do_huy?: string;
}
