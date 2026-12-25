import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** Khớp enum `KhuVucNgu.loai_khu_vuc` trong MySQL. */
export const SLEEPING_AREA_TYPES = [
  'PHONG_NGU',
  'PHONG_KHACH',
  'KHAC',
] as const;
/** Khớp enum `GiuongKhuVuc.loai_giuong` trong MySQL. */
export const BED_TYPES = [
  'SINGLE',
  'DOUBLE',
  'QUEEN',
  'KING',
  'SUPER_KING',
  'SOFA_BED',
  'BUNK_BED',
  'EXTRA_BED',
] as const;

export const MAX_SLEEPING_AREAS = 20;
export const MAX_BED_LINES_PER_AREA = 8;

export class SleepingBedDto {
  @IsIn(BED_TYPES, { message: 'Loại giường không hợp lệ' })
  loai_giuong!: (typeof BED_TYPES)[number];

  @Type(() => Number)
  @IsInt({ message: 'Số lượng giường phải là số nguyên' })
  @Min(1, { message: 'Số lượng giường tối thiểu là 1' })
  @Max(20, { message: 'Số lượng giường tối đa là 20' })
  so_luong!: number;
}

export class SleepingAreaDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập tên khu vực' })
  @MaxLength(100, { message: 'Tên khu vực tối đa 100 ký tự' })
  ten_khu_vuc!: string;

  @IsIn(SLEEPING_AREA_TYPES, { message: 'Loại khu vực không hợp lệ' })
  loai_khu_vuc!: (typeof SLEEPING_AREA_TYPES)[number];

  @IsOptional()
  @IsBoolean()
  co_phong_tam_rieng?: boolean;

  @IsArray()
  @ArrayMinSize(1, { message: 'Mỗi khu vực cần ít nhất 1 giường' })
  @ArrayMaxSize(MAX_BED_LINES_PER_AREA)
  @ValidateNested({ each: true })
  @Type(() => SleepingBedDto)
  giuong!: SleepingBedDto[];
}

/** Body của `PUT /room/:id/sleeping-areas`: thay toàn bộ cách bố trí chỗ ngủ. */
export class ReplaceSleepingAreasDto {
  @IsArray()
  @ArrayMaxSize(MAX_SLEEPING_AREAS, {
    message: `Tối đa ${MAX_SLEEPING_AREAS} khu vực ngủ`,
  })
  @ValidateNested({ each: true })
  @Type(() => SleepingAreaDto)
  khu_vuc!: SleepingAreaDto[];
}
