import {
    IsOptional,
    IsString,
    IsNumber,
    IsBoolean,
    IsIn,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';

const toOptionalNumber = ({ value }: { value: unknown }) => {
    if (value === undefined || value === null || value === '') {
        return undefined;
    }

    return Number(value);
};

export class QueryRoomDto {
    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    page?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    pageSize?: number;


    @IsOptional()
    @IsString()
    ten_phong?: string;


    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    minPrice?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    maxPrice?: number;


    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    khach?: number;

    @IsOptional()
    @Transform(toOptionalNumber)
    @IsNumber()
    so_phong?: number;


    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    phong_ngu?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    phong_tam?: number;

    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    giuong?: number;


    // Preferred query param: `id_vi_tri`.
    @IsOptional()
    @Transform(toOptionalNumber)
    @IsNumber()
    id_vi_tri?: number;

    // Legacy query param kept for backward compatibility.
    @IsOptional()
    @Transform(toOptionalNumber)
    @IsNumber()
    vi_tri_Id?: number;

    @IsOptional()
    @Transform(toOptionalNumber)
    @IsNumber()
    loai_hinh_id?: number;

    @IsOptional()
    @IsIn(['pending', 'approved', 'rejected'])
    trang_thai?: 'pending' | 'approved' | 'rejected';


    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    may_giat?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    ban_la?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    ti_vi?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    dieu_hoa?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    wifi?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    bep?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    do_xe?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    ho_boi?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    tu_lanh?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    dung_cu_nau_an?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    bbq?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    khu_vui_choi_tre_em?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    tien_ich_tre_em?: boolean;

    @IsOptional()
    @Transform(({ value }) => value === 'true' || value === true)
    @IsBoolean()
    cho_phep_thu_cung?: boolean;

    @IsOptional()
    @Transform(toOptionalNumber)
    @IsNumber()
    so_thu_cung?: number;

    @IsOptional()
    @IsString()
    checkIn?: string;

    @IsOptional()
    @IsString()
    checkOut?: string;

    @IsOptional()
    @IsIn(['newest', 'price_asc', 'price_desc', 'rating_desc'])
    sort?: 'newest' | 'price_asc' | 'price_desc' | 'rating_desc';
}
