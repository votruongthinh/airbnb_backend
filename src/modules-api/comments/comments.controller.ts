import { Controller, Get, Post, Body, Patch, Param, Delete, ParseIntPipe, Query } from '@nestjs/common';
import { CommentsService } from './comments.service';
import { BodyCommentDto } from './dto/body-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import { Roles } from 'src/common/decorator/role.decorator';
import { Public } from 'src/common/decorator/public.decorator';
import { QueryHostCommentDto } from './dto/query-host-comment.dto';

@Controller('comments')
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) { }

  @Post()
  @Roles(2)
  createComments(@Body() body: BodyCommentDto, @User() user: AuthUser) {
    const result = this.commentsService.createComments(body, user.userId);
    return result;
  }

  @Get()
  @Roles(1)
  findAllComments(@Query() query: QueryHostCommentDto) {
    const result = this.commentsService.findAllComments(query);
    return result;
  }

  @Get('host')
  @Roles(3)
  findHostComments(
    @User() user: AuthUser,
    @Query() query: QueryHostCommentDto,
  ) {
    return this.commentsService.findHostComments(user.userId, query);
  }

  @Patch(':id')
  @Roles(1, 2)
  updateComments(@Param('id', ParseIntPipe) id: number, @Body() body: UpdateCommentDto, @User() user: AuthUser) {
    const result = this.commentsService.update(id, body, user);
    return result
  }

  @Delete(':id')
  @Roles(1, 2)
  deleteComments(@Param('id', ParseIntPipe) id: number, @User() user: AuthUser) {
    const result = this.commentsService.deleteComments(id, user);
    return result;
  }

  @Get('room/:id')
  @Public()
  getCommentsByRoom(@Param('id', ParseIntPipe) id: number) {
    const result = this.commentsService.getCommentsByRoom(id)
    return result;
  }
}
