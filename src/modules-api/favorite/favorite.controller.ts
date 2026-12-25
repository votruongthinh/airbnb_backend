import { Controller, Get, Post, Body, Param, Delete, ParseIntPipe } from '@nestjs/common';
import { FavoriteService } from './favorite.service';
import { BodyFavoriteDto } from './dto/create-favorite.dto';
import { Roles } from 'src/common/decorator/role.decorator';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';

@Controller('favorite')
export class FavoriteController {
  constructor(private readonly favoriteService: FavoriteService) { }

  @Post()
  @Roles(2)
  createFavorite(@Body() body: BodyFavoriteDto, @User() user: AuthUser,

  ) {
    const result = this.favoriteService.create(body, user.userId);
    return result;
  }

  @Get()
  @Roles(2)
  findAllFavorite(@User() user: AuthUser) {
    const result = this.favoriteService.findAllFavorite(user.userId);
    return result;
  }

  @Get(':id')
  @Roles(2)
  findOneFavorite(@Param('id', ParseIntPipe) id: number, @User() user: AuthUser) {

    const result = this.favoriteService.findOneFavorite(id, user.userId);
    return result;
  }



  @Delete(':id')
  @Roles(2)
  deleteFavorite(@Param('id', ParseIntPipe) id: number, @User() user: AuthUser) {
    const result = this.favoriteService.deleteFavorite(id, user.userId);
    return result;

  }
}
