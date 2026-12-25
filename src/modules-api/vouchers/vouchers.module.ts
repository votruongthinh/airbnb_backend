import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { VipModule } from '../vip/vip.module';
import { VoucherCronService } from './voucher.cron';
import { VouchersController } from './vouchers.controller';
import { VouchersService } from './vouchers.service';

@Module({
  imports: [NotificationsModule, VipModule],
  controllers: [VouchersController],
  providers: [VouchersService, VoucherCronService],
  exports: [VouchersService],
})
export class VouchersModule {}
