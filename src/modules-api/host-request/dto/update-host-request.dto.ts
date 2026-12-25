import { PartialType } from '@nestjs/swagger';
import { CreateHostRequestDto } from './create-host-request.dto';

export class UpdateHostRequestDto extends PartialType(CreateHostRequestDto) {}
