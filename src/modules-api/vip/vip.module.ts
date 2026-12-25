import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { VipController } from './vip.controller';
import { VipCronService } from './vip.cron';
import { VipService } from './vip.service';

@Module({
  imports: [NotificationsModule],
  controllers: [VipController],
  providers: [VipService, VipCronService],
  exports: [VipService],
})
export class VipModule {}
