import { Module } from '@nestjs/common';
import { BookingsService } from './bookings.service';
import { BookingsController } from './bookings.controller';
import { BookingExpiryCronService } from './booking-expiry.cron';
import { NotificationsModule } from '../notifications/notifications.module';
import { VipModule } from '../vip/vip.module';
import { VouchersModule } from '../vouchers/vouchers.module';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  controllers: [BookingsController],
  providers: [BookingsService, BookingExpiryCronService],
  imports: [NotificationsModule, VipModule, VouchersModule, PaymentsModule],
  exports: [BookingsService],
})
export class BookingsModule {}
