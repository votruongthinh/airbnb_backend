import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trimUpper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

const trimOptional = ({ value }: { value: unknown }) => {
  if (value === null || value === undefined) return undefined;
  const s = String(value).trim();
  return s.length > 0 ? s : undefined;
};

const toNullableNumber = ({ value }: { value: unknown }) => {
  if (value === null || value === '') return null;
  if (value === undefined) return undefined;
  const num = Number(value);
  return Number.isNaN(num) ? value : num;
};

const toOptionalBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return value;
};

export const VOUCHER_DISCOUNT_TYPES = ['PERCENT', 'FIXED_AMOUNT'] as const;
export const VOUCHER_DISTRIBUTIONS = [
  'PUBLIC',
  'PRIVATE',
  'AUTO_VIP',
  'BIRTHDAY',
  'CAMPAIGN',
] as const;
export const VOUCHER_AUDIENCES = [
  'ALL_USERS',
  'VIP_ONLY',
  'SPECIFIC_USERS',
] as const;
export const VOUCHER_SCOPES = [
  'ALL',
  'ROOM',
  'BUSINESS_TYPE',
  'LOCATION',
] as const;
export const VOUCHER_STATUSES = [
  'DRAFT',
  'ACTIVE',
  'PAUSED',
  'EXPIRED',
] as const;

export class CreateVoucherDto {
  @Transform(trimUpper)
  @IsString()
  @IsNotEmpty({ message: 'Mã voucher không được để trống' })
  @MaxLength(50)
  @Matches(/^[A-Z0-9_-]+$/, {
    message: 'Mã voucher chỉ gồm chữ in hoa, số, dấu gạch ngang hoặc gạch dưới',
  })
  ma_voucher: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Tên voucher không được để trống' })
  @MaxLength(150)
  ten_voucher: string;

  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  mo_ta?: string;

  @Transform(trimUpper)
  @IsIn(VOUCHER_DISCOUNT_TYPES)
  loai_giam_gia: (typeof VOUCHER_DISCOUNT_TYPES)[number];

  @Type(() => Number)
  @IsNumber()
  @Min(1)
  gia_tri_giam: number;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsNumber()
  @Min(0)
  giam_toi_da?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  don_toi_thieu?: number;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  so_luong_phat_hanh?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  gioi_han_moi_khach?: number;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_DISTRIBUTIONS)
  kieu_phan_phoi?: (typeof VOUCHER_DISTRIBUTIONS)[number];

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_AUDIENCES)
  doi_tuong_ap_dung?: (typeof VOUCHER_AUDIENCES)[number];

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  hang_vip_toi_thieu_id?: number | null;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_SCOPES)
  pham_vi_ap_dung?: (typeof VOUCHER_SCOPES)[number];

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  ma_phong?: number | null;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  loai_hinh_id?: number | null;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  vi_tri_id?: number | null;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  cho_phep_dung_chung_vip?: boolean;

  @IsDateString()
  ngay_bat_dau: string;

  @IsDateString()
  ngay_ket_thuc: string;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  @Max(3650)
  so_ngay_hieu_luc_sau_nhan?: number | null;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_STATUSES)
  trang_thai?: (typeof VOUCHER_STATUSES)[number];
}

export class UpdateVoucherDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  ten_voucher?: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === null ? null : typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  mo_ta?: string | null;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_DISCOUNT_TYPES)
  loai_giam_gia?: (typeof VOUCHER_DISCOUNT_TYPES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  gia_tri_giam?: number;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsNumber()
  @Min(0)
  giam_toi_da?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  don_toi_thieu?: number;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  so_luong_phat_hanh?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  gioi_han_moi_khach?: number;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_DISTRIBUTIONS)
  kieu_phan_phoi?: (typeof VOUCHER_DISTRIBUTIONS)[number];

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_AUDIENCES)
  doi_tuong_ap_dung?: (typeof VOUCHER_AUDIENCES)[number];

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  hang_vip_toi_thieu_id?: number | null;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_SCOPES)
  pham_vi_ap_dung?: (typeof VOUCHER_SCOPES)[number];

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  ma_phong?: number | null;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  loai_hinh_id?: number | null;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  vi_tri_id?: number | null;

  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  cho_phep_dung_chung_vip?: boolean;

  @IsOptional()
  @IsDateString()
  ngay_bat_dau?: string;

  @IsOptional()
  @IsDateString()
  ngay_ket_thuc?: string;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  @Max(3650)
  so_ngay_hieu_luc_sau_nhan?: number | null;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_STATUSES)
  trang_thai?: (typeof VOUCHER_STATUSES)[number];
}

export class ClaimVoucherDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  voucher_id?: number;

  @IsOptional()
  @Transform(trimUpper)
  @IsString()
  @MaxLength(50)
  ma_voucher?: string;
}

export class GrantVoucherDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ma_nguoi_dung?: number;

  @IsOptional()
  @IsArray()
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  user_ids?: number[];

  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  @MaxLength(255)
  ly_do?: string;
}

export class RevokeUserVoucherDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do thu hồi voucher' })
  @MaxLength(255)
  ly_do: string;
}

export class PreviewCheckoutDiscountDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ma_phong: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  loai_phong_id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  so_luong_phong_dat?: number;

  @IsDateString()
  ngay_den: string;

  @IsDateString()
  ngay_di: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  so_luong_khach?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  so_nguoi_lon?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  so_tre_em?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(17, { each: true })
  do_tuoi_tre_em?: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  so_thu_cung?: number;

  @IsOptional()
  @Transform(trimUpper)
  @IsString()
  @MaxLength(50)
  voucher_code?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  voucher_khach_hang_id?: number;
}

export class QueryVoucherAdminDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;

  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  search?: string;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_STATUSES)
  trang_thai?: (typeof VOUCHER_STATUSES)[number];

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(VOUCHER_DISTRIBUTIONS)
  kieu_phan_phoi?: (typeof VOUCHER_DISTRIBUTIONS)[number];
}
