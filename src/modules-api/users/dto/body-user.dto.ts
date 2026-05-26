import { Type } from 'class-transformer';
import {
    IsBoolean,
    IsDate,
    IsEmail,
    IsInt,
    IsNotEmpty,
    IsString,
    Length,
    Matches,
    MinLength,
} from 'class-validator';

export class BodyUserDto {
    @IsString()
    @IsNotEmpty()
    @Length(2, 100)
    name!: string;

    @IsEmail()
    email!: string;

    @IsString()
    @MinLength(6)
    pass_word!: string;

    @Matches(/^(0[3|5|7|8|9])+([0-9]{8})$/)
    phone!: string;

    @Type(() => Date)
    @IsDate()
    birth_day!: Date;

    @Type(() => Boolean)
    @IsBoolean()
    gender!: boolean;

    @Type(() => Number)
    @IsInt()
    roleId!: number;
}