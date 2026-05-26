import { PartialType } from '@nestjs/swagger';
import { BodyUserDto } from './body-user.dto';

export class UpdateUserDto extends PartialType(BodyUserDto) { }
