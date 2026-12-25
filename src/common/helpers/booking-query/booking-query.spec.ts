import { BadRequestException } from '@nestjs/common';
import {
  assertBookingStayWindow,
  assertCheckInNotInPast,
  assertMinimumOneNight,
  bookingListInclude,
  buildActiveBookingHoldWhere,
  buildDateRangeCondition,
  calculateBookingPricingBreakdown,
  calculateCancellationRefund,
  calculateStayUnits,
  classifyChildAges,
  getBangkokDate,
  normalizeBookingBreakdown,
  resolveAndValidateBookingGuests,
  resolveBookingHoldExpiry,
} from './utils';

describe('booking-query datetime helpers', () => {
  it('converts early morning UTC+7 timestamps to the correct Bangkok calendar date', () => {
    // 2026-11-13 05:00+07:00 == 2026-11-12 22:00Z
    const checkIn = new Date('2026-11-13T05:00:00+07:00');
    const checkOut = new Date('2026-11-14T12:00:00+07:00');

    expect(getBangkokDate(checkIn).toISOString()).toBe(
      '2026-11-13T00:00:00.000Z',
    );
    expect(calculateStayUnits(checkIn, checkOut)).toBe(1);
  });

  it('enforces at least 1 calendar night in Asia/Bangkok and rejects same-day or checkOut <= checkIn', () => {
    const checkIn = new Date('2026-11-12T10:00:00+07:00');
    const sameDayOut = new Date('2026-11-12T18:00:00+07:00');
    const nextDayOut = new Date('2026-11-13T12:00:00+07:00');

    expect(calculateStayUnits(checkIn, sameDayOut)).toBeNull();
    expect(calculateStayUnits(checkIn, checkIn)).toBeNull();
    expect(calculateStayUnits(sameDayOut, checkIn)).toBeNull();
    expect(calculateStayUnits(checkIn, nextDayOut)).toBe(1);

    expect(() => assertMinimumOneNight(checkIn, sameDayOut)).toThrow(
      BadRequestException,
    );
    expect(assertMinimumOneNight(checkIn, nextDayOut)).toBe(1);
  });

  it('BK-H5: giới hạn tối đa 30 đêm và đặt trước tối đa 365 ngày', () => {
    const now = new Date('2026-12-01T10:00:00+07:00');
    const checkIn = new Date('2026-12-10T14:00:00+07:00');
    const day = 24 * 60 * 60 * 1000;

    expect(() =>
      assertBookingStayWindow(
        checkIn,
        new Date(checkIn.getTime() + 30 * day),
        now,
      ),
    ).not.toThrow();
    expect(() =>
      assertBookingStayWindow(
        checkIn,
        new Date(checkIn.getTime() + 31 * day),
        now,
      ),
    ).toThrow('tối đa 30 đêm');

    const farIn = new Date('2027-12-01T14:00:00+07:00'); // đúng 365 ngày
    expect(() =>
      assertBookingStayWindow(farIn, new Date(farIn.getTime() + day), now),
    ).not.toThrow();
    const tooFar = new Date('2027-12-02T14:00:00+07:00'); // 366 ngày
    expect(() =>
      assertBookingStayWindow(tooFar, new Date(tooFar.getTime() + day), now),
    ).toThrow('tối đa 365 ngày');
  });

  it('expands date-only from/to filters to Bangkok start and end of day', () => {
    const condition = buildDateRangeCondition(
      'ngay_den',
      '2026-11-12',
      '2026-11-12',
    );

    expect(condition).toEqual({
      ngay_den: {
        gte: new Date('2026-11-12T00:00:00.000+07:00'),
        lte: new Date('2026-11-12T23:59:59.999+07:00'),
      },
    });
  });

  it('orders bookingListInclude payments newest-first and rejects past check-in timestamps', () => {
    expect(bookingListInclude.ThanhToan.orderBy).toEqual({ id: 'desc' });

    const now = new Date('2026-11-16T09:00:00.000Z');
    expect(() =>
      assertCheckInNotInPast(new Date('2026-11-16T08:50:00.000Z'), now),
    ).toThrow(BadRequestException);
    expect(() =>
      assertCheckInNotInPast(new Date('2026-11-16T09:30:00.000Z'), now),
    ).not.toThrow();

    const holdWhere = buildActiveBookingHoldWhere(now, 15);
    expect(holdWhere.OR).toHaveLength(2);
    expect(holdWhere.OR?.[0]).toEqual({
      trang_thai: { in: ['confirmed', 'checked_in'] },
    });
    expect(holdWhere.OR?.[1]).toEqual({
      trang_thai: 'pending',
      OR: [
        {
          ThanhToan: {
            some: {
              isDeleted: false,
              trang_thai: 'PAID',
            },
          },
        },
        {
          ThanhToan: {
            some: {
              isDeleted: false,
              trang_thai: 'PENDING',
              expired_at: { gt: now },
            },
          },
        },
        {
          het_han_giu_cho: { gt: now },
        },
        {
          het_han_giu_cho: null,
          createdAt: { gt: new Date('2026-11-16T08:45:00.000Z') },
        },
      ],
    });
  });

  it('validates adults, child ages (0..17), human capacity, and pet policy', () => {
    const roomWithPets = {
      khach: 4,
      cho_phep_thu_cung: true,
      so_thu_cung_toi_da: 2,
    };

    expect(
      resolveAndValidateBookingGuests({
        adults: 2,
        children: 2,
        childAges: [0, 17],
        pets: 2,
        room: roomWithPets,
      }),
    ).toEqual({
      so_nguoi_lon: 2,
      so_tre_em: 2,
      do_tuoi_tre_em: [0, 17],
      so_thu_cung: 2,
      so_luong_khach: 4,
    });

    expect(() =>
      resolveAndValidateBookingGuests({
        adults: 2,
        children: 1,
        childAges: [],
        room: roomWithPets,
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      resolveAndValidateBookingGuests({
        adults: 2,
        children: 1,
        childAges: [18],
        room: roomWithPets,
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      resolveAndValidateBookingGuests({
        adults: 2,
        children: 0,
        pets: 1,
        room: { khach: 4, cho_phep_thu_cung: false, so_thu_cung_toi_da: 0 },
      }),
    ).toThrow(BadRequestException);
  });

  it('normalizes legacy un-backfilled booking breakdowns safely', () => {
    const breakdown = normalizeBookingBreakdown({
      so_luong_khach: 4,
      so_nguoi_lon: 1,
      so_tre_em: 0,
      so_thu_cung: 0,
      gia_don_vi: null,
      tong_tien: null,
      ngay_den: new Date('2026-12-01T14:00:00+07:00'),
      ngay_di: new Date('2026-12-03T12:00:00+07:00'),
      Phong: { gia_tien: 500000 },
      TreEmDatPhong: [],
      ThanhToan: [],
    });

    expect(breakdown).toEqual({
      loai_phong_id: null,
      ten_loai_phong_snapshot: null,
      so_luong_phong_dat: 1,
      so_nguoi_lon: 4,
      so_tre_em: 0,
      so_thu_cung: 0,
      so_luong_khach: 4,
      do_tuoi_tre_em: [],
      gia_don_vi: 500000,
      tien_phong: 1000000,
      phu_thu_tre_em: 0,
      phu_thu_thu_cung: 0,
      tam_tinh: 1000000,
      hang_vip_id: null,
      ten_hang_vip_snapshot: null,
      ty_le_giam_vip: 0,
      tien_giam_vip: 0,
      voucher_id: null,
      ma_voucher_snapshot: null,
      tien_giam_voucher: 0,
      tong_giam_gia: 0,
      tong_tien: 1000000,
    });
  });

  it('calculates room subtotal plus child (6-11) and pet surcharges accurately', () => {
    const pricing = calculateBookingPricingBreakdown({
      unitPrice: 1000000,
      childSurchargePerNight: 150000,
      petSurchargePerNight: 200000,
      stayUnits: 2,
      childAges: [3, 6, 11, 14], // 3 -> free (<6), 6 & 11 -> 2 chargeable, 14 -> adult (>=12)
      pets: 1,
    });

    expect(pricing).toEqual({
      unitPrice: 1000000,
      stayUnits: 2,
      roomQuantity: 1,
      chargeableChildrenCount: 2,
      tien_phong: 2000000,
      phu_thu_tre_em: 600000,
      phu_thu_thu_cung: 400000,
      tong_tien: 3000000,
    });
  });

  it('computes hold_expires_at and is_hold_expired consistently for pending, expired, cancelled, and paid bookings', () => {
    const now = new Date('2026-11-18T10:00:00.000Z');
    const futureExpiry = new Date('2026-11-18T10:12:00.000Z');
    const pastExpiry = new Date('2026-11-18T09:59:00.000Z');

    expect(
      resolveBookingHoldExpiry(
        {
          trang_thai: 'pending',
          ThanhToan: [{ trang_thai: 'PENDING', expired_at: futureExpiry }],
        },
        15,
        now,
      ),
    ).toEqual({ hold_expires_at: futureExpiry, is_hold_expired: false });

    expect(
      resolveBookingHoldExpiry(
        {
          trang_thai: 'pending',
          ThanhToan: [{ trang_thai: 'PENDING', expired_at: pastExpiry }],
        },
        15,
        now,
      ),
    ).toEqual({ hold_expires_at: pastExpiry, is_hold_expired: true });

    expect(
      resolveBookingHoldExpiry(
        {
          trang_thai: 'pending',
          createdAt: new Date('2026-11-18T09:40:00.000Z'),
          ThanhToan: [],
        },
        15,
        now,
      ),
    ).toEqual({
      hold_expires_at: new Date('2026-11-18T09:55:00.000Z'),
      is_hold_expired: true,
    });

    expect(
      resolveBookingHoldExpiry(
        {
          trang_thai: 'confirmed',
          ThanhToan: [{ trang_thai: 'PAID', expired_at: pastExpiry }],
        },
        15,
        now,
      ),
    ).toEqual({ hold_expires_at: null, is_hold_expired: false });

    expect(
      resolveBookingHoldExpiry(
        {
          trang_thai: 'pending',
          ThanhToan: [{ trang_thai: 'PENDING', expired_at: null }],
        },
        15,
        now,
      ),
    ).toEqual({ hold_expires_at: null, is_hold_expired: true });

    expect(
      resolveBookingHoldExpiry(
        {
          trang_thai: 'pending',
          het_han_giu_cho: futureExpiry,
          createdAt: new Date('2026-11-18T09:50:00.000Z'),
          ThanhToan: [{ trang_thai: 'FAILED', expired_at: null }],
        },
        15,
        now,
      ),
    ).toEqual({
      hold_expires_at: futureExpiry,
      is_hold_expired: false,
    });

    expect(
      resolveBookingHoldExpiry(
        {
          trang_thai: 'expired',
          het_han_giu_cho: pastExpiry,
          ThanhToan: [],
        },
        15,
        now,
      ),
    ).toEqual({
      hold_expires_at: pastExpiry,
      is_hold_expired: true,
    });
  });

  it('classifies child age brackets (<6 free, 6-11 surcharge, >=12 adult) and calculates 100%/50%/0% refunds in Asia/Bangkok', () => {
    expect(classifyChildAges([0, 5, 6, 11, 12, 17])).toEqual({
      freeChildrenCount: 2,
      chargeableChildrenCount: 2,
      adultEquivalentChildrenCount: 2,
    });

    const checkIn = new Date('2026-12-20T14:00:00+07:00');
    // >= 7 days before check-in (Dec 13 -> 7 days) => 100%
    expect(
      calculateCancellationRefund({
        checkIn,
        paidAmount: 2000000,
        now: new Date('2026-12-13T23:30:00+07:00'),
      }),
    ).toMatchObject({
      days_before_check_in: 7,
      ty_le_hoan: 100,
      so_tien_goc: 2000000,
      so_tien_hoan: 2000000,
    });

    // 3 to <7 days before check-in (Dec 14 -> 6 days; Dec 17 -> 3 days) => 50%
    expect(
      calculateCancellationRefund({
        checkIn,
        paidAmount: 2000000,
        now: new Date('2026-12-14T08:00:00+07:00'),
      }),
    ).toMatchObject({
      days_before_check_in: 6,
      ty_le_hoan: 50,
      so_tien_hoan: 1000000,
    });
    expect(
      calculateCancellationRefund({
        checkIn,
        paidAmount: 2000000,
        now: new Date('2026-12-17T08:00:00+07:00'),
      }),
    ).toMatchObject({
      days_before_check_in: 3,
      ty_le_hoan: 50,
      so_tien_hoan: 1000000,
    });

    // < 3 days before check-in (Dec 18 -> 2 days) => 0%
    expect(
      calculateCancellationRefund({
        checkIn,
        paidAmount: 2000000,
        now: new Date('2026-12-18T00:30:00+07:00'),
      }),
    ).toMatchObject({
      days_before_check_in: 2,
      ty_le_hoan: 0,
      so_tien_hoan: 0,
    });
  });
});
