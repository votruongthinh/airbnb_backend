import { IsNotEmpty, IsInt } from "class-validator";

export class BodyFavoriteDto {
    @IsNotEmpty()
    @IsInt()
    ma_phong!: number
}
