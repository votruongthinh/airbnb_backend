import { BadRequestException, UnauthorizedException } from '@nestjs/common';

jest.mock('src/common/constant/app.constant', () => ({
  MOCK_PAYMENT_EXPIRE_MINUTES: 15,
  VIETQR_CALLBACK_USERNAME: 'vqr-user',
  VIETQR_CALLBACK_PASSWORD: 'vqr-pass',
  VIETQR_CALLBACK_TOKEN_SECRET: 'vqr-test-secret',
}));

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

jest.mock('../notifications/notifications.service', () => ({
  NotificationsService: class NotificationsService {},
}));

import { PaymentsService } from './payments.service';

const makePayment = (overrides: Record<string, unknown> = {}) => ({
  id: 101,
  dat_phong_id: 12,
  ma_nguoi_dung: 7,
  so_tien: 1000000,
  phuong_thuc: 'MOCK_WALLET',
  order_id: 'MOCKPAY-12-TEST-AAAAAA',
  trans_id: null,
  trang_thai: 'PENDING',
  ghi_chu: 'Phiên Ví điện tử đang chờ xác nhận',
  paid_at: null,
  expired_at: new Date(Date.now() + 10 * 60 * 1000),
  createdAt: new Date('2026-11-14T09:00:00.000Z'),
  updatedAt: new Date('2026-11-14T09:00:00.000Z'),
  ...overrides,
});

const makeBooking = (overrides: Record<string, unknown> = {}) => ({
  id: 12,
  ma_nguoi_dat: 7,
  ngay_den: new Date('2026-12-01T14:00:00.000Z'),
  ngay_di: new Date('2026-12-03T12:00:00.000Z'),
  so_luong_khach: 2,
  trang_thai: 'pending',
  Phong: {
    id: 5,
    ten_phong: 'Studio Trung Tâm',
    gia_tien: 500000,
    host_id: 3,
    trang_thai: 'approved',
    isDeleted: false,
  },
  ThanhToan: [],
  ...overrides,
});

