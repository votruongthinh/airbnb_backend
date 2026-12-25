import { Type } from 'class-transformer';
import { IsIn, IsNumber, IsOptional, IsString, Min } from 'class-validator';
import {
  HOST_REQUEST_STATUSES,
  type HostRequestStatus,
} from 'src/common/helpers/host-request-query';

export class QueryHostRequestDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  pageSize?: number;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(HOST_REQUEST_STATUSES)
  trang_thai?: HostRequestStatus;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  user_id?: number;
}
