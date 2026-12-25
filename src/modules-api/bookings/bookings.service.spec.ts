import {
  BadRequestException,
  NotFoundException,
  ValidationPipe,
} from '@nestjs/common';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

jest.mock('../notifications/notifications.service', () => ({
  NotificationsService: class NotificationsService {},
}));

import { BookingsService } from './bookings.service';
import { BookingBodyDto } from './dto/bookingBody.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';

const makeBookingRecord = (overrides: Record<string, unknown> = {}) => ({
  id: 21,
  ma_phong: 9,
  ma_nguoi_dat: 7,
  ngay_den: new Date('2026-12-10T14:00:00.000Z'),
  ngay_di: new Date('2026-12-12T12:00:00.000Z'),
  so_luong_khach: 3,
  so_nguoi_lon: 2,
  so_tre_em: 1,
  so_thu_cung: 1,
  gia_don_vi: 500000,
  tong_tien: 1000000,
  trang_thai: 'pending',
  isDeleted: false,
  createdAt: new Date('2026-11-10T09:00:00.000Z'),
  updatedAt: new Date('2026-11-10T09:00:00.000Z'),
  Phong: {
    id: 9,
    ten_phong: 'Villa Pet Friendly',
    gia_tien: 500000,
    host_id: 3,
    khach: 4,
    cho_phep_thu_cung: true,
    so_thu_cung_toi_da: 2,
    trang_thai: 'approved',
  },
  NguoiDung: {
    id: 7,
    name: 'Khách An',
    email: 'an@stayly.vn',
    phone: '0912345678',
    avatar: null,
    roleId: 2,
  },
  TreEmDatPhong: [{ id: 1, tuoi: 4 }],
  ThanhToan: [],
  ...overrides,
});

