import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

/** undefined = không đổi; '' hoặc null = xóa giá trị; còn lại ép sang số. */
const toNullableNumber = ({ value }: { value: unknown }) => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value === 'boolean') return Number.NaN;
  return Number(value);
};

const toOptionalBoolean = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return value;
};

export class RoomDto {
  @IsString()
  @IsNotEmpty()
  ten_phong!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  khach!: number;

  @Type(() => Number)
  @IsNumber()
  phong_ngu!: number;

  @Type(() => Number)
  @IsNumber()
  giuong!: number;

  @Type(() => Number)
  @IsNumber()
  phong_tam!: number;

  @IsString()
  @IsNotEmpty()
  mo_ta!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  gia_tien!: number;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    if (typeof value === 'boolean') {
      return Number.NaN;
    }
    return Number(value);
  })
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  phu_thu_tre_em?: number;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    if (typeof value === 'boolean') {
      return Number.NaN;
    }
    return Number(value);
  })
  @IsNumber()
  @Min(0)
  @Max(9999999999)
  phu_thu_thu_cung?: number;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  may_giat!: boolean;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  ban_la!: boolean;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  ti_vi!: boolean;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  dieu_hoa!: boolean;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  wifi!: boolean;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  bep!: boolean;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  do_xe!: boolean;

  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  ho_boi!: boolean;

  @IsOptional()
  @Transform(({ value }) =>
    value === undefined || value === null || value === ''
      ? undefined
      : value === 'true' || value === true || value === 1 || value === '1',
  )
  @IsBoolean()
  cho_phep_thu_cung?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(255)
  so_thu_cung_toi_da?: number;

  /** Diện tích toàn căn (m²) – nhóm thuê nguyên căn. Chuỗi rỗng = xóa giá trị. */
  @IsOptional()
  @Transform(toNullableNumber)
  @IsNumber()
  @Min(1)
  @Max(99999)
  dien_tich?: number | null;

  /** Nhà/biệt thự có mấy tầng (House/Villa). */
  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  @Max(100)
  so_tang?: number | null;

  /** Căn hộ nằm ở tầng mấy (Apartment); cho phép tầng hầm. */
  @IsOptional()
  @Transform(toNullableNumber)
  @IsInt()
  @Min(-5)
  @Max(200)
  vi_tri_tang?: number | null;

  /** Hồ bơi riêng của chỗ ở; false = dùng chung (tòa nhà/khu). Chỉ có nghĩa khi ho_boi = true. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  ho_boi_rieng?: boolean;

  /** Chủ nhà sinh sống cùng khách (Homestay). */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  chu_nha_o_cung?: boolean;

  /** Tủ lạnh. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  tu_lanh?: boolean;

  /** Dụng cụ nấu ăn. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  dung_cu_nau_an?: boolean;

  /** Khu nướng BBQ. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  bbq?: boolean;

  /** Khu vui chơi trẻ em. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  khu_vui_choi_tre_em?: boolean;

  /** Tiện ích cho trẻ em (nôi, ghế ăn). */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  tien_ich_tre_em?: boolean;

  /** Không gian: phòng khách. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  phong_khach?: boolean;

  /** Không gian: phòng ăn. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  phong_an?: boolean;

  /** Không gian: ban công. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  ban_cong?: boolean;

  /** Không gian: sân vườn. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  san_vuon?: boolean;

  @Type(() => Number)
  @IsNumber()
  id_vi_tri!: number;

  @Type(() => Number)
  @IsNumber()
  loai_hinh_id!: number;
}
