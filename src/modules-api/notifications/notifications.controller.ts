import { Controller, Get, Param, ParseIntPipe, Patch, Query } from '@nestjs/common';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  getMyNotifications(
    @User() user: AuthUser,
    @Query('limit') limit?: string,
  ) {
    const parsedLimit = limit ? Number(limit) : undefined;
    return this.notificationsService.getMyNotifications(user.userId, parsedLimit);
  }

  @Patch('read-all')
  markAllAsRead(@User() user: AuthUser) {
    return this.notificationsService.markAllAsRead(user.userId);
  }

  @Patch(':id/read')
  markAsRead(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.notificationsService.markAsRead(id, user.userId);
  }
}
