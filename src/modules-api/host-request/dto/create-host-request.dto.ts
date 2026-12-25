import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class CreateHostRequestDto {
  @Matches(/^[0-9]{9,12}$/)
  @IsNotEmpty()
  cccd!: string;

  @Matches(/^(0[3|5|7|8|9])+([0-9]{8})$/)
  @IsNotEmpty()
  so_dien_thoai!: string;

  @IsString()
  @IsNotEmpty()
  ly_do_dang_ky!: string;
}
