import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const toOptionalTrimmedString = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return undefined;
  const str = String(value).trim();
  return str.length > 0 ? str : undefined;
};

const toOptionalStrictNumber = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return Number.NaN;
  const num = Number(value);
  return Number.isNaN(num) ? Number.NaN : num;
};

const toOptionalBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return value;
};

export const ROOM_TYPE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;

export class CreateRoomTypeDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Tên hạng phòng không được để trống' })
  @MaxLength(150)
  ten_loai_phong!: string;

  @IsOptional()
  @Transform(toOptionalTrimmedString)
  @IsString()
  mo_ta?: string;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsNumber()
  @Min(1)
  @Max(9999)
  dien_tich?: number;

  @IsOptional()
  @Transform(toOptionalTrimmedString)
  @IsString()
  @MaxLength(100)
  loai_giuong?: string;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(1)
  @Max(255)
  so_giuong?: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(1)
  @Max(255)
  so_khach_toi_da?: number;

  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(1, { message: 'Số lượng phòng phải lớn hơn hoặc bằng 1' })
  @Max(9999)
  so_luong_phong!: number;

  @Transform(toOptionalStrictNumber)
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  gia_tien!: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  phu_thu_tre_em?: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  phu_thu_thu_cung?: number;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  cho_phep_thu_cung?: boolean;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(0)
  @Max(255)
  so_thu_cung_toi_da?: number;

  @IsOptional()
  @Transform(toOptionalTrimmedString)
  @IsString()
  @MaxLength(80)
  huong_nhin?: string;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  co_bua_sang?: boolean;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  co_ban_cong?: boolean;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  co_bon_tam?: boolean;

  /** Phòng tắm riêng trong phòng (false = dùng chung, thường gặp ở Homestay). */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  phong_tam_rieng?: boolean;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn(ROOM_TYPE_STATUSES)
  trang_thai?: (typeof ROOM_TYPE_STATUSES)[number];

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(0)
  @Max(10000)
  thu_tu?: number;
}

export class UpdateRoomTypeDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Tên hạng phòng không được để trống' })
  @MaxLength(150)
  ten_loai_phong?: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === null ? null : typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  mo_ta?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === null || value === '' ? null : toOptionalStrictNumber({ value }),
  )
  @IsNumber()
  @Min(1)
  @Max(9999)
  dien_tich?: number | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === null ? null : toOptionalTrimmedString({ value }),
  )
  @IsString()
  @MaxLength(100)
  loai_giuong?: string | null;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(1)
  @Max(255)
  so_giuong?: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(1)
  @Max(255)
  so_khach_toi_da?: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(1)
  @Max(9999)
  so_luong_phong?: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  gia_tien?: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  phu_thu_tre_em?: number;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  phu_thu_thu_cung?: number;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  cho_phep_thu_cung?: boolean;

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(0)
  @Max(255)
  so_thu_cung_toi_da?: number;

  @IsOptional()
  @Transform(({ value }) =>
    value === null ? null : toOptionalTrimmedString({ value }),
  )
  @IsString()
  @MaxLength(80)
  huong_nhin?: string | null;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  co_bua_sang?: boolean;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  co_ban_cong?: boolean;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  co_bon_tam?: boolean;

  /** Phòng tắm riêng trong phòng (false = dùng chung, thường gặp ở Homestay). */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  phong_tam_rieng?: boolean;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn(ROOM_TYPE_STATUSES)
  trang_thai?: (typeof ROOM_TYPE_STATUSES)[number];

  @IsOptional()
  @Transform(toOptionalStrictNumber)
  @IsInt()
  @Min(0)
  @Max(10000)
  thu_tu?: number;
}

export class QueryRoomAvailabilityDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  loai_phong_id?: number;

  @IsOptional()
  @IsString()
  checkIn?: string;

  @IsOptional()
  @IsString()
  checkOut?: string;
}
