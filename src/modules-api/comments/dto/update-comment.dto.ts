import { Type } from 'class-transformer';
import {
    IsInt,
    IsOptional,
    IsString,
    Max,
    Min,
} from 'class-validator';

export class UpdateCommentDto {
    @IsOptional()
    @IsString()
    noi_dung?: string;

    @Type(() => Number)
    @IsOptional()
    @IsInt()
    @Min(1)
    @Max(5)
    sao_binh_luan?: number;
}