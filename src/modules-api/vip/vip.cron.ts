import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { VipService } from './vip.service';

@Injectable()
export class VipCronService {
  private readonly logger = new Logger(VipCronService.name);

  constructor(private readonly vipService: VipService) {}

  /** Quét hằng ngày lúc 00:05 giờ Việt Nam để tự động gia hạn hoặc hạ 1 bậc VIP đã hết chu kỳ. */
  @Cron('5 0 * * *', { timeZone: 'Asia/Bangkok' })
  async evaluateExpiredVipMemberships(): Promise<void> {
    try {
      const { renewed, downgraded } =
        await this.vipService.processExpiredMemberships(new Date());
      if (renewed > 0 || downgraded > 0) {
        this.logger.log(
          `Cron xét chu kỳ VIP: gia hạn ${renewed} thành viên, hạ 1 bậc ${downgraded} thành viên`,
        );
      }
    } catch (error) {
      const msg = error instanceof Error ? (error.stack ?? error.message) : String(error);
      this.logger.error('Lỗi khi chạy cron xét gia hạn/hạ hạng VIP', msg);
    }
  }
}