describe('PaymentsService (Mock Payment)', () => {
  // Test dùng ngày nhận phòng cố định (12/2026): chỉ cố định Date để không "hết hạn" theo ngày chạy; timer vẫn thật.
  beforeAll(() => {
    jest.useFakeTimers({
      now: new Date('2026-12-01T03:00:00.000Z'),
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
  });
  afterAll(() => {
    jest.useRealTimers();
  });

  let service: PaymentsService;
  let prisma: {
    datPhong: {
      findFirst: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    thanhToan: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
    };
    phong: {
      findFirst: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let notifications: {
    create: jest.Mock;
    notifyAdmins: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      datPhong: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      thanhToan: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
      phong: {
        findFirst: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    notifications = {
      create: jest.fn().mockResolvedValue(undefined),
      notifyAdmins: jest.fn().mockResolvedValue(undefined),
    };
    prisma.$transaction.mockImplementation((callback) => callback(prisma));

    service = new PaymentsService(prisma as never, notifications as never);
  });

  it('creates pending DatPhong and PENDING ThanhToan atomically during checkout', async () => {
    const bookingRow = makeBooking();
    const paymentRow = makePayment();
    prisma.phong.findFirst.mockResolvedValue({
      id: 5,
      khach: 4,
      gia_tien: 500000,
      ten_phong: 'Studio Trung Tâm',
      host_id: 3,
    });
    prisma.datPhong.findFirst.mockResolvedValueOnce(null);
    prisma.datPhong.create.mockResolvedValue(bookingRow);
    prisma.thanhToan.create.mockResolvedValue(paymentRow);

    const result = await service.checkoutBooking(
      {
        ma_phong: 5,
        ngay_den: '2026-12-01T14:00:00.000Z',
        ngay_di: '2026-12-03T12:00:00.000Z',
        so_luong_khach: 2,
        paymentMethod: 'MOCK_WALLET',
      },
      7,
    );

    expect(prisma.thanhToan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dat_phong_id: 12,
          ma_nguoi_dung: 7,
          so_tien: 1000000,
          phuong_thuc: 'MOCK_WALLET',
          trang_thai: 'PENDING',
        }),
      }),
    );
    expect(result.item.booking.tong_tien).toBe(1000000);
    expect(result.item.payment?.trang_thai).toBe('PENDING');
    expect(notifications.create).toHaveBeenCalledTimes(2);
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
  });

  it('rejects checkout when booking dates overlap an active booking', async () => {
    prisma.phong.findFirst.mockResolvedValue({
      id: 5,
      khach: 4,
      gia_tien: 500000,
      ten_phong: 'Studio Trung Tâm',
      host_id: 3,
    });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(null) // M3: khách chưa có đơn giữ chỗ trùng lựa chọn
      .mockResolvedValueOnce({ id: 88 });

    await expect(
      service.checkoutBooking(
        {
          ma_phong: 5,
          ngay_den: '2026-12-01T14:00:00.000Z',
          ngay_di: '2026-12-03T12:00:00.000Z',
          so_luong_khach: 2,
        },
        7,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.datPhong.create).not.toHaveBeenCalled();
  });

  it('confirms mock payment atomically, updates DatPhong to confirmed, and sends notifications', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const paidPayment = makePayment({
      id: 101,
      trang_thai: 'PAID',
      trans_id: 'MOCKTX-101-TEST-BBBBBB',
      paid_at: new Date(),
    });
    const pendingBooking = makeBooking({ ThanhToan: [pendingPayment] });
    const confirmedBooking = makeBooking({
      trang_thai: 'confirmed',
      ThanhToan: [paidPayment],
    });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 }) // expireOutdatedPendingPayments
      .mockResolvedValueOnce({ count: 1 }) // atomic PENDING -> PAID
      .mockResolvedValueOnce({ count: 0 }); // close other PENDING

    prisma.datPhong.findFirst
      .mockResolvedValueOnce(pendingBooking) // prepareBookingForPayment
      .mockResolvedValueOnce({ id: 12, trang_thai: 'pending' }) // tx re-check
      .mockResolvedValueOnce(null) // no overlap in tx
      .mockResolvedValueOnce(confirmedBooking); // refreshed response
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null); // no existing PAID
    prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });

    const result = await service.confirmMockPayment(
      12,
      { paymentId: 101, paymentMethod: 'MOCK_BANK' },
      7,
    );

    expect(prisma.thanhToan.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          id: 101,
          dat_phong_id: 12,
          isDeleted: false,
          trang_thai: 'PENDING',
        }),
        data: expect.objectContaining({
          trang_thai: 'PAID',
          phuong_thuc: 'MOCK_BANK',
        }),
      }),
    );
    expect(prisma.datPhong.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 12,
          isDeleted: false,
          trang_thai: 'pending',
        }),
        data: expect.objectContaining({ trang_thai: 'confirmed' }),
      }),
    );
    expect(notifications.create).toHaveBeenCalledTimes(2);
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(result.item.booking.trang_thai).toBe('confirmed');
    expect(result.item.payment?.trang_thai).toBe('PAID');
  });

  it('prevents duplicate PAID writes when conditional updateMany matches 0 rows', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const pendingBooking = makeBooking({ ThanhToan: [pendingPayment] });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(pendingBooking)
      .mockResolvedValueOnce({ id: 12, trang_thai: 'pending' })
      .mockResolvedValueOnce(null);
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.confirmMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow('đã được xử lý trước đó');
    expect(prisma.datPhong.updateMany).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('rejects confirmMockPayment when booking hold het_han_giu_cho has expired inside transaction', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const pendingBooking = makeBooking({ ThanhToan: [pendingPayment] });

    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(pendingBooking)
      .mockResolvedValueOnce({
        id: 12,
        ma_phong: 5,
        trang_thai: 'pending',
        het_han_giu_cho: new Date(Date.now() - 60_000),
      });
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.confirmMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow('hết hạn giữ chỗ');
    expect(prisma.datPhong.updateMany).not.toHaveBeenCalled();
  });

  it('returns idempotent success with alreadyConfirmed=true when booking is already confirmed and PAID', async () => {
    const paidPayment = makePayment({
      id: 101,
      phuong_thuc: 'MOCK_BANK',
      trang_thai: 'PAID',
      trans_id: 'MOCKTX-101-TEST-BBBBBB',
      paid_at: new Date(),
    });
    const paidBooking = makeBooking({
      trang_thai: 'confirmed',
      ThanhToan: [paidPayment],
    });
    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.thanhToan.findFirst.mockResolvedValueOnce({ id: 101 });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(paidBooking)
      .mockResolvedValueOnce({
        id: 12,
        ma_phong: 5,
        trang_thai: 'confirmed',
        Phong: paidBooking.Phong,
      })
      .mockResolvedValueOnce(paidBooking);

    const result = await service.confirmMockPayment(12, { paymentId: 101 }, 7);

    expect(result.item.alreadyConfirmed).toBe(true);
    expect(result.item.booking.trang_thai).toBe('confirmed');
    expect(result.item.payment?.trang_thai).toBe('PAID');
    expect(prisma.datPhong.update).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('returns idempotent success on concurrent second confirm after first request commits inside lock', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const paidPayment = makePayment({ id: 101, trang_thai: 'PAID' });
    const pendingBooking = makeBooking({ ThanhToan: [pendingPayment] });
    const confirmedBooking = makeBooking({
      trang_thai: 'confirmed',
      ThanhToan: [paidPayment],
    });

    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.thanhToan.findFirst.mockResolvedValueOnce({ id: 101 });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(pendingBooking)
      .mockResolvedValueOnce({
        id: 12,
        ma_phong: 5,
        trang_thai: 'confirmed',
        Phong: pendingBooking.Phong,
      })
      .mockResolvedValueOnce(confirmedBooking);

    const result = await service.confirmMockPayment(12, { paymentId: 101 }, 7);

    expect(result.item.alreadyConfirmed).toBe(true);
    expect(prisma.datPhong.update).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it('rejects confirm when booking is cancelled or not pending without PAID record', async () => {
    const cancelledBooking = makeBooking({
      trang_thai: 'cancelled',
      ThanhToan: [],
    });
    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst.mockResolvedValueOnce(cancelledBooking);

    await expect(service.confirmMockPayment(12, {}, 7)).rejects.toThrow(
      'Đơn đặt phòng không còn ở trạng thái chờ thanh toán',
    );
  });

  it('rejects confirm when pending payment session is expired', async () => {
    const expiredPayment = makePayment({
      id: 101,
      trang_thai: 'PENDING',
      expired_at: new Date(Date.now() - 60_000),
    });
    const booking = makeBooking({ ThanhToan: [expiredPayment] });

    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst.mockResolvedValueOnce(booking);

    await expect(
      service.confirmMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow('hết hạn');
  });

  it('marks payment as FAILED while keeping booking pending inside locked transaction', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const failedPayment = makePayment({
      id: 101,
      trang_thai: 'FAILED',
      ghi_chu: 'Số dư không đủ',
    });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 }) // expire check
      .mockResolvedValueOnce({ count: 1 }); // PENDING -> FAILED
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null); // no existing PAID
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [pendingPayment] }))
      .mockResolvedValueOnce({ id: 12, ma_phong: 5, trang_thai: 'pending' })
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [failedPayment] }));

    const result = await service.failMockPayment(
      12,
      { paymentId: 101, reason: 'Số dư không đủ' },
      7,
    );

    expect(result.item.booking.trang_thai).toBe('pending');
    expect(result.item.payment?.trang_thai).toBe('FAILED');
    expect(prisma.datPhong.update).not.toHaveBeenCalled();
  });

  it('rejects failMockPayment if a PAID record appeared concurrently inside transaction', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [pendingPayment] }))
      .mockResolvedValueOnce({ id: 12, ma_phong: 5, trang_thai: 'pending' });
    prisma.thanhToan.findFirst.mockResolvedValueOnce({ id: 99 }); // concurrent PAID

    await expect(
      service.failMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow('đã được thanh toán');
    expect(prisma.thanhToan.updateMany).toHaveBeenCalledTimes(1);
  });

  it('creates a new PENDING session on retry and cancels older PENDING rows', async () => {
    const failedPayment = makePayment({ id: 101, trang_thai: 'FAILED' });
    const newPending = makePayment({
      id: 102,
      phuong_thuc: 'MOCK_WALLET',
      order_id: 'MOCKPAY-12-NEW-CCCCCC',
      trang_thai: 'PENDING',
    });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 }) // expire check
      .mockResolvedValueOnce({ count: 0 }); // close stale PENDING
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null); // no existing PAID
    prisma.thanhToan.create.mockResolvedValueOnce(newPending);
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [failedPayment] }))
      .mockResolvedValueOnce({
        id: 12,
        trang_thai: 'pending',
        gia_don_vi: 500000,
        tong_tien: 1000000,
      }) // tx re-check
      .mockResolvedValueOnce(null) // no overlap booking holding the room
      .mockResolvedValueOnce(
        makeBooking({ ThanhToan: [newPending, failedPayment] }),
      );

    const result = await service.retryMockPayment(
      12,
      { paymentMethod: 'MOCK_WALLET' },
      7,
    );

    expect(prisma.thanhToan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          dat_phong_id: 12,
          phuong_thuc: 'MOCK_WALLET',
          trang_thai: 'PENDING',
          so_tien: 1000000,
        }),
      }),
    );
    expect(result.item.payment?.id).toBe(102);
    expect(result.item.booking.trang_thai).toBe('pending');
  });

  it('cancels active PENDING session atomically without cancelling the booking itself', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const cancelledPayment = makePayment({
      id: 101,
      trang_thai: 'CANCELLED',
      ghi_chu: 'Người dùng đã hủy phiên thanh toán',
    });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null); // no existing PAID
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [pendingPayment] }))
      .mockResolvedValueOnce({ id: 12, ma_phong: 5, trang_thai: 'pending' })
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [cancelledPayment] }));

    const result = await service.cancelBookingPayment(12, 7);

    expect(result.item.booking.trang_thai).toBe('pending');
    expect(result.item.booking.is_hold_expired).toBe(true);
    expect(result.item.payment?.trang_thai).toBe('CANCELLED');
  });

  it('rejects cancelBookingPayment when booking became PAID inside locked transaction', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [pendingPayment] }))
      .mockResolvedValueOnce({ id: 12, ma_phong: 5, trang_thai: 'confirmed' });

    await expect(service.cancelBookingPayment(12, 7)).rejects.toThrow(
      'đã được thanh toán',
    );
    expect(prisma.thanhToan.updateMany).not.toHaveBeenCalled();
  });

  it('rejects checkout for check-in dates in the past', async () => {
    await expect(
      service.checkoutBooking(
        {
          ma_phong: 5,
          ngay_den: '2020-01-01T14:00:00.000Z',
          ngay_di: '2020-01-03T12:00:00.000Z',
          so_luong_khach: 2,
        },
        7,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.datPhong.create).not.toHaveBeenCalled();
  });

  it('rejects retry when another active booking already holds the room dates', async () => {
    const failedPayment = makePayment({ id: 101, trang_thai: 'FAILED' });
    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(makeBooking({ ThanhToan: [failedPayment] }))
      .mockResolvedValueOnce({ id: 12, trang_thai: 'pending' })
      .mockResolvedValueOnce({ id: 999 });

    await expect(
      service.retryMockPayment(12, { paymentMethod: 'MOCK_WALLET' }, 7),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.thanhToan.create).not.toHaveBeenCalled();
  });

  it('persists guest breakdown, child ages, pets and price snapshot during checkoutBooking', async () => {
    const pendingPayment = makePayment({ id: 201, so_tien: 1500000 });
    prisma.phong.findFirst.mockResolvedValueOnce({
      id: 5,
      khach: 4,
      cho_phep_thu_cung: true,
      so_thu_cung_toi_da: 2,
      gia_tien: 750000,
      ten_phong: 'Villa Cho Thu Cung',
      host_id: 3,
    });
    prisma.datPhong.findFirst.mockResolvedValueOnce(null);
    prisma.datPhong.create.mockResolvedValueOnce(
      makeBooking({
        so_luong_khach: 3,
        so_nguoi_lon: 2,
        so_tre_em: 1,
        so_thu_cung: 1,
        gia_don_vi: 750000,
        tong_tien: 1500000,
        TreEmDatPhong: [{ id: 1, tuoi: 0 }],
        Phong: {
          id: 5,
          ten_phong: 'Villa Cho Thu Cung',
          gia_tien: 750000,
          host_id: 3,
          trang_thai: 'approved',
          isDeleted: false,
          cho_phep_thu_cung: true,
          so_thu_cung_toi_da: 2,
        },
        ThanhToan: [pendingPayment],
      }),
    );
    prisma.thanhToan.create.mockResolvedValueOnce(pendingPayment);

    const result = await service.checkoutBooking(
      {
        ma_phong: 5,
        ngay_den: '2026-12-01T14:00:00.000Z',
        ngay_di: '2026-12-03T12:00:00.000Z',
        so_nguoi_lon: 2,
        so_tre_em: 1,
        do_tuoi_tre_em: [0],
        so_thu_cung: 1,
      },
      7,
    );

    expect(prisma.datPhong.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          so_luong_khach: 3,
          so_nguoi_lon: 2,
          so_tre_em: 1,
          so_thu_cung: 1,
          gia_don_vi: 750000,
          tong_tien: 1500000,
          TreEmDatPhong: { create: [{ tuoi: 0 }] },
        }),
      }),
    );
    expect(result.item.booking.do_tuoi_tre_em).toEqual([0]);
    expect(result.item.booking.so_thu_cung).toBe(1);
  });

  it('rejects confirmMockPayment when another booking overlaps inside transaction', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const pendingBooking = makeBooking({ ThanhToan: [pendingPayment] });

    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(pendingBooking)
      .mockResolvedValueOnce({ id: 12, trang_thai: 'pending' })
      .mockResolvedValueOnce({ id: 777 }); // overlapBooking

    await expect(
      service.confirmMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.datPhong.update).not.toHaveBeenCalled();
  });

  it('rejects payment preparation and confirmation when room host has been revoked or deleted', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const revokedHostBooking = makeBooking({
      ThanhToan: [pendingPayment],
      Phong: {
        id: 5,
        ten_phong: 'Studio Trung Tâm',
        gia_tien: 500000,
        host_id: 3,
        trang_thai: 'approved',
        isDeleted: false,
        NguoiDung: { id: 3, isDeleted: false, roleId: 2 },
      },
    });

    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst.mockResolvedValueOnce(revokedHostBooking);

    await expect(
      service.confirmMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow('không còn khả dụng');
  });

  it('acquires room lock before reading currentBooking in confirmMockPayment and validates locked price & host', async () => {
    const callOrder: string[] = [];
    const txClient = {
      $queryRaw: jest.fn(() => {
        callOrder.push('lockRoom');
        return Promise.resolve([{ id: 5 }]);
      }),
      datPhong: {
        findFirst: jest.fn(() => {
          callOrder.push('findCurrentOrOverlap');
          if (txClient.datPhong.findFirst.mock.calls.length === 1) {
            return Promise.resolve({
              id: 12,
              ma_phong: 5,
              ma_nguoi_dat: 7,
              ngay_den: new Date('2026-12-01T14:00:00.000Z'),
              ngay_di: new Date('2026-12-03T12:00:00.000Z'),
              trang_thai: 'pending',
              Phong: {
                id: 5,
                ten_phong: 'Studio Đổi Giá',
                gia_tien: 650000, // host raised price before tx lock
                host_id: 3,
                trang_thai: 'approved',
                isDeleted: false,
                NguoiDung: { id: 3, isDeleted: false, roleId: 3 },
              },
            });
          }
          return Promise.resolve(null);
        }),
        update: jest.fn(),
      },
      thanhToan: {
        findFirst: jest.fn(),
        updateMany: jest.fn(),
      },
    };

    const pendingPayment = makePayment({ id: 101, so_tien: 1000000 });
    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst.mockResolvedValueOnce(
      makeBooking({ ThanhToan: [pendingPayment] }),
    );
    prisma.$transaction.mockImplementationOnce((cb) => cb(txClient));

    await expect(
      service.confirmMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow('không khớp giá phòng hiện tại');
    expect(callOrder[0]).toBe('lockRoom');
    expect(callOrder[1]).toBe('findCurrentOrOverlap');
  });

  it('preserves historical gia_don_vi and tong_tien snapshot inside retryMockPayment when room price changed later', async () => {
    const failedPayment = makePayment({ id: 101, trang_thai: 'FAILED' });
    const newPending = makePayment({
      id: 102,
      so_tien: 1000000,
      trang_thai: 'PENDING',
    });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
    prisma.thanhToan.create.mockResolvedValueOnce(newPending);

    prisma.datPhong.findFirst
      .mockResolvedValueOnce(
        makeBooking({
          gia_don_vi: 500000,
          tong_tien: 1000000,
          Phong: {
            id: 5,
            ten_phong: 'Studio Trung Tâm',
            gia_tien: 700000,
            host_id: 3,
            trang_thai: 'approved',
            isDeleted: false,
            NguoiDung: { id: 3, isDeleted: false, roleId: 3 },
          },
          ThanhToan: [failedPayment],
        }),
      )
      .mockResolvedValueOnce({
        id: 12,
        ma_phong: 5,
        ngay_den: new Date('2026-12-01T14:00:00.000Z'),
        ngay_di: new Date('2026-12-03T12:00:00.000Z'),
        gia_don_vi: 500000,
        tong_tien: 1000000,
        het_han_giu_cho: new Date(Date.now() + 10 * 60_000),
        trang_thai: 'pending',
        Phong: {
          id: 5,
          ten_phong: 'Studio Trung Tâm',
          gia_tien: 700000,
          host_id: 3,
          trang_thai: 'approved',
          isDeleted: false,
          NguoiDung: { id: 3, isDeleted: false, roleId: 3 },
        },
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        makeBooking({
          gia_don_vi: 500000,
          tong_tien: 1000000,
          ThanhToan: [newPending, failedPayment],
        }),
      );

    const result = await service.retryMockPayment(
      12,
      { paymentMethod: 'MOCK_WALLET' },
      7,
    );

    expect(prisma.datPhong.update).not.toHaveBeenCalled();
    expect(prisma.thanhToan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          so_tien: 1000000,
        }),
      }),
    );
    expect(result.item.booking.gia_don_vi).toBe(500000);
    expect(result.item.booking.tong_tien).toBe(1000000);
  });

  describe('BK-H1: đơn được giảm giá 100% (tong_tien = 0)', () => {
    const freeRoom = {
      id: 5,
      ten_phong: 'Studio Trung Tâm',
      gia_tien: 500000,
      host_id: 3,
      trang_thai: 'approved',
      isDeleted: false,
      NguoiDung: { id: 3, isDeleted: false, roleId: 3 },
    };

    it('xác nhận được đơn 0đ thay vì báo "số tiền không khớp"', async () => {
      const pendingPayment = makePayment({ id: 101, so_tien: 0 });
      const freeBooking = makeBooking({
        gia_don_vi: 500000,
        tam_tinh: 1000000,
        tong_giam_gia: 1000000,
        tong_tien: 0,
        Phong: freeRoom,
        ThanhToan: [pendingPayment],
      });
      prisma.thanhToan.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(freeBooking)
        .mockResolvedValueOnce({ id: 12, trang_thai: 'pending' })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          makeBooking({
            trang_thai: 'confirmed',
            tong_tien: 0,
            ThanhToan: [
              makePayment({ id: 101, so_tien: 0, trang_thai: 'PAID' }),
            ],
          }),
        );
      prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
      prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await service.confirmMockPayment(
        12,
        { paymentId: 101 },
        7,
      );

      expect(result.item.booking.trang_thai).toBe('confirmed');
      expect(prisma.datPhong.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ trang_thai: 'confirmed' }),
        }),
      );
    });

    it('retry giữ nguyên tong_tien = 0, không ghi đè bằng giá gốc', async () => {
      const failedPayment = makePayment({
        id: 101,
        so_tien: 0,
        trang_thai: 'FAILED',
      });
      const newPending = makePayment({ id: 102, so_tien: 0 });
      prisma.thanhToan.updateMany
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 0 });
      prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
      prisma.thanhToan.create.mockResolvedValueOnce(newPending);
      const snapshot = { gia_don_vi: 500000, tam_tinh: 1000000, tong_tien: 0 };
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(
          makeBooking({
            ...snapshot,
            Phong: freeRoom,
            ThanhToan: [failedPayment],
          }),
        )
        .mockResolvedValueOnce({
          id: 12,
          ma_phong: 5,
          ngay_den: new Date('2026-12-01T14:00:00.000Z'),
          ngay_di: new Date('2026-12-03T12:00:00.000Z'),
          ...snapshot,
          het_han_giu_cho: new Date(Date.now() + 10 * 60_000),
          trang_thai: 'pending',
          Phong: freeRoom,
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          makeBooking({ ...snapshot, ThanhToan: [newPending, failedPayment] }),
        );

      await service.retryMockPayment(12, { paymentMethod: 'MOCK_WALLET' }, 7);

      expect(prisma.datPhong.update).not.toHaveBeenCalled();
      expect(prisma.thanhToan.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ so_tien: 0 }),
        }),
      );
    });

    it('checkout có VIP giảm 100% thì tự xác nhận ngay, không bắt khách chuyển khoản 0đ', async () => {
      const vipService = {
        getActiveVipDiscountForUser: jest.fn().mockResolvedValue({
          id: 1,
          ma_hang: 'DIAMOND',
          ten_hang: 'Kim cương',
          thu_tu_cap: 5,
          ty_le_giam_gia: 100,
        }),
      };
      service = new PaymentsService(
        prisma as never,
        notifications as never,
        vipService as never,
      );
      prisma.phong.findFirst.mockResolvedValue({
        id: 5,
        khach: 4,
        gia_tien: 500000,
        ten_phong: 'Studio Trung Tâm',
        host_id: 3,
      });
      prisma.datPhong.findFirst.mockResolvedValueOnce(null);
      prisma.datPhong.create.mockResolvedValue(makeBooking({ tong_tien: 0 }));
      prisma.thanhToan.create.mockResolvedValue(makePayment({ so_tien: 0 }));
      const confirmSpy = jest
        .spyOn(service, 'confirmMockPayment')
        .mockResolvedValue({ message: 'ok', item: {} } as never);

      await service.checkoutBooking(
        {
          ma_phong: 5,
          ngay_den: '2026-12-01T14:00:00.000Z',
          ngay_di: '2026-12-03T12:00:00.000Z',
          so_luong_khach: 2,
          paymentMethod: 'MOCK_BANK',
        },
        7,
      );

      expect(prisma.thanhToan.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ so_tien: 0 }),
        }),
      );
      expect(confirmSpy).toHaveBeenCalledWith(12, { paymentId: 101 }, 7);
    });
  });

  it('uses lockedAmount for new ThanhToan row in retryMockPayment when booking lacks snapshot and room price changed before lock', async () => {
    const failedPayment = makePayment({ id: 101, trang_thai: 'FAILED' });
    const newPending = makePayment({
      id: 102,
      so_tien: 1400000,
      trang_thai: 'PENDING',
    });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
    prisma.thanhToan.create.mockResolvedValueOnce(newPending);

    prisma.datPhong.findFirst
      .mockResolvedValueOnce(
        makeBooking({
          gia_don_vi: null,
          tong_tien: null,
          Phong: {
            id: 5,
            ten_phong: 'Studio Trung Tâm',
            gia_tien: 500000,
            host_id: 3,
            trang_thai: 'approved',
            isDeleted: false,
            NguoiDung: { id: 3, isDeleted: false, roleId: 3 },
          },
          ThanhToan: [failedPayment],
        }),
      )
      .mockResolvedValueOnce({
        id: 12,
        ma_phong: 5,
        ngay_den: new Date('2026-12-01T14:00:00.000Z'),
        ngay_di: new Date('2026-12-03T12:00:00.000Z'),
        gia_don_vi: null,
        tong_tien: null,
        trang_thai: 'pending',
        Phong: {
          id: 5,
          ten_phong: 'Studio Trung Tâm',
          gia_tien: 700000,
          host_id: 3,
          trang_thai: 'approved',
          isDeleted: false,
          NguoiDung: { id: 3, isDeleted: false, roleId: 3 },
        },
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        makeBooking({
          gia_don_vi: 700000,
          tong_tien: 1400000,
          ThanhToan: [newPending, failedPayment],
        }),
      );

    await service.retryMockPayment(12, { paymentMethod: 'MOCK_WALLET' }, 7);

    expect(prisma.datPhong.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 12 },
        data: expect.objectContaining({
          gia_don_vi: 700000,
          tong_tien: 1400000,
        }),
      }),
    );
    expect(prisma.thanhToan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          so_tien: 1400000,
        }),
      }),
    );
  });

  it('rejects confirmMockPayment when booking check-out time has already passed', async () => {
    const pendingPayment = makePayment({ id: 101, trang_thai: 'PENDING' });
    const pastCheckoutBooking = makeBooking({
      ngay_den: new Date('2025-01-01T14:00:00.000Z'),
      ngay_di: new Date('2025-01-03T12:00:00.000Z'),
      ThanhToan: [pendingPayment],
    });

    prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.datPhong.findFirst.mockResolvedValueOnce(pastCheckoutBooking);

    await expect(
      service.confirmMockPayment(12, { paymentId: 101 }, 7),
    ).rejects.toThrow('Thời gian lưu trú của đơn đặt phòng đã qua');
  });

  it('findAllPaymentsAdmin filters by status, search keyword, and numeric IDs with pagination', async () => {
    const sample = [
      makePayment({
        id: 202,
        dat_phong_id: 45,
        trang_thai: 'PAID',
        order_id: 'MOCKPAY-45',
      }),
    ];
    prisma.thanhToan.findMany.mockResolvedValueOnce(sample);
    prisma.thanhToan.count.mockResolvedValueOnce(1);

    const result = await service.findAllPaymentsAdmin({
      page: '2',
      pageSize: '5',
      trang_thai: 'paid',
      search: '45',
    });

    expect(result.items).toHaveLength(1);
    expect(result.totalItem).toBe(1);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(5);
    expect(prisma.thanhToan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 5,
        take: 5,
        where: expect.objectContaining({
          isDeleted: false,
          trang_thai: 'PAID',
          OR: expect.arrayContaining([
            { order_id: { contains: '45' } },
            { id: 45 },
            { dat_phong_id: 45 },
          ]),
        }),
      }),
    );
  });

  it('cancels expired pending booking and pending payments on retryMockPayment after 15-minute hold', async () => {
    const expiredBookingCreatedAt = new Date(Date.now() - 20 * 60 * 1000);
    const failedPayment = makePayment({ id: 101, trang_thai: 'FAILED' });
    const expiredBooking = makeBooking({
      createdAt: expiredBookingCreatedAt,
      ThanhToan: [failedPayment],
    });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 }) // expireOutdatedPendingPayments
      .mockResolvedValueOnce({ count: 1 }); // cancel remaining PENDING inside tx
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(expiredBooking)
      .mockResolvedValueOnce({
        id: 12,
        ma_phong: 5,
        ngay_den: new Date('2026-12-01T14:00:00.000Z'),
        ngay_di: new Date('2026-12-03T12:00:00.000Z'),
        gia_don_vi: 500000,
        tong_tien: 1000000,
        het_han_giu_cho: null,
        trang_thai: 'pending',
        createdAt: expiredBookingCreatedAt,
        Phong: expiredBooking.Phong,
      });
    prisma.datPhong.updateMany.mockResolvedValueOnce({ count: 1 });

    await expect(
      service.retryMockPayment(12, { paymentMethod: 'MOCK_WALLET' }, 7),
    ).rejects.toThrow('Đã hết thời gian giữ chỗ, vui lòng đặt lại');

    expect(prisma.datPhong.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 12,
          isDeleted: false,
          trang_thai: 'pending',
        }),
        data: expect.objectContaining({ trang_thai: 'expired' }),
      }),
    );
    expect(prisma.thanhToan.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: expect.objectContaining({
          dat_phong_id: 12,
          isDeleted: false,
          trang_thai: 'PENDING',
        }),
        data: expect.objectContaining({
          trang_thai: 'CANCELLED',
          ghi_chu: 'Phiên thanh toán đã hết hạn giữ chỗ',
        }),
      }),
    );
    expect(prisma.thanhToan.create).not.toHaveBeenCalled();
  });

  it('caps new PENDING payment expired_at within 15-minute hold from booking.createdAt on valid retry', async () => {
    const createdAt = new Date(Date.now() - 5 * 60 * 1000);
    const failedPayment = makePayment({ id: 101, trang_thai: 'FAILED' });
    const bookingWithCreatedAt = makeBooking({
      createdAt,
      ThanhToan: [failedPayment],
    });
    const newPending = makePayment({ id: 102, trang_thai: 'PENDING' });

    prisma.thanhToan.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
    prisma.thanhToan.create.mockResolvedValueOnce(newPending);
    prisma.datPhong.findFirst
      .mockResolvedValueOnce(bookingWithCreatedAt)
      .mockResolvedValueOnce({
        id: 12,
        ma_phong: 5,
        ngay_den: new Date('2026-12-01T14:00:00.000Z'),
        ngay_di: new Date('2026-12-03T12:00:00.000Z'),
        gia_don_vi: 500000,
        tong_tien: 1000000,
        het_han_giu_cho: null,
        trang_thai: 'pending',
        createdAt,
        Phong: bookingWithCreatedAt.Phong,
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(
        makeBooking({
          createdAt,
          ThanhToan: [newPending, failedPayment],
        }),
      );

    await service.retryMockPayment(12, { paymentMethod: 'MOCK_WALLET' }, 7);

    const createCall = prisma.thanhToan.create.mock.calls[0][0];
    const expectedMaxDeadline = createdAt.getTime() + 15 * 60 * 1000;
    expect(createCall.data.expired_at.getTime()).toBeLessThanOrEqual(
      expectedMaxDeadline + 1000,
    );
  });

  it('includes VietQR transfer content, QR URL, and note only for MOCK_BANK across checkout, get, retry, and confirm', async () => {
    const prevBank = process.env.VIETQR_BANK_ID;
    const prevAcc = process.env.VIETQR_ACCOUNT_NO;
    const prevName = process.env.VIETQR_ACCOUNT_NAME;
    process.env.VIETQR_BANK_ID = 'MB';
    process.env.VIETQR_ACCOUNT_NO = '0123456789';
    process.env.VIETQR_ACCOUNT_NAME = 'STAYLY HOTEL';

    try {
      const bankPayment = makePayment({
        id: 301,
        dat_phong_id: 12,
        so_tien: 1000000,
        phuong_thuc: 'MOCK_BANK',
        ghi_chu: 'Chuyển khoản STAYLY DP12',
      });
      const bankBooking = makeBooking({
        id: 12,
        createdAt: new Date(),
        ThanhToan: [bankPayment],
      });

      prisma.phong.findFirst.mockResolvedValueOnce({
        id: 5,
        khach: 4,
        gia_tien: 500000,
        ten_phong: 'Studio Trung Tâm',
        host_id: 3,
      });
      prisma.datPhong.findFirst.mockResolvedValueOnce(null);
      prisma.datPhong.create.mockResolvedValueOnce(bankBooking);
      prisma.thanhToan.create.mockResolvedValueOnce(bankPayment);

      const checkoutRes = await service.checkoutBooking(
        {
          ma_phong: 5,
          ngay_den: '2026-12-01T14:00:00.000Z',
          ngay_di: '2026-12-03T12:00:00.000Z',
          so_luong_khach: 2,
          paymentMethod: 'MOCK_BANK',
        },
        7,
      );

      expect(prisma.thanhToan.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phuong_thuc: 'MOCK_BANK',
            ghi_chu: 'Chuyển khoản STAYLY DP12',
          }),
        }),
      );
      expect(checkoutRes.item.payment?.noi_dung_chuyen_khoan).toBe(
        'STAYLY DP12',
      );
      expect(checkoutRes.item.payment?.qr_code_url).toBe(
        'https://img.vietqr.io/image/MB-0123456789-compact2.svg?amount=1000000&addInfo=STAYLY%20DP12&accountName=STAYLY%20HOTEL',
      );

      prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.datPhong.findFirst.mockResolvedValueOnce(bankBooking);
      const getRes = await service.getBookingPayment(12, 7);
      expect(
        (getRes.item.payment as { noi_dung_chuyen_khoan?: string })
          ?.noi_dung_chuyen_khoan,
      ).toBe('STAYLY DP12');
      expect(
        (getRes.item.payment as { qr_code_url?: string | null })?.qr_code_url,
      ).toContain('amount=1000000');

      const walletBooking = makeBooking({
        id: 12,
        ThanhToan: [makePayment({ id: 302, phuong_thuc: 'MOCK_WALLET' })],
      });
      prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 0 });
      prisma.datPhong.findFirst.mockResolvedValueOnce(walletBooking);
      const walletRes = await service.getBookingPayment(12, 7);
      expect(walletRes.item.payment).not.toHaveProperty(
        'noi_dung_chuyen_khoan',
      );
      expect(walletRes.item.payment).not.toHaveProperty('qr_code_url');
    } finally {
      if (prevBank === undefined) delete process.env.VIETQR_BANK_ID;
      else process.env.VIETQR_BANK_ID = prevBank;
      if (prevAcc === undefined) delete process.env.VIETQR_ACCOUNT_NO;
      else process.env.VIETQR_ACCOUNT_NO = prevAcc;
      if (prevName === undefined) delete process.env.VIETQR_ACCOUNT_NAME;
      else process.env.VIETQR_ACCOUNT_NAME = prevName;
    }
  });

  it('M3: cùng khách bấm lại (mạng chậm) nhận lại chính đơn đang giữ chỗ; khách khác vẫn bị chặn', async () => {
    const storedBookings: Array<{
      id: number;
      ma_phong: number;
      ma_nguoi_dat: number;
      ngay_den: Date;
      ngay_di: Date;
      trang_thai: string;
      isDeleted: boolean;
      createdAt: Date;
    }> = [];
    let txLock: Promise<unknown> = Promise.resolve();
    const lockOrder: string[] = [];

    const txClient = {
      $queryRaw: jest.fn(async () => {
        lockOrder.push('lockRoom');
        return [{ id: 5 }];
      }),
      phong: {
        findFirst: jest.fn().mockResolvedValue({
          id: 5,
          khach: 4,
          cho_phep_thu_cung: false,
          so_thu_cung_toi_da: 0,
          gia_tien: 500000,
          ten_phong: 'Studio Trung Tâm',
          host_id: 3,
        }),
      },
      datPhong: {
        findFirst: jest.fn(
          async (args: {
            where: { ma_phong: number; ma_nguoi_dat?: number };
          }) => {
            await Promise.resolve();
            const hit = storedBookings.find(
              (b) =>
                b.ma_phong === args.where.ma_phong &&
                (args.where.ma_nguoi_dat === undefined ||
                  b.ma_nguoi_dat === args.where.ma_nguoi_dat) &&
                !b.isDeleted &&
                b.trang_thai === 'pending',
            );
            return hit
              ? makeBooking({
                  id: hit.id,
                  ma_nguoi_dat: hit.ma_nguoi_dat,
                  ThanhToan: [makePayment({ id: 901, dat_phong_id: hit.id })],
                })
              : null;
          },
        ),
        create: jest.fn(async (args: { data: Record<string, unknown> }) => {
          await Promise.resolve();
          const created = makeBooking({
            id: 501 + storedBookings.length,
            ma_phong: args.data.ma_phong,
            ma_nguoi_dat: args.data.ma_nguoi_dat,
            ngay_den: args.data.ngay_den,
            ngay_di: args.data.ngay_di,
            trang_thai: 'pending',
            createdAt: new Date(),
          });
          storedBookings.push({
            id: created.id,
            ma_phong: 5,
            ma_nguoi_dat: 7,
            ngay_den: created.ngay_den,
            ngay_di: created.ngay_di,
            trang_thai: 'pending',
            isDeleted: false,
            createdAt: new Date(),
          });
          return created;
        }),
      },
      thanhToan: {
        create: jest.fn(async () =>
          makePayment({ id: 901, dat_phong_id: 501 }),
        ),
      },
    };

    prisma.$transaction.mockImplementation(
      (cb: (tx: unknown) => Promise<unknown>) => {
        const next = txLock.then(
          () => cb(txClient),
          () => cb(txClient),
        );
        txLock = next.catch(() => undefined);
        return next;
      },
    );

    const payload = {
      ma_phong: 5,
      ngay_den: '2026-12-10T14:00:00.000Z',
      ngay_di: '2026-12-12T12:00:00.000Z',
      so_luong_khach: 2,
      paymentMethod: 'MOCK_WALLET' as const,
    };

    const [firstResult, secondResult] = await Promise.allSettled([
      service.checkoutBooking(payload, 7),
      service.checkoutBooking(payload, 7),
    ]);

    expect(firstResult.status).toBe('fulfilled');
    expect(secondResult.status).toBe('fulfilled');
    if (
      firstResult.status === 'fulfilled' &&
      secondResult.status === 'fulfilled'
    ) {
      expect(secondResult.value.item?.booking.id).toBe(
        firstResult.value.item?.booking.id,
      );
    }

    // Chỉ một đơn, một phiên thanh toán; cả 2 lần đều chạy dưới khóa phòng.
    expect(storedBookings).toHaveLength(1);
    expect(txClient.datPhong.create).toHaveBeenCalledTimes(1);
    expect(txClient.thanhToan.create).toHaveBeenCalledTimes(1);
    expect(lockOrder).toEqual(['lockRoom', 'lockRoom']);

    // Khách khác cùng phòng, cùng ngày: vẫn bị chặn, không lộ phiên của khách 7.
    await expect(service.checkoutBooking(payload, 8)).rejects.toThrow(
      'Phòng đã được đặt trong khoảng thời gian này',
    );
    expect(storedBookings).toHaveLength(1);
  });

  describe('hotel room type: only one unpaid hold at a time', () => {
    const hotelRoom = {
      id: 22,
      khach: 2,
      cho_phep_thu_cung: false,
      so_thu_cung_toi_da: 0,
      gia_tien: 1000000,
      phu_thu_tre_em: 0,
      phu_thu_thu_cung: 0,
      ten_phong: 'Khách sạn Test',
      host_id: 3,
      loai_hinh_id: 4,
      vi_tri_Id: 1,
      LoaiHinhKinhDoanh: { id: 4, ho_tro_loai_phong: true },
    };
    const deluxe = {
      id: 7,
      ma_phong: 22,
      ten_loai_phong: 'Deluxe',
      so_khach_toi_da: 2,
      so_luong_phong: 3,
      gia_tien: 1000000,
      phu_thu_tre_em: 0,
      phu_thu_thu_cung: 0,
      cho_phep_thu_cung: false,
      so_thu_cung_toi_da: 0,
    };
    const payload = {
      ma_phong: 22,
      loai_phong_id: 7,
      so_luong_phong_dat: 1,
      ngay_den: '2026-12-10T07:00:00.000Z',
      ngay_di: '2026-12-11T05:00:00.000Z',
      so_nguoi_lon: 2,
    };
    let hotelTx: Record<string, unknown> & {
      datPhong: Record<string, jest.Mock>;
    };

    beforeEach(() => {
      hotelTx = {
        ...prisma,
        datPhong: {
          ...prisma.datPhong,
          findMany: jest.fn().mockResolvedValue([]),
        },
        loaiPhong: { findFirst: jest.fn().mockResolvedValue(deluxe) },
      };
      prisma.$transaction.mockImplementation((callback) => callback(hotelTx));
      prisma.phong.findFirst.mockResolvedValue(hotelRoom);
    });

    it('rejects checkout while another guest holds the same room type even if rooms remain', async () => {
      hotelTx.datPhong.findFirst
        .mockResolvedValueOnce(null) // M3: khách chưa có đơn giữ chỗ trùng lựa chọn
        .mockResolvedValueOnce({ id: 90 });

      await expect(service.checkoutBooking(payload, 7)).rejects.toThrow(
        'Hạng phòng "Deluxe" đang có khách khác giữ chỗ chờ thanh toán',
      );
      expect(hotelTx.datPhong.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            loai_phong_id: 7,
            trang_thai: 'pending',
          }),
        }),
      );
      expect(hotelTx.datPhong.create).not.toHaveBeenCalled();
    });

    it('allows checkout when the only overlapping booking is already paid and rooms remain', async () => {
      hotelTx.datPhong.findMany.mockResolvedValueOnce([
        {
          ngay_den: new Date(payload.ngay_den),
          ngay_di: new Date(payload.ngay_di),
          so_luong_phong_dat: 1,
        },
      ]);
      hotelTx.datPhong.findFirst.mockResolvedValueOnce(null);
      hotelTx.datPhong.create.mockResolvedValue(
        makeBooking({ id: 30, loai_phong_id: 7, so_luong_phong_dat: 1 }),
      );
      prisma.thanhToan.create.mockResolvedValue(
        makePayment({ dat_phong_id: 30 }),
      );

      await service.checkoutBooking(payload, 7);

      expect(hotelTx.datPhong.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            loai_phong_id: 7,
            so_luong_phong_dat: 1,
            trang_thai: 'pending',
          }),
        }),
      );
    });
  });

  describe('VietQR Transaction Sync', () => {
    const LATE_NOTE = 'Nhận tiền sau hạn – cần hoàn thủ công';
    const basicAuth = (value: string) =>
      `Basic ${Buffer.from(value).toString('base64')}`;
    const bearer = () =>
      `Bearer ${service.generateVietQrToken(basicAuth('vqr-user:vqr-pass')).access_token}`;
    const makeSyncDto = (overrides: Record<string, unknown> = {}) => ({
      bankaccount: '0123456789',
      amount: 1000000,
      transType: 'C',
      content: 'MBVCB.123.STAYLY DP12.CT tu khach',
      transactionid: 'FT26120100001',
      transactiontime: Date.now(),
      referencenumber: 'REF0001',
      ...overrides,
    });
    const pendingBankPayment = () =>
      makePayment({ id: 101, phuong_thuc: 'MOCK_BANK' });
    let originalAccountNo: string | undefined;

    beforeEach(() => {
      originalAccountNo = process.env.VIETQR_ACCOUNT_NO;
      process.env.VIETQR_ACCOUNT_NO = '0123456789';
    });
    afterEach(() => {
      if (originalAccountNo === undefined) {
        delete process.env.VIETQR_ACCOUNT_NO;
      } else {
        process.env.VIETQR_ACCOUNT_NO = originalAccountNo;
      }
    });

    it('cấp token Bearer 300 giây khi Basic Auth đúng và từ chối khi sai', () => {
      const token = service.generateVietQrToken(basicAuth('vqr-user:vqr-pass'));
      expect(token).toMatchObject({ token_type: 'Bearer', expires_in: 300 });
      expect(typeof token.access_token).toBe('string');
      expect(() =>
        service.generateVietQrToken(basicAuth('vqr-user:wrong')),
      ).toThrow(UnauthorizedException);
      expect(() => service.generateVietQrToken(undefined)).toThrow(
        UnauthorizedException,
      );
    });

    it('từ chối callback khi thiếu, sai hoặc hết hạn Bearer token', async () => {
      await expect(
        service.handleVietQrTransactionSync(undefined, makeSyncDto() as never),
      ).rejects.toThrow(UnauthorizedException);
      await expect(
        service.handleVietQrTransactionSync(
          'Bearer invalid',
          makeSyncDto() as never,
        ),
      ).rejects.toThrow(UnauthorizedException);

      const token = bearer();
      jest.setSystemTime(Date.now() + 301_000);
      try {
        await expect(
          service.handleVietQrTransactionSync(token, makeSyncDto() as never),
        ).rejects.toThrow(UnauthorizedException);
      } finally {
        jest.setSystemTime(new Date('2026-12-01T03:00:00.000Z'));
      }
      expect(prisma.datPhong.findFirst).not.toHaveBeenCalled();
    });

    it('xác nhận booking và chuyển Payment sang PAID với trans_id ngân hàng khi callback hợp lệ', async () => {
      prisma.thanhToan.findFirst
        .mockResolvedValueOnce(null) // chưa xử lý trans_id này
        .mockResolvedValueOnce(null); // chưa có PAID trong transaction
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(
          makeBooking({ ThanhToan: [pendingBankPayment()] }),
        )
        .mockResolvedValueOnce({ id: 12, trang_thai: 'pending' })
        .mockResolvedValueOnce(null); // không trùng lịch
      prisma.thanhToan.updateMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });

      const result = await service.handleVietQrTransactionSync(
        bearer(),
        makeSyncDto(),
      );

      expect(prisma.thanhToan.updateMany.mock.calls[0]).toMatchObject([
        {
          where: { id: 101, trang_thai: 'PENDING' },
          data: {
            trang_thai: 'PAID',
            phuong_thuc: 'MOCK_BANK',
            trans_id: 'FT26120100001',
            du_lieu_cong: { transactionid: 'FT26120100001', amount: 1000000 },
          },
        },
      ]);
      expect(prisma.datPhong.updateMany.mock.calls[0]).toMatchObject([
        { data: { trang_thai: 'confirmed' } },
      ]);
      expect(notifications.create).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({
        error: false,
        errorReason: null,
        object: { reftransactionid: '101' },
      });
    });

    it('trả thành công và không xử lý lại khi trans_id ngân hàng đã được ghi nhận', async () => {
      prisma.thanhToan.findFirst.mockResolvedValueOnce({ id: 101 });

      const result = await service.handleVietQrTransactionSync(
        bearer(),
        makeSyncDto(),
      );

      expect(result.error).toBe(false);
      expect(result.object).toEqual({ reftransactionid: '101' });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.thanhToan.updateMany).not.toHaveBeenCalled();
      expect(notifications.create).not.toHaveBeenCalled();
    });

    it('trả thành công khi booking đã được thanh toán trước đó (khách đã tự xác nhận)', async () => {
      prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
      prisma.datPhong.findFirst.mockResolvedValueOnce(
        makeBooking({
          trang_thai: 'confirmed',
          ThanhToan: [makePayment({ id: 101, trang_thai: 'PAID' })],
        }),
      );

      const result = await service.handleVietQrTransactionSync(
        bearer(),
        makeSyncDto(),
      );

      expect(result.error).toBe(false);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.thanhToan.updateMany).not.toHaveBeenCalled();
    });

    it.each([
      ['sai số tiền', { amount: 999000 }],
      ['sai tài khoản nhận', { bankaccount: '999999' }],
      ['giao dịch ghi nợ', { transType: 'D' }],
      ['nội dung không có mã đơn', { content: 'CHUYEN TIEN' }],
    ])('không xác nhận booking khi %s', async (_label, overrides) => {
      prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
      prisma.datPhong.findFirst.mockResolvedValueOnce(
        makeBooking({ ThanhToan: [pendingBankPayment()] }),
      );

      await expect(
        service.handleVietQrTransactionSync(
          bearer(),
          makeSyncDto(overrides) as never,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.thanhToan.updateMany).not.toHaveBeenCalled();
      expect(prisma.datPhong.updateMany).not.toHaveBeenCalled();
    });

    it('từ chối khi chưa cấu hình VIETQR_ACCOUNT_NO dù bankaccount chỉ là khoảng trắng', async () => {
      process.env.VIETQR_ACCOUNT_NO = '';

      await expect(
        service.handleVietQrTransactionSync(
          bearer(),
          makeSyncDto({ bankaccount: '   ' }) as never,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.datPhong.findFirst).not.toHaveBeenCalled();
    });

    it.each([
      [
        'booking đã hết hạn',
        'CANCELLED',
        makeBooking({
          trang_thai: 'expired',
          ThanhToan: [makePayment({ id: 101, trang_thai: 'CANCELLED' })],
        }),
      ],
      [
        'phiên thanh toán đã quá expired_at',
        'PENDING',
        makeBooking({
          ThanhToan: [
            makePayment({
              id: 101,
              phuong_thuc: 'MOCK_BANK',
              expired_at: new Date('2026-12-01T02:00:00.000Z'),
            }),
          ],
        }),
      ],
    ])(
      'ghi nhận tiền về muộn vào Payment mới nhất khi %s, không xác nhận booking',
      async (_label, paymentStatus, booking) => {
        prisma.thanhToan.findFirst.mockResolvedValueOnce(null);
        prisma.datPhong.findFirst.mockResolvedValueOnce(booking);
        prisma.thanhToan.findMany.mockResolvedValueOnce([
          { id: 101, trang_thai: paymentStatus },
        ]);
        prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 1 });

        const result = await service.handleVietQrTransactionSync(
          bearer(),
          makeSyncDto(),
        );

        expect(result.error).toBe(false);
        expect(prisma.thanhToan.updateMany).toHaveBeenCalledTimes(1);
        expect(prisma.thanhToan.updateMany.mock.calls[0]).toMatchObject([
          {
            where: { id: 101 },
            data: {
              ghi_chu: LATE_NOTE,
              du_lieu_cong: { transactionid: 'FT26120100001' },
            },
          },
        ]);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(prisma.datPhong.updateMany).not.toHaveBeenCalled();
        expect(notifications.create).not.toHaveBeenCalled();
      },
    );

    it('ghi nhận tiền về muộn khi transaction xác nhận bị từ chối (ví dụ cron vừa hủy phiên)', async () => {
      prisma.thanhToan.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null);
      prisma.datPhong.findFirst
        .mockResolvedValueOnce(
          makeBooking({ ThanhToan: [pendingBankPayment()] }),
        )
        .mockResolvedValueOnce({ id: 12, trang_thai: 'expired' });
      prisma.thanhToan.findMany.mockResolvedValueOnce([
        { id: 101, trang_thai: 'CANCELLED' },
      ]);
      prisma.thanhToan.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await service.handleVietQrTransactionSync(
        bearer(),
        makeSyncDto(),
      );

      expect(result.error).toBe(false);
      expect(prisma.thanhToan.updateMany.mock.calls[0]).toMatchObject([
        { where: { id: 101 }, data: { ghi_chu: LATE_NOTE } },
      ]);
      expect(notifications.create).not.toHaveBeenCalled();
    });
  });
});
