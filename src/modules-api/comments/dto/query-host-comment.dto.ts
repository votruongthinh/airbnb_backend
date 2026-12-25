import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export const HOST_COMMENT_SORT_OPTIONS = [
  'newest',
  'rating_desc',
  'rating_asc',
] as const;

export type HostCommentSort = (typeof HOST_COMMENT_SORT_OPTIONS)[number];

export class QueryHostCommentDto {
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
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  ma_phong?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  sao_binh_luan?: number;

  @IsOptional()
  @IsIn(HOST_COMMENT_SORT_OPTIONS)
  sort?: HostCommentSort;
}
