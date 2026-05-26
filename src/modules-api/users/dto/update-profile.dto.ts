import { OmitType, PartialType } from '@nestjs/swagger';
import { BodyUserDto } from './body-user.dto';

export class UpdateProfileDto extends PartialType(
  OmitType(BodyUserDto, ['roleId'] as const),
) {}
