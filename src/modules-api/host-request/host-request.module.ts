import { Module } from '@nestjs/common';
import { HostRequestService } from './host-request.service';
import { HostRequestController } from './host-request.controller';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  controllers: [HostRequestController],
  providers: [HostRequestService],
  imports: [NotificationsModule],
})
export class HostRequestModule {}