describe('BookingsService & Booking DTO validation (Phase 1)', () => {
  let service: BookingsService;
  let prisma: {
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
    phong: { findFirst: jest.Mock };
    datPhong: {
      findFirst: jest.Mock;
      findFirstOrThrow: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    thanhToan: { updateMany: jest.Mock };
    hoanTien: { create: jest.Mock };
    treEmDatPhong: { updateMany: jest.Mock; createMany: jest.Mock };
  };
  let notifications: {
    create: jest.Mock;
    notifyAdmins: jest.Mock;
    notifyUsers: jest.Mock;
  };

  // Dữ liệu mẫu dùng ngày cố định (10–12/12/2026): ghim "hôm nay" để test không hỏng khi lịch trôi qua.
  beforeAll(() => {
    jest.useFakeTimers({
      now: new Date('2026-11-15T00:00:00.000Z'),
      advanceTimers: true,
    });
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 9 }]),
      $transaction: jest.fn(),
      phong: { findFirst: jest.fn() },
      datPhong: {
        findFirst: jest.fn(),
        findFirstOrThrow: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      thanhToan: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      hoanTien: { create: jest.fn() },
      treEmDatPhong: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    prisma.$transaction.mockImplementation((callback) => callback(prisma));
    notifications = {
      create: jest.fn().mockResolvedValue(undefined),
      notifyAdmins: jest.fn().mockResolvedValue(undefined),
      notifyUsers: jest.fn().mockResolvedValue(undefined),
    };
    service = new BookingsService(prisma as never, notifications as never);
  });

  describe('DTO coercion safety for child ages and integer fields', () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
    });

    it('rejects empty string, null, and boolean items in do_tuoi_tre_em instead of coercing to 0', async () => {
      const base = {
        ma_phong: 9,
        ngay_den: '2026-12-10T14:00:00.000Z',
        ngay_di: '2026-12-12T12:00:00.000Z',
        so_nguoi_lon: 2,
        so_tre_em: 1,
      };

      for (const badAges of [
        [''],
        [null],
        [false],
        [true],
        [-1],
        [18],
        [1.5],
      ]) {
        await expect(
          pipe.transform(
            { ...base, do_tuoi_tre_em: badAges },
            { type: 'body', metatype: BookingBodyDto, data: '' },
          ),
        ).rejects.toThrow(BadRequestException);

        await expect(
          pipe.transform(
            { do_tuoi_tre_em: badAges, so_tre_em: 1 },
            { type: 'body', metatype: UpdateBookingDto, data: '' },
          ),
        ).rejects.toThrow(BadRequestException);
      }

      await expect(
        pipe.transform(
          { ...base, so_tre_em: false },
          { type: 'body', metatype: BookingBodyDto, data: '' },
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        pipe.transform(
          { so_thu_cung: false },
          { type: 'body', metatype: UpdateBookingDto, data: '' },
        ),
      ).rejects.toThrow(BadRequestException);

      const validDto = await pipe.transform(
        {
          ...base,
          so_tre_em: 2,
          do_tuoi_tre_em: [0, ' 17 '],
          so_thu_cung: '1',
          sdt_nguoi_dat: '0909 123-456',
        },
        { type: 'body', metatype: BookingBodyDto, data: '' },
      );
      expect(validDto.do_tuoi_tre_em).toEqual([0, 17]);
      expect(validDto.so_thu_cung).toBe(1);
      expect(validDto.sdt_nguoi_dat).toBe('0909123456');

      for (const badPhone of ['12345', '0123456789', 'abc0909123456']) {
        await expect(
          pipe.transform(
            { ...base, sdt_nguoi_dat: badPhone },
            { type: 'body', metatype: BookingBodyDto, data: '' },
          ),
        ).rejects.toThrow(BadRequestException);
      }
    });
  });

  describe('Cancellation, Refund Policy (100/50/0%), Lifecycle & Net Revenue Analytics', () => {
    it('locks room inside $transaction, sets updatedAt, cancels PENDING payments, and cancels pending future booking without creating HoanTien', async () => {
      const pendingBooking = makeBookingRecord({
        trang_thai: 'pending',
        ngay_di: new Date('2026-12-12T12:00:00.000Z'),
        ThanhToan: [{ id: 101, trang_thai: 'PENDING', so_tien: 1000000 }],
      });
      const cancelledBooking = makeBookingRecord({
        trang_thai: 'cancelled',
        ThanhToan: [{ id: 101, trang_thai: 'CANCELLED', so_tien: 1000000 }],
      });

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(pendingBooking)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(pendingBooking);
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(cancelledBooking);

      const res = await service.deleteBookings(21, 7, 'Đổi kế hoạch');

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.datPhong.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 21,
            isDeleted: false,
            trang_thai: { in: ['pending', 'confirmed'] },
          }),
          data: expect.objectContaining({
            trang_thai: 'cancelled',
            ly_do_huy: 'Đổi kế hoạch',
            nguoi_huy_id: 7,
            ngay_huy: expect.any(Date),
            updatedAt: expect.any(Date),
          }),
        }),
      );
      expect(prisma.thanhToan.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            dat_phong_id: 21,
            trang_thai: 'PENDING',
          }),
          data: expect.objectContaining({ trang_thai: 'CANCELLED' }),
        }),
      );
      expect(prisma.hoanTien.create).not.toHaveBeenCalled();
      expect(res.item.trang_thai).toBe('cancelled');
      expect(res.item.do_tuoi_tre_em).toEqual([4]);
    });

    it('allows cancelling confirmed PAID booking with simulated COMPLETED HoanTien (100%/50%/0%) and blocks checked_in/completed/past bookings', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      const cases = [
        { daysAhead: 10, expectedRate: 100, expectedRefund: 2000000 },
        { daysAhead: 5, expectedRate: 50, expectedRefund: 1000000 },
        { daysAhead: 1, expectedRate: 0, expectedRefund: 0 },
      ];

      for (const testCase of cases) {
        const checkIn = new Date(Date.now() + testCase.daysAhead * dayMs);
        const checkOut = new Date(checkIn.getTime() + 2 * dayMs);
        const confirmedPaid = makeBookingRecord({
          trang_thai: 'confirmed',
          ngay_den: checkIn,
          ngay_di: checkOut,
          tong_tien: 2000000,
          ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 2000000 }],
        });
        const refundRow = {
          id: 901,
          dat_phong_id: 21,
          thanh_toan_id: 501,
          ma_nguoi_yeu_cau: 7,
          so_tien_goc: 2000000,
          ty_le_hoan: testCase.expectedRate,
          so_tien_hoan: testCase.expectedRefund,
          trang_thai: 'PENDING',
          ly_do: 'Hủy chuyến',
          nguoi_xu_ly_id: null,
          processed_at: null,
        };

        // Preview refund first
        prisma.datPhong.findFirst.mockResolvedValueOnce(confirmedPaid);
        const preview = await service.getRefundPreview(21, 7);
        expect(preview.item.requires_refund).toBe(true);
        expect(preview.item.ty_le_hoan).toBe(testCase.expectedRate);
        expect(preview.item.so_tien_hoan).toBe(testCase.expectedRefund);

        // Execute cancel -> HoanTien COMPLETED
        prisma.datPhong.findFirst
          .mockResolvedValueOnce(confirmedPaid)
          .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
          .mockResolvedValueOnce(confirmedPaid);
        prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
        prisma.hoanTien.create.mockResolvedValueOnce(refundRow);
        prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(
          makeBookingRecord({
            trang_thai: 'cancelled',
            HoanTien: refundRow,
            ThanhToan: confirmedPaid.ThanhToan,
          }),
        );

        const cancelled = await service.deleteBookings(21, 7, 'Hủy chuyến');
        expect(prisma.hoanTien.create).toHaveBeenLastCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              dat_phong_id: 21,
              thanh_toan_id: 501,
              ty_le_hoan: testCase.expectedRate,
              so_tien_hoan: testCase.expectedRefund,
              // D7: chưa hoàn tiền thật, chờ khách liên hệ Stayly.
              trang_thai: 'PENDING',
              nguoi_xu_ly_id: null,
              processed_at: null,
            }),
          }),
        );
        expect(cancelled.refund).toMatchObject({
          ty_le_hoan: testCase.expectedRate,
          so_tien_hoan: testCase.expectedRefund,
          trang_thai: 'PENDING',
        });
        if (testCase.expectedRefund > 0) {
          expect(notifications.create).toHaveBeenCalledWith(
            expect.objectContaining({
              userId: 7,
              content: expect.stringContaining('liên hệ Stayly'),
            }),
          );
        }
      }

      // Block checked_in
      const checkedInBooking = makeBookingRecord({
        trang_thai: 'checked_in',
        ngay_di: new Date(Date.now() + 2 * dayMs),
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 1000000 }],
      });
      prisma.datPhong.findFirst.mockResolvedValueOnce(checkedInBooking);
      await expect(service.deleteBookings(21, 7)).rejects.toThrow(
        'đang lưu trú',
      );

      // Block completed
      const completedBooking = makeBookingRecord({
        trang_thai: 'completed',
        ngay_di: new Date(Date.now() + 2 * dayMs),
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 1000000 }],
      });
      prisma.datPhong.findFirst.mockResolvedValueOnce(completedBooking);
      await expect(service.deleteBookings(21, 7)).rejects.toThrow('hoàn thành');

      // Block past pending
      const pastPending = makeBookingRecord({
        trang_thai: 'pending',
        ngay_di: new Date('2025-01-01T12:00:00.000Z'),
        ThanhToan: [],
      });
      prisma.datPhong.findFirst.mockResolvedValueOnce(pastPending);
      await expect(service.cancelBookingByHost(21, 3)).rejects.toThrow(
        'đã kết thúc',
      );
    });

    it('refunds 100% when host or admin cancels a confirmed PAID booking, even 1 day before check-in', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      const checkIn = new Date(Date.now() + dayMs);
      const confirmedPaid = makeBookingRecord({
        trang_thai: 'confirmed',
        ngay_den: checkIn,
        ngay_di: new Date(checkIn.getTime() + 2 * dayMs),
        tong_tien: 2000000,
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 2000000 }],
      });

      for (const cancel of [
        () => service.cancelBookingByHost(21, 3, 'Phòng hỏng điều hòa'),
        () => service.cancelBookingByAdmin(21, 1, 'Phòng hỏng điều hòa'),
      ]) {
        prisma.datPhong.findFirst
          .mockResolvedValueOnce(confirmedPaid)
          .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
          .mockResolvedValueOnce(confirmedPaid);
        prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
        prisma.hoanTien.create.mockImplementationOnce(({ data }) =>
          Promise.resolve({ id: 902, trang_thai: 'COMPLETED', ...data }),
        );
        prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(
          makeBookingRecord({ trang_thai: 'cancelled' }),
        );

        const result = await cancel();

        expect(prisma.hoanTien.create).toHaveBeenLastCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              ty_le_hoan: 100,
              so_tien_goc: 2000000,
              so_tien_hoan: 2000000,
              ly_do: 'Phòng hỏng điều hòa',
            }),
          }),
        );
        expect(result.refund).toMatchObject({
          ty_le_hoan: 100,
          so_tien_hoan: 2000000,
        });
      }
    });

    it('supports check-in (only on/after check-in date), check-out, no-show, and blocks early check-in or unauthorized host', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      const now = new Date();
      const todayCheckIn = new Date(now.getTime() - 10 * 60_000);
      const futureCheckOut = new Date(now.getTime() + 2 * dayMs);
      const nextMonthCheckIn = new Date(now.getTime() + 30 * dayMs);
      const nextMonthCheckOut = new Date(now.getTime() + 32 * dayMs);

      // Block early check-in before ngay_den
      const futureConfirmed = makeBookingRecord({
        trang_thai: 'confirmed',
        ngay_den: nextMonthCheckIn,
        ngay_di: nextMonthCheckOut,
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 1000000 }],
      });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(futureConfirmed)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(futureConfirmed);
      await expect(service.checkInBookingByHost(21, 3)).rejects.toThrow(
        'kể từ ngày nhận phòng',
      );

      // Block wrong host (not room owner)
      prisma.datPhong.findFirst.mockResolvedValueOnce(null);
      await expect(service.checkInBookingByHost(21, 999)).rejects.toThrow(
        'Không tìm thấy booking',
      );

      // Block no-show before ngay_den
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(futureConfirmed)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(futureConfirmed);
      await expect(service.markNoShowBookingByHost(21, 3)).rejects.toThrow(
        'Chưa đến thời điểm nhận phòng',
      );

      const confirmedPaidToday = makeBookingRecord({
        trang_thai: 'confirmed',
        ngay_den: todayCheckIn,
        ngay_di: futureCheckOut,
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 1000000 }],
      });
      const checkedIn = makeBookingRecord({
        trang_thai: 'checked_in',
        ngay_den: todayCheckIn,
        ngay_di: futureCheckOut,
        check_in_thuc_te: now,
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 1000000 }],
      });
      const completed = makeBookingRecord({
        trang_thai: 'completed',
        ngay_den: todayCheckIn,
        ngay_di: futureCheckOut,
        check_out_thuc_te: now,
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 1000000 }],
      });
      const noShow = makeBookingRecord({
        trang_thai: 'no_show',
        ThanhToan: [{ id: 501, trang_thai: 'PAID', so_tien: 1000000 }],
      });

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(confirmedPaidToday)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(confirmedPaidToday);
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(checkedIn);

      const checkInRes = await service.checkInBookingByHost(21, 3);
      expect(checkInRes.item.trang_thai).toBe('checked_in');

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(checkedIn)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(checkedIn);
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(completed);

      const checkOutRes = await service.checkOutBookingByHost(21, 3);
      expect(checkOutRes.item.trang_thai).toBe('completed');

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(confirmedPaidToday)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(confirmedPaidToday);
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(noShow);

      const noShowRes = await service.markNoShowBookingByHost(21, 3);
      expect(noShowRes.item.trang_thai).toBe('no_show');
    });

    it('computes net revenue = total PAID minus COMPLETED HoanTien in Host & Admin analytics', async () => {
      const now = new Date();
      prisma.datPhong.findMany.mockResolvedValueOnce([
        {
          id: 1,
          ma_phong: 9,
          trang_thai: 'completed',
          Phong: {
            id: 9,
            ten_phong: 'Villa Pet Friendly',
            hinh_anh: null,
            LoaiHinhKinhDoanh: { id: 1, ten_loai: 'Villa' },
          },
          ThanhToan: [
            {
              so_tien: 2000000,
              trang_thai: 'PAID',
              paid_at: now,
              createdAt: now,
            },
          ],
          HoanTien: null,
        },
        {
          id: 2,
          ma_phong: 9,
          trang_thai: 'cancelled',
          Phong: {
            id: 9,
            ten_phong: 'Villa Pet Friendly',
            hinh_anh: null,
            LoaiHinhKinhDoanh: { id: 1, ten_loai: 'Villa' },
          },
          ThanhToan: [
            {
              so_tien: 2000000,
              trang_thai: 'PAID',
              paid_at: now,
              createdAt: now,
            },
          ],
          HoanTien: {
            so_tien_hoan: 1000000,
            // Khoản hoàn đang chờ liên hệ vẫn là tiền phải trả lại khách: trừ khỏi doanh thu.
            trang_thai: 'PENDING',
            processed_at: now,
            createdAt: now,
            isDeleted: false,
          },
        },
        {
          id: 3,
          ma_phong: 9,
          trang_thai: 'expired',
          Phong: {
            id: 9,
            ten_phong: 'Villa Pet Friendly',
            hinh_anh: null,
            LoaiHinhKinhDoanh: { id: 1, ten_loai: 'Villa' },
          },
          ThanhToan: [
            {
              so_tien: 1500000,
              trang_thai: 'CANCELLED',
              paid_at: null,
              createdAt: now,
            },
          ],
          HoanTien: null,
        },
      ]);

      const analytics = await service.getHostAnalytics(3);
      expect(analytics.item.summary.grossRevenue).toBe(4000000);
      expect(analytics.item.summary.totalRefunded).toBe(1000000);
      expect(analytics.item.summary.netRevenue).toBe(3000000);
      expect(analytics.item.summary.totalRevenue).toBe(3000000);
      expect(analytics.item.summary.revenueToday).toBe(3000000);
      expect(analytics.item.summary.activeBookings).toBe(1);
      expect(analytics.item.summary.statusBreakdown).toMatchObject({
        completed: 1,
        cancelled: 1,
        expired: 1,
        pending: 0,
        confirmed: 0,
        checked_in: 0,
        no_show: 0,
      });
      expect(analytics.item.bookingsByRoom[0].revenue).toBe(3000000);
    });

    it('aborts atomic cancellation when concurrent transaction already transitioned booking state', async () => {
      const pendingBooking = makeBookingRecord({ trang_thai: 'pending' });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(pendingBooking)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(pendingBooking);
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(service.deleteBookings(21, 7)).rejects.toThrow(
        'trạng thái đã thay đổi',
      );
    });
  });

  describe('HTTP status for missing bookings', () => {
    it('returns 404 NotFoundException when the booking does not exist', async () => {
      prisma.datPhong.findFirst.mockResolvedValue(null);

      await expect(service.findOneBookings(404, 7)).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.getHostBookingDetail(404, 3)).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.getAdminBookingDetail(404)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateBookings safety & serializeBooking consistency', () => {
    it('rejects extending checkOut or updating guests when existing check-in is in the past', async () => {
      const pastCheckInBooking = makeBookingRecord({
        ngay_den: new Date('2020-01-01T14:00:00.000Z'),
        ngay_di: new Date('2026-12-12T12:00:00.000Z'),
        trang_thai: 'pending',
      });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(pastCheckInBooking)
        .mockResolvedValueOnce({ id: 21, trang_thai: 'pending' });

      await expect(
        service.updateBookings(21, { ngay_di: '2026-12-15T12:00:00.000Z' }, 7),
      ).rejects.toThrow('quá khứ');

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(pastCheckInBooking)
        .mockResolvedValueOnce({ id: 21, trang_thai: 'pending' });

      await expect(
        service.updateBookings(21, { so_nguoi_lon: 3 }, 7),
      ).rejects.toThrow('quá khứ');
    });

    it('locks old and new rooms in deterministic ascending order and cancels pending payment on room change', async () => {
      const existing = makeBookingRecord({
        ma_phong: 12,
        ngay_den: new Date('2026-12-10T14:00:00.000Z'),
        ngay_di: new Date('2026-12-12T12:00:00.000Z'),
      });
      const updated = makeBookingRecord({
        ma_phong: 5,
        gia_don_vi: 800000,
        tong_tien: 1600000,
      });

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce({ id: 21, trang_thai: 'pending' })
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce(null);
      prisma.phong.findFirst.mockResolvedValueOnce({
        id: 5,
        khach: 4,
        gia_tien: 800000,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 2,
        host_id: 3,
        trang_thai: 'approved',
      });
      prisma.datPhong.update.mockResolvedValueOnce(updated);

      const lockOrder: number[] = [];
      prisma.$queryRaw.mockImplementation((_strings, roomId: number) => {
        lockOrder.push(roomId);
        return Promise.resolve([{ id: roomId }]);
      });

      const res = await service.updateBookings(21, { ma_phong: 5 }, 7);

      expect(lockOrder).toEqual([5, 12]);
      expect(prisma.thanhToan.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            dat_phong_id: 21,
            trang_thai: 'PENDING',
          }),
          data: expect.objectContaining({ trang_thai: 'CANCELLED' }),
        }),
      );
      expect(res.item.tong_tien).toBe(1600000);
      expect(res.item.do_tuoi_tre_em).toEqual([4]);
    });

    it('serializes normalized guest breakdown consistently across all booking list/detail endpoints', async () => {
      const legacyRow = makeBookingRecord({
        so_luong_khach: 4,
        so_nguoi_lon: 1,
        so_tre_em: 0,
        so_thu_cung: 0,
        gia_don_vi: null,
        tong_tien: null,
        TreEmDatPhong: [],
      });

      prisma.datPhong.findMany.mockResolvedValue([legacyRow]);
      prisma.datPhong.count.mockResolvedValue(1);
      prisma.datPhong.findFirst.mockResolvedValue(legacyRow);

      const expectedFields = {
        so_nguoi_lon: 4,
        so_tre_em: 0,
        so_thu_cung: 0,
        so_luong_khach: 4,
        do_tuoi_tre_em: [],
        gia_don_vi: 500000,
        tong_tien: 1000000,
      };

      const adminList = await service.findAllBookings({});
      const myList = await service.getMyBookings(7, {});
      const hostList = await service.getHostBooking(3, {});
      const calendar = await service.getHostBookingCalendar(
        3,
        '2026-12-01',
        '2026-12-31',
      );
      const userOne = await service.findOneBookings(21, 7);
      const hostOne = await service.getHostBookingDetail(21, 3);
      const adminOne = await service.getAdminBookingDetail(21);

      for (const item of [
        adminList.items[0],
        myList.items[0],
        hostList.items[0],
        calendar.items[0],
        userOne.item,
        hostOne.item,
        adminOne.item,
      ]) {
        expect(item).toMatchObject({
          ...expectedFields,
          hold_expires_at: expect.any(Date),
          is_hold_expired: true,
        });
      }
    });

    it('rejects confirmBookingByHost when ended and acquires room lock on active paid pending booking', async () => {
      const paidFuturePending = makeBookingRecord({
        trang_thai: 'pending',
        ngay_den: new Date('2026-12-10T14:00:00.000Z'),
        ngay_di: new Date('2026-12-12T12:00:00.000Z'),
        ThanhToan: [{ trang_thai: 'PAID' }],
      });
      const confirmedFuture = makeBookingRecord({
        trang_thai: 'confirmed',
        ThanhToan: [{ trang_thai: 'PAID' }],
      });

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(paidFuturePending) // findBookingForHostOrThrow
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 }) // targetRef inside tx
        .mockResolvedValueOnce(paidFuturePending); // currentBooking inside tx
      prisma.phong.findFirst.mockResolvedValueOnce({
        id: 9,
        khach: 4,
        gia_tien: 500000,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 2,
        host_id: 3,
        trang_thai: 'approved',
      });
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(confirmedFuture);

      const confirmedRes = await service.confirmBookingByHost(21, 3);
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(confirmedRes.item.trang_thai).toBe('confirmed');

      const paidPastPending = makeBookingRecord({
        trang_thai: 'pending',
        ngay_den: new Date('2025-01-01T14:00:00.000Z'),
        ngay_di: new Date('2025-01-03T12:00:00.000Z'),
        ThanhToan: [{ trang_thai: 'PAID' }],
      });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(paidPastPending)
        .mockResolvedValueOnce({ id: 21, ma_phong: 9 })
        .mockResolvedValueOnce(paidPastPending);

      await expect(service.confirmBookingByHost(21, 3)).rejects.toThrow(
        'đã kết thúc',
      );
    });

    it('allows checkOutBookingByHost to complete overdue paid confirmed booking when host forgot check-in, and rejects before check-out or unpaid', async () => {
      const now = Date.now();
      const overdueConfirmedPaid = makeBookingRecord({
        id: 301,
        trang_thai: 'confirmed',
        ngay_den: new Date(now - 50 * 3_600_000),
        ngay_di: new Date(now - 2 * 3_600_000),
        ThanhToan: [{ trang_thai: 'PAID', so_tien: 1000000 }],
      });
      const completedResult = makeBookingRecord({
        id: 301,
        trang_thai: 'completed',
        check_in_thuc_te: null,
        check_out_thuc_te: new Date(now),
        ThanhToan: [{ trang_thai: 'PAID', so_tien: 1000000 }],
      });

      // 1. Quá ngay_di + PAID -> cho phép chốt hoàn thành bù (giữ check_in_thuc_te = null)
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(overdueConfirmedPaid) // findBookingForHostOrThrow
        .mockResolvedValueOnce({ id: 301, ma_phong: 9 }) // targetRef inside tx
        .mockResolvedValueOnce(overdueConfirmedPaid); // currentBooking inside tx
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(completedResult);

      const res = await service.checkOutBookingByHost(301, 3);
      expect(res.item.trang_thai).toBe('completed');
      expect(prisma.datPhong.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 301,
            trang_thai: 'confirmed',
            ngay_di: { lte: expect.any(Date) },
          }),
          data: expect.objectContaining({
            trang_thai: 'completed',
            check_out_thuc_te: expect.any(Date),
          }),
        }),
      );
      expect(notifications.create).toHaveBeenCalled();

      // 2. confirmed nhưng CHƯA quá ngay_di -> từ chối, yêu cầu nhận phòng trước
      const activeConfirmedPaid = makeBookingRecord({
        id: 302,
        trang_thai: 'confirmed',
        ngay_den: new Date(now - 2 * 3_600_000),
        ngay_di: new Date(now + 20 * 3_600_000),
        ThanhToan: [{ trang_thai: 'PAID', so_tien: 1000000 }],
      });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(activeConfirmedPaid)
        .mockResolvedValueOnce({ id: 302, ma_phong: 9 })
        .mockResolvedValueOnce(activeConfirmedPaid);

      await expect(service.checkOutBookingByHost(302, 3)).rejects.toThrow(
        'Vui lòng xác nhận nhận phòng trước khi trả phòng',
      );

      // 3. confirmed quá ngay_di nhưng CHƯA PAID -> từ chối
      const overdueUnpaid = makeBookingRecord({
        id: 303,
        trang_thai: 'confirmed',
        ngay_den: new Date(now - 50 * 3_600_000),
        ngay_di: new Date(now - 2 * 3_600_000),
        ThanhToan: [],
      });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(overdueUnpaid)
        .mockResolvedValueOnce({ id: 303, ma_phong: 9 })
        .mockResolvedValueOnce(overdueUnpaid);

      await expect(service.checkOutBookingByHost(303, 3)).rejects.toThrow(
        'chưa hoàn tất thanh toán',
      );
    });

    it('enforces 24h grace period deadline on markNoShowBookingByHost', async () => {
      const now = Date.now();
      const withinGraceConfirmed = makeBookingRecord({
        id: 304,
        trang_thai: 'confirmed',
        ngay_den: new Date(now - 30 * 3_600_000),
        ngay_di: new Date(now - 3 * 3_600_000),
      });
      const noShowResult = makeBookingRecord({
        id: 304,
        trang_thai: 'no_show',
      });

      prisma.datPhong.findFirst
        .mockResolvedValueOnce(withinGraceConfirmed)
        .mockResolvedValueOnce({ id: 304, ma_phong: 9 })
        .mockResolvedValueOnce(withinGraceConfirmed);
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });
      prisma.datPhong.findFirstOrThrow.mockResolvedValueOnce(noShowResult);

      const okRes = await service.markNoShowBookingByHost(304, 3);
      expect(okRes.item.trang_thai).toBe('no_show');

      const pastGraceConfirmed = makeBookingRecord({
        id: 305,
        trang_thai: 'confirmed',
        ngay_den: new Date(now - 72 * 3_600_000),
        ngay_di: new Date(now - 26 * 3_600_000),
      });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(pastGraceConfirmed)
        .mockResolvedValueOnce({ id: 305, ma_phong: 9 })
        .mockResolvedValueOnce(pastGraceConfirmed);

      await expect(service.markNoShowBookingByHost(305, 3)).rejects.toThrow(
        'Đã quá thời hạn đánh dấu khách không đến',
      );
    });

    it('getHostBookingCalendar filters by owned ma_phong and rejects unowned or invalid roomId', async () => {
      await expect(
        service.getHostBookingCalendar(3, '2026-11-01', '2026-11-30', 'abc'),
      ).rejects.toThrow('Mã phòng không hợp lệ');

      prisma.phong.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.getHostBookingCalendar(3, '2026-11-01', '2026-11-30', '99'),
      ).rejects.toThrow('Không tìm thấy phòng thuộc quyền quản lý của bạn');

      prisma.phong.findFirst.mockResolvedValueOnce({ id: 9 });
      prisma.datPhong.findMany.mockResolvedValueOnce([
        makeBookingRecord({ id: 401, ma_phong: 9, trang_thai: 'confirmed' }),
      ]);

      const res = await service.getHostBookingCalendar(
        3,
        '2026-11-01',
        '2026-11-30',
        '9',
      );
      expect(res.items).toHaveLength(1);
      expect(prisma.datPhong.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            ma_phong: 9,
            Phong: { host_id: 3 },
          }),
        }),
      );
    });
  });
});
