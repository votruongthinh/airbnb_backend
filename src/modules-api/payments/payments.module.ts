import { Module } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { VipModule } from '../vip/vip.module';
import { VouchersModule } from '../vouchers/vouchers.module';
import { VietQrCallbackController } from './vietqr-callback.controller';

@Module({
  controllers: [PaymentsController, VietQrCallbackController],
  providers: [PaymentsService],
  imports: [NotificationsModule, VipModule, VouchersModule],
  exports: [PaymentsService],
})
export class PaymentsModule {}
