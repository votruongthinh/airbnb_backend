import { Type } from 'class-transformer';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class LocationDto {
  @IsString()
  @IsNotEmpty()
  ten_vi_tri!: string;

  @IsString()
  @IsNotEmpty()
  tinh_thanh!: string;

  @IsString()
  @IsNotEmpty()
  quoc_gia!: string;

  // Tọa độ trung tâm để đặt bản đồ; multipart gửi chuỗi nên cần ép kiểu số.
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Vĩ độ phải là số' })
  @Min(-90, { message: 'Vĩ độ phải từ -90 đến 90' })
  @Max(90, { message: 'Vĩ độ phải từ -90 đến 90' })
  vi_do_trung_tam?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Kinh độ phải là số' })
  @Min(-180, { message: 'Kinh độ phải từ -180 đến 180' })
  @Max(180, { message: 'Kinh độ phải từ -180 đến 180' })
  kinh_do_trung_tam?: number;
}
