import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  Min,
  ValidateNested,
} from 'class-validator';

export class RoomImageOrderItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ma_hinh_anh!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  thu_tu!: number;
}

export class UpdateImagesOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RoomImageOrderItemDto)
  orders!: RoomImageOrderItemDto[];
}

