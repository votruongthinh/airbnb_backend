import { IsOptional, IsString } from 'class-validator';

export class TokenDto {
  @IsOptional()
  @IsString()
  accessToken?: string;

  @IsOptional()
  @IsString()
  refreshToken?: string;
}
