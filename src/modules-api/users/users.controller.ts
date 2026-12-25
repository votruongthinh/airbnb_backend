import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  ParseIntPipe,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { multerImageOptions } from 'src/common/multer/cloud.config';
import { UsersService } from './users.service';
import { BodyUserDto } from './dto/body-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import { Roles } from 'src/common/decorator/role.decorator';
import { QueryUserNameDto } from './dto/query-user-name.dto';
import { QueryUserDto } from './dto/query-user.dto';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) { }

  @Post()
  @Roles(1)
  createNewUser(@Body() body: BodyUserDto) {
    const result = this.usersService.createNewUser(body);
    return result;
  }

  @Get()
  @Roles(1)
  findAllUsers() {
    const result = this.usersService.findAllUsers();
    return result;
  }

  @Get('search')
  @Roles(1)
  findAll(@Query() query: QueryUserDto) {
    const result = this.usersService.findAll(query);
    return result;
  }

  @Get('name')
  @Roles(1)
  findUserByName(@Query() query: QueryUserNameDto) {
    const result = this.usersService.findUserByName(query);
    return result;
  }

  @Post('upload-avatar')
  @UseInterceptors(FileInterceptor('file', multerImageOptions))
  uploadAvatarUser(
    @UploadedFile() file: Express.Multer.File,
    @User() user: AuthUser,
  ) {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    const result = this.usersService.uploadAvatarUser(file, user.userId);
    return result;
  }

  @Get('me')
  findMyProfile(@User() user: AuthUser) {
    const result = this.usersService.findMyProfile(user.userId);
    return result;
  }

  @Patch('me')
  updateMyProfile(
    @Body() update: UpdateProfileDto,
    @User() user: AuthUser,
  ) {
    return this.usersService.updateMyProfile(update, user.userId);
  }

  @Patch(':id')
  @Roles(1)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() update: UpdateUserDto,
    @User() user: AuthUser,
  ) {
    const result = this.usersService.updateUsers(id, update, user.userId);
    return result
  }


  @Delete(':id')
  @Roles(1)
  deleteUsers(@Param('id', ParseIntPipe) id: number, @User() user: AuthUser) {
    const result = this.usersService.deleteUsers(id, user.userId);
    return result;
  }

}
