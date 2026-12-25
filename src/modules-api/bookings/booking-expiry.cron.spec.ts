jest.mock('src/common/constant/app.constant', () => ({
  MOCK_PAYMENT_EXPIRE_MINUTES: 15,
  BOOKING_AUTO_COMPLETE_GRACE_HOURS: 24,
}));

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

jest.mock('../notifications/notifications.service', () => ({
  NotificationsService: class NotificationsService {},
}));

import { Logger } from '@nestjs/common';
import { BookingExpiryCronService } from './booking-expiry.cron';

describe('BookingExpiryCronService', () => {
  let cronService: BookingExpiryCronService;
  let prisma: {
    thanhToan: { updateMany: jest.Mock };
    datPhong: { findMany: jest.Mock; updateMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let notifications: { create: jest.Mock };

  beforeEach(() => {
    prisma = {
      thanhToan: { updateMany: jest.fn() },
      datPhong: { findMany: jest.fn(), updateMany: jest.fn() },
      $transaction: jest.fn(),
    };
    notifications = {
      create: jest.fn().mockResolvedValue({ id: 1 }),
    };
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
    cronService = new BookingExpiryCronService(
      prisma as never,
      notifications as never,
    );
  });

  it('cancels expired PENDING payments and stale pending bookings inside one transaction', async () => {
    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 2 });
    prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });

    await cronService.expireOutdatedPendingBookings();

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.thanhToan.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
          trang_thai: 'PENDING',
          expired_at: { lte: expect.any(Date) },
        }),
        data: expect.objectContaining({
          trang_thai: 'CANCELLED',
          ghi_chu: 'Phiên thanh toán đã hết hạn giữ chỗ',
        }),
      }),
    );

    expect(prisma.datPhong.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
          trang_thai: 'pending',
          OR: [
            { het_han_giu_cho: { lte: expect.any(Date) } },
            {
              het_han_giu_cho: null,
              createdAt: { lte: expect.any(Date) },
            },
          ],
          NOT: {
            ThanhToan: {
              some: {
                isDeleted: false,
                OR: [
                  { trang_thai: 'PAID' },
                  {
                    trang_thai: 'PENDING',
                    expired_at: { gt: expect.any(Date) },
                  },
                ],
              },
            },
          },
        }),
        data: expect.objectContaining({
          trang_thai: 'expired',
        }),
      }),
    );
  });

  it('catches database errors and logs via Logger without throwing', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    prisma.$transaction.mockRejectedValueOnce(new Error('DB connection lost'));

    await expect(
      cronService.expireOutdatedPendingBookings(),
    ).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });

  it('auto-completes overdue checked_in and paid confirmed bookings after 24h grace period and notifies guest & host', async () => {
    const overdueDate1 = new Date(Date.now() - 30 * 3_600_000);
    const overdueDate2 = new Date(Date.now() - 26 * 3_600_000);

    prisma.datPhong.findMany.mockResolvedValueOnce([
      {
        id: 101,
        ma_nguoi_dat: 7,
        ngay_di: overdueDate1,
        trang_thai: 'checked_in',
        Phong: { ten_phong: 'Villa Đà Lạt', host_id: 3 },
      },
      {
        id: 102,
        ma_nguoi_dat: 8,
        ngay_di: overdueDate2,
        trang_thai: 'confirmed',
        Phong: { ten_phong: 'Studio Q1', host_id: 3 },
      },
    ]);
    prisma.datPhong.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });

    await cronService.autoCompleteOverdueBookings();

    expect(prisma.datPhong.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
          ngay_di: { lte: expect.any(Date) },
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
        }),
      }),
    );

    expect(prisma.datPhong.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({ id: 101, trang_thai: 'checked_in' }),
        data: expect.objectContaining({
          trang_thai: 'completed',
          check_out_thuc_te: overdueDate1,
        }),
      }),
    );
    expect(prisma.datPhong.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({ id: 102, trang_thai: 'confirmed' }),
        data: expect.objectContaining({
          trang_thai: 'completed',
          check_out_thuc_te: overdueDate2,
        }),
      }),
    );
    // 2 đơn x (khách + host) = 4 thông báo
    expect(notifications.create).toHaveBeenCalledTimes(4);
  });

  it('skips notifications and logs error safely if autoCompleteOverdueBookings fails', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    prisma.$transaction.mockRejectedValueOnce(new Error('Timeout'));

    await expect(
      cronService.autoCompleteOverdueBookings(),
    ).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(notifications.create).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
