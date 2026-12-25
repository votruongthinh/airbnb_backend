import { Transform, Type } from 'class-transformer';
import {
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

export class CreateHangVipDto {
  @Transform(trimUpper)
  @IsString()
  @IsNotEmpty({ message: 'Mã hạng VIP không được để trống' })
  @MaxLength(30)
  ma_hang: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Tên hạng VIP không được để trống' })
  @MaxLength(100)
  ten_hang: string;

  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  mo_ta?: string;

  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  quyen_loi_mo_ta?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(255)
  thu_tu_cap: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  chi_tieu_toi_thieu: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  so_don_toi_thieu?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  chi_tieu_duy_tri?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  so_don_duy_tri?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  ty_le_giam_gia: number;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsNumber()
  @Min(0)
  giam_toi_da_moi_don?: number | null;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  @Max(120)
  thoi_han_thang?: number | null;

  @IsOptional()
  @Transform(trimOptional)
  @IsString()
  @MaxLength(20)
  mau_huy_hieu?: string;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(['ACTIVE', 'INACTIVE'])
  trang_thai?: 'ACTIVE' | 'INACTIVE';
}

export class UpdateHangVipDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  ten_hang?: string;

  @IsOptional()
  @Transform(({ value }) =>
    value === null ? null : typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  mo_ta?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === null ? null : typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  quyen_loi_mo_ta?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(255)
  thu_tu_cap?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  chi_tieu_toi_thieu?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  so_don_toi_thieu?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  chi_tieu_duy_tri?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  so_don_duy_tri?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  ty_le_giam_gia?: number;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsNumber()
  @Min(0)
  giam_toi_da_moi_don?: number | null;

  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  @Max(120)
  thoi_han_thang?: number | null;

  @IsOptional()
  @Transform(({ value }) =>
    value === null ? null : typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(20)
  mau_huy_hieu?: string | null;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(['ACTIVE', 'INACTIVE'])
  trang_thai?: 'ACTIVE' | 'INACTIVE';
}

export class AdjustMemberVipDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  hang_vip_id?: number;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(['ACTIVE', 'SUSPENDED'])
  trang_thai?: 'ACTIVE' | 'SUSPENDED';

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do điều chỉnh hạng VIP' })
  @MaxLength(255)
  ly_do: string;
}

export class QueryVipMembersDto {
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
  @Type(() => Number)
  @IsInt()
  @Min(1)
  hang_vip_id?: number;

  @IsOptional()
  @Transform(trimUpper)
  @IsIn(['ACTIVE', 'SUSPENDED', 'EXPIRED'])
  trang_thai?: 'ACTIVE' | 'SUSPENDED' | 'EXPIRED';
}
