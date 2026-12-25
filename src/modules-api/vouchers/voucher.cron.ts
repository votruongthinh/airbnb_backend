import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { VouchersService } from './vouchers.service';

@Injectable()
export class VoucherCronService {
  private readonly logger = new Logger(VoucherCronService.name);

  constructor(private readonly vouchersService: VouchersService) {}

  /** Tự động chuyển trạng thái EXPIRED cho các chương trình Voucher và ví khách hàng đã quá hạn. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async expireVouchers(): Promise<void> {
    try {
      const { expiredVouchers, expiredWalletRows } =
        await this.vouchersService.expireOutdatedVouchers(new Date());
      if (expiredVouchers > 0 || expiredWalletRows > 0) {
        this.logger.log(
          `Cron voucher hết hạn: ${expiredVouchers} chương trình, ${expiredWalletRows} voucher trong ví khách`,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? (error.stack ?? error.message) : String(error);
      this.logger.error('Lỗi khi chạy cron cập nhật voucher hết hạn', msg);
    }
  }
}
