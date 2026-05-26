import { Controller, Get, Post, Body, Patch, Param, Delete, ParseIntPipe } from '@nestjs/common';
import { CommentsService } from './comments.service';
import { BodyCommentDto } from './dto/body-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';

@Controller('comments')
export class CommentsController {
  constructor(private readonly commentsService: CommentsService) { }

  @Post()
  createComments(@Body() body: BodyCommentDto, @User() user: AuthUser) {
    const result = this.commentsService.createComments(body, user.userId);
    return result;
  }

  @Get()
  findAllComments() {
    const result = this.commentsService.findAllComments();
    return result;
  }

  @Patch(':id')
  updateComments(@Param('id', ParseIntPipe) id: number, @Body() body: UpdateCommentDto, @User() user: AuthUser) {
    const result = this.commentsService.update(id, body, user.userId);
    return result
  }

  @Delete(':id')
  deleteComments(@Param('id', ParseIntPipe) id: number, @User() user: AuthUser) {
    const result = this.commentsService.deleteComments(id, user.userId);
    return result;
  }

  @Get('room/:id')
  getCommentsByRoom(@Param('id', ParseIntPipe) id: number) {
    const result = this.commentsService.getCommentsByRoom(id)
    return result;
  }
}
