import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RevokeHostDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Vui lòng nhập lý do thu hồi quyền chủ nhà' })
  @MaxLength(1000)
  ghi_chu_admin!: string;
}
