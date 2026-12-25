import { Module } from '@nestjs/common';
import { RoomService } from './room.service';
import { RoomController } from './room.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  controllers: [RoomController],
  providers: [RoomService],
  imports: [NotificationsModule],
  exports: [RoomService],
})
export class RoomModule {}
