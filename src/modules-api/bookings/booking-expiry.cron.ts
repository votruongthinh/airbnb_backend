import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  BOOKING_AUTO_COMPLETE_GRACE_HOURS,
  MOCK_PAYMENT_EXPIRE_MINUTES,
} from 'src/common/constant/app.constant';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { VipService, type VipUpgradeResult } from '../vip/vip.service';
import { VouchersService } from '../vouchers/vouchers.service';

@Injectable()
export class BookingExpiryCronService {
  private readonly logger = new Logger(BookingExpiryCronService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly vipService?: VipService,
    @Optional() private readonly vouchersService?: VouchersService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async expireOutdatedPendingBookings(): Promise<void> {
    try {
      const now = new Date();
      const holdCutoff = new Date(
        now.getTime() - MOCK_PAYMENT_EXPIRE_MINUTES * 60_000,
      );

      const { expiredPaymentsCount, cancelledBookingsCount } =
        await this.prisma.$transaction(async (tx) => {
          const expiredPayments = await tx.thanhToan.updateMany({
            where: {
              isDeleted: false,
              trang_thai: 'PENDING',
              expired_at: {
                lte: now,
              },
            },
            data: {
              trang_thai: 'CANCELLED',
              ghi_chu: 'Phiên thanh toán đã hết hạn giữ chỗ',
              updatedAt: now,
            },
          });

          const expiredBookingWhere = {
            isDeleted: false,
            trang_thai: 'pending' as const,
            OR: [
              {
                het_han_giu_cho: {
                  lte: now,
                },
              },
              {
                het_han_giu_cho: null,
                createdAt: {
                  lte: holdCutoff,
                },
              },
            ],
            NOT: {
              ThanhToan: {
                some: {
                  isDeleted: false,
                  OR: [
                    { trang_thai: 'PAID' as const },
                    {
                      trang_thai: 'PENDING' as const,
                      expired_at: { gt: now },
                    },
                  ],
                },
              },
            },
          };

          let expiringBookingIds: number[] = [];
          if (
            this.vouchersService &&
            typeof tx.datPhong.findMany === 'function'
          ) {
            const rows = await tx.datPhong.findMany({
              where: expiredBookingWhere,
              select: { id: true },
            });
            expiringBookingIds = rows.map((r) => r.id);
          }

          const expiredBookings = await tx.datPhong.updateMany({
            where: expiredBookingWhere,
            data: {
              trang_thai: 'expired',
              updatedAt: now,
            },
          });

          if (this.vouchersService && expiringBookingIds.length > 0) {
            await this.vouchersService.releaseReservedVouchersForBookingsTx(
              tx,
              expiringBookingIds,
              'Đơn đặt phòng đã hết hạn giữ chỗ',
              now,
            );
          }

          return {
            expiredPaymentsCount: expiredPayments.count,
            cancelledBookingsCount: expiredBookings.count,
          };
        });

      if (expiredPaymentsCount > 0 || cancelledBookingsCount > 0) {
        this.logger.log(
          `Đã tự động giải phóng ${cancelledBookingsCount} đơn hết hạn giữ chỗ và hủy ${expiredPaymentsCount} phiên thanh toán quá hạn`,
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      this.logger.error('Lỗi khi chạy cron giải phóng booking hết hạn giữ chỗ', message);
    }
  }

  /**
   * Tự động hoàn thành các đơn đã quá hạn trả phòng + thời gian ân hạn (mặc định 24 giờ):
   * - `checked_in`: Chủ nhà đã xác nhận nhận phòng nhưng quên bấm trả phòng.
   * - `confirmed` (đã thanh toán PAID): Chủ nhà quên bấm nhận phòng và không báo `no_show` trong thời gian ân hạn.
   * Giữ `check_in_thuc_te` nguyên trạng (null nếu quên check-in) để giữ trung thực dữ liệu audit.
   */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async autoCompleteOverdueBookings(): Promise<void> {
    try {
      const now = new Date();
      const completionCutoff = new Date(
        now.getTime() - BOOKING_AUTO_COMPLETE_GRACE_HOURS * 3_600_000,
      );

      const { completedBookings, vipUpgrades } = await this.prisma.$transaction(
        async (tx) => {
          const candidates = await tx.datPhong.findMany({
            where: {
              isDeleted: false,
              ngay_di: {
                lte: completionCutoff,
              },
              OR: [
                { trang_thai: 'checked_in' },
                {
                  trang_thai: 'confirmed',
                  ThanhToan: {
                    some: {
                      isDeleted: false,
                      trang_thai: 'PAID',
                    },
                  },
                },
              ],
            },
            select: {
              id: true,
              ma_nguoi_dat: true,
              ngay_di: true,
              trang_thai: true,
              tong_tien: true,
              Phong: {
                select: {
                  ten_phong: true,
                  host_id: true,
                },
              },
              ThanhToan: {
                where: {
                  isDeleted: false,
                  trang_thai: 'PAID',
                },
                select: {
                  so_tien: true,
                },
              },
            },
          });

          const updatedList: typeof candidates = [];
          const upgrades: VipUpgradeResult[] = [];
          for (const candidate of candidates) {
            const result = await tx.datPhong.updateMany({
              where: {
                id: candidate.id,
                isDeleted: false,
                trang_thai: candidate.trang_thai,
                ngay_di: { lte: completionCutoff },
              },
              data: {
                trang_thai: 'completed',
                check_out_thuc_te: candidate.ngay_di,
                updatedAt: now,
              },
            });
            if (result.count === 1) {
              updatedList.push(candidate);
              if (this.vipService) {
                const paidList = candidate.ThanhToan ?? [];
                const paidAmount =
                  paidList.length > 0
                    ? paidList.reduce(
                        (acc, item) => acc + Number(item.so_tien ?? 0),
                        0,
                      )
                    : Number(candidate.tong_tien ?? 0);

                const upgrade =
                  await this.vipService.recordCompletedBookingSpendTx(tx, {
                    userId: candidate.ma_nguoi_dat,
                    bookingId: candidate.id,
                    paidAmount,
                    now,
                  });
                if (upgrade.upgraded) {
                  upgrades.push(upgrade);
                }
              }
            }
          }

          return { completedBookings: updatedList, vipUpgrades: upgrades };
        },
      );

      if (this.vipService && vipUpgrades.length > 0) {
        for (const upgrade of vipUpgrades) {
          await this.vipService.notifyVipUpgradeResult(upgrade);
        }
      }

      if (completedBookings.length === 0) {
        return;
      }

      this.logger.log(
        `Đã tự động hoàn thành ${completedBookings.length} đơn đặt phòng quá hạn trả phòng (sau ${BOOKING_AUTO_COMPLETE_GRACE_HOURS}h ân hạn)`,
      );

      if (!this.notificationsService) {
        return;
      }

      for (const booking of completedBookings) {
        const roomName = booking.Phong?.ten_phong ?? 'phòng lưu trú';
        try {
          await this.notificationsService.create({
            userId: booking.ma_nguoi_dat,
            type: 'booking_status',
            title: 'Chuyến đi đã hoàn thành',
            content: `Chuyến đi tại ${roomName} (đơn #${booking.id}) đã hoàn thành. Bạn có thể viết đánh giá trải nghiệm ngay bây giờ.`,
            path: '/home/trips',
          });
        } catch (notifyErr) {
          const msg =
            notifyErr instanceof Error ? notifyErr.message : String(notifyErr);
          this.logger.warn(
            `Không thể gửi thông báo tự động hoàn thành cho khách (booking #${booking.id}): ${msg}`,
          );
        }

        const hostId = booking.Phong?.host_id;
        if (hostId && hostId !== booking.ma_nguoi_dat) {
          try {
            await this.notificationsService.create({
              userId: hostId,
              type: 'booking_status',
              title: 'Đơn đặt phòng tự động hoàn thành',
              content: `Đơn #${booking.id} tại ${roomName} đã được hệ thống tự động chuyển sang Hoàn thành sau ${BOOKING_AUTO_COMPLETE_GRACE_HOURS} giờ quá giờ trả phòng.`,
              path: `/host/bookings/${booking.id}`,
            });
          } catch (notifyErr) {
            const msg =
              notifyErr instanceof Error ? notifyErr.message : String(notifyErr);
            this.logger.warn(
              `Không thể gửi thông báo tự động hoàn thành cho chủ nhà (booking #${booking.id}): ${msg}`,
            );
          }
        }
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.stack ?? error.message : String(error);
      this.logger.error(
        'Lỗi khi chạy cron tự động hoàn thành booking quá hạn trả phòng',
        message,
      );
    }
  }
}
