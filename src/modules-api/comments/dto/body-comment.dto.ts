import { Type } from 'class-transformer';
import {
    IsDateString,
    IsInt,
    IsNotEmpty,
    IsString,
    Max,
    Min,
} from 'class-validator';

export class BodyCommentDto {

    @Type(() => Number)
    @IsInt()
    ma_phong!: number;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    dat_phong_id!: number;

    @IsDateString()
    ngay_binh_luan!: string;

    @IsString()
    @IsNotEmpty()
    noi_dung!: string;

    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(5)
    sao_binh_luan!: number;
}