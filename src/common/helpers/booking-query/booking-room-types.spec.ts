import { BadRequestException } from '@nestjs/common';
import {
  assertNoOtherPendingHoldForRoomType,
  calculateBookingPricingBreakdown,
  calculatePeakFutureOccupiedRooms,
  calculatePeakOccupiedRooms,
  classifyBookingAvailabilityBlock,
  computeFullyBookedRanges,
  computeFullyBookedRangesWithStatus,
  computeRoomTypeOccupancySegments,
  normalizeBookingBreakdown,
  resolveAndValidateBookingGuests,
  summarizeRoomTypeOccupancyInRange,
} from './utils/booking-query.utils';

const utc = (iso: string) => new Date(iso);

describe('Hotel Room Types — Sweep-Line Inventory & Multi-Room Pricing', () => {
  describe('calculatePeakOccupiedRooms', () => {
    it('handles consecutive bookings sharing changeover timestamp without double counting', () => {
      const bookings = [
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-12T05:00:00.000Z'),
          so_luong_phong_dat: 1,
        },
        {
          ngay_den: utc('2026-12-12T05:00:00.000Z'),
          ngay_di: utc('2026-12-14T05:00:00.000Z'),
          so_luong_phong_dat: 1,
        },
      ];

      expect(
        calculatePeakOccupiedRooms(
          bookings,
          utc('2026-12-10T07:00:00.000Z'),
          utc('2026-12-14T05:00:00.000Z'),
        ),
      ).toBe(1);
    });

    it('computes peak concurrent occupancy across overlapping multi-room bookings', () => {
      const bookings = [
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-13T05:00:00.000Z'),
          so_luong_phong_dat: 1,
        },
        {
          ngay_den: utc('2026-12-11T07:00:00.000Z'),
          ngay_di: utc('2026-12-14T05:00:00.000Z'),
          so_luong_phong_dat: 2,
        },
        {
          ngay_den: utc('2026-12-13T05:00:00.000Z'),
          ngay_di: utc('2026-12-15T05:00:00.000Z'),
          so_luong_phong_dat: 1,
        },
      ];

      expect(
        calculatePeakOccupiedRooms(
          bookings,
          utc('2026-12-10T07:00:00.000Z'),
          utc('2026-12-15T05:00:00.000Z'),
        ),
      ).toBe(3);

      // Querying only Dec 13-15 sees booking #2 (2) + booking #3 (1) = 3
      expect(
        calculatePeakOccupiedRooms(
          bookings,
          utc('2026-12-13T07:00:00.000Z'),
          utc('2026-12-15T05:00:00.000Z'),
        ),
      ).toBe(3);

      // Querying only Dec 14-15 sees booking #3 (1)
      expect(
        calculatePeakOccupiedRooms(
          bookings,
          utc('2026-12-14T07:00:00.000Z'),
          utc('2026-12-15T05:00:00.000Z'),
        ),
      ).toBe(1);
    });
  });

  describe('calculatePeakFutureOccupiedRooms', () => {
    it('ignores past bookings and finds max future concurrent occupancy', () => {
      const now = utc('2026-12-10T00:00:00.000Z');
      const bookings = [
        {
          ngay_den: utc('2026-12-01T07:00:00.000Z'),
          ngay_di: utc('2026-12-05T05:00:00.000Z'),
          so_luong_phong_dat: 5,
        },
        {
          ngay_den: utc('2026-12-12T07:00:00.000Z'),
          ngay_di: utc('2026-12-15T05:00:00.000Z'),
          so_luong_phong_dat: 2,
        },
        {
          ngay_den: utc('2026-12-13T07:00:00.000Z'),
          ngay_di: utc('2026-12-16T05:00:00.000Z'),
          so_luong_phong_dat: 1,
        },
      ];

      expect(calculatePeakFutureOccupiedRooms(bookings, now)).toBe(3);
    });
  });

  describe('computeFullyBookedRanges', () => {
    it('only emits intervals where concurrent occupancy reaches totalRooms', () => {
      const now = utc('2026-12-01T00:00:00.000Z');
      const bookings = [
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-12T05:00:00.000Z'),
          so_luong_phong_dat: 1,
        },
        {
          ngay_den: utc('2026-12-11T07:00:00.000Z'),
          ngay_di: utc('2026-12-13T05:00:00.000Z'),
          so_luong_phong_dat: 1,
        },
      ];

      const fullRanges = computeFullyBookedRanges(bookings, 2, now);
      expect(fullRanges).toHaveLength(1);
      expect(fullRanges[0].ngay_den.toISOString()).toBe(
        '2026-12-11T07:00:00.000Z',
      );
      expect(fullRanges[0].ngay_di.toISOString()).toBe(
        '2026-12-12T05:00:00.000Z',
      );
    });

    it('merges back-to-back full bookings into one seamless unavailable range', () => {
      const now = utc('2026-12-01T00:00:00.000Z');
      const bookings = [
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-12T05:00:00.000Z'),
          so_luong_phong_dat: 2,
        },
        {
          ngay_den: utc('2026-12-12T05:00:00.000Z'),
          ngay_di: utc('2026-12-14T05:00:00.000Z'),
          so_luong_phong_dat: 2,
        },
      ];

      const fullRanges = computeFullyBookedRanges(bookings, 2, now);
      expect(fullRanges).toHaveLength(1);
      expect(fullRanges[0].ngay_den.toISOString()).toBe(
        '2026-12-10T07:00:00.000Z',
      );
      expect(fullRanges[0].ngay_di.toISOString()).toBe(
        '2026-12-14T05:00:00.000Z',
      );
    });
  });

  describe('resolveAndValidateBookingGuests & calculateBookingPricingBreakdown (multi-room)', () => {
    it('scales max guests and max pets by roomQuantity', () => {
      const guests = resolveAndValidateBookingGuests({
        adults: 4,
        children: 0,
        pets: 2,
        roomQuantity: 2,
        room: {
          khach: 2,
          cho_phep_thu_cung: true,
          so_thu_cung_toi_da: 1,
        },
      });
      expect(guests.so_luong_khach).toBe(4);
      expect(guests.so_thu_cung).toBe(2);

      expect(() =>
        resolveAndValidateBookingGuests({
          adults: 5,
          roomQuantity: 2,
          room: { khach: 2 },
        }),
      ).toThrow(BadRequestException);
    });

    it('multiplies room subtotal by stayUnits and roomQuantity while keeping child/pet surcharges per unit', () => {
      const pricing = calculateBookingPricingBreakdown({
        unitPrice: 1_200_000,
        childSurchargePerNight: 150_000,
        petSurchargePerNight: 100_000,
        stayUnits: 2,
        roomQuantity: 3,
        childAges: [8],
        pets: 1,
      });

      expect(pricing.roomQuantity).toBe(3);
      expect(pricing.tien_phong).toBe(7_200_000);
      expect(pricing.phu_thu_tre_em).toBe(300_000);
      expect(pricing.phu_thu_thu_cung).toBe(200_000);
      expect(pricing.tong_tien).toBe(7_700_000);
    });

    it('normalizes booking breakdown with loai_phong_id, snapshot and room quantity', () => {
      const normalized = normalizeBookingBreakdown({
        so_luong_khach: 4,
        so_nguoi_lon: 4,
        so_tre_em: 0,
        so_thu_cung: 0,
        loai_phong_id: 9,
        ten_loai_phong_snapshot: 'Deluxe Ocean',
        so_luong_phong_dat: 2,
        gia_don_vi: 1_000_000,
        tien_phong: 4_000_000,
        tong_tien: 4_000_000,
        ngay_den: utc('2026-12-10T07:00:00.000Z'),
        ngay_di: utc('2026-12-12T05:00:00.000Z'),
      });

      expect(normalized.loai_phong_id).toBe(9);
      expect(normalized.ten_loai_phong_snapshot).toBe('Deluxe Ocean');
      expect(normalized.so_luong_phong_dat).toBe(2);
      expect(normalized.tien_phong).toBe(4_000_000);
    });
  });

  describe('classifyBookingAvailabilityBlock & computeFullyBookedRangesWithStatus', () => {
    it('classifies confirmed/checked_in/paid-pending as BOOKED and unpaid active pending as HOLD with expiry', () => {
      const now = utc('2026-11-28T10:00:00.000Z');
      const holdExpiry = utc('2026-11-28T10:15:00.000Z');

      expect(
        classifyBookingAvailabilityBlock(
          { trang_thai: 'confirmed', ThanhToan: [] },
          15,
          now,
        ),
      ).toEqual({ loai_chan: 'BOOKED', hold_expires_at: null });

      expect(
        classifyBookingAvailabilityBlock(
          { trang_thai: 'checked_in', ThanhToan: [] },
          15,
          now,
        ),
      ).toEqual({ loai_chan: 'BOOKED', hold_expires_at: null });

      expect(
        classifyBookingAvailabilityBlock(
          { trang_thai: 'pending', ThanhToan: [{ trang_thai: 'PAID' }] },
          15,
          now,
        ),
      ).toEqual({ loai_chan: 'BOOKED', hold_expires_at: null });

      expect(
        classifyBookingAvailabilityBlock(
          {
            trang_thai: 'pending',
            het_han_giu_cho: holdExpiry,
            ThanhToan: [{ trang_thai: 'PENDING', expired_at: holdExpiry }],
          },
          15,
          now,
        ),
      ).toEqual({ loai_chan: 'HOLD', hold_expires_at: holdExpiry });
    });

    it('separates BOOKED vs HOLD intervals accurately in hotel multi-room inventory', () => {
      const now = utc('2026-12-01T00:00:00.000Z');
      const holdExpiry = utc('2026-12-01T00:15:00.000Z');

      // Hạng phòng có 2 phòng:
      // - 10/12 -> 13/12: 1 phòng confirmed (BOOKED)
      // - 10/12 -> 11/12: thêm 1 phòng confirmed -> đoạn 10-11 kín 2/2 bởi BOOKED
      // - 11/12 -> 13/12: thêm 1 phòng pending chưa trả -> đoạn 11-13 tạm kín 2/2 bởi HOLD
      const bookings = [
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-13T05:00:00.000Z'),
          so_luong_phong_dat: 1,
          trang_thai: 'confirmed',
          ThanhToan: [],
        },
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-11T05:00:00.000Z'),
          so_luong_phong_dat: 1,
          trang_thai: 'confirmed',
          ThanhToan: [],
        },
        {
          ngay_den: utc('2026-12-11T07:00:00.000Z'),
          ngay_di: utc('2026-12-13T05:00:00.000Z'),
          so_luong_phong_dat: 1,
          trang_thai: 'pending',
          het_han_giu_cho: holdExpiry,
          ThanhToan: [{ trang_thai: 'PENDING', expired_at: holdExpiry }],
        },
      ];

      const ranges = computeFullyBookedRangesWithStatus(bookings, 2, now, 15);
      expect(ranges).toHaveLength(2);
      expect(ranges[0].loai_chan).toBe('BOOKED');
      expect(ranges[0].hold_expires_at).toBeNull();
      expect(ranges[1].loai_chan).toBe('HOLD');
      expect(ranges[1].hold_expires_at?.toISOString()).toBe(
        holdExpiry.toISOString(),
      );
    });
  });

  describe('computeRoomTypeOccupancySegments & summarizeRoomTypeOccupancyInRange', () => {
    it('locks a 5-room hotel type for other guests while any unpaid HOLD is active, without leaking PII', () => {
      const now = utc('2026-11-28T11:56:00.000Z');
      const holdExpiry1 = utc('2026-11-28T12:01:00.000Z');
      const holdExpiry2 = utc('2026-11-28T12:02:00.000Z');

      const bookings = [
        {
          ngay_den: utc('2026-11-28T12:00:00.000Z'),
          ngay_di: utc('2026-11-29T05:00:00.000Z'),
          so_luong_phong_dat: 1,
          trang_thai: 'pending',
          het_han_giu_cho: holdExpiry1,
          ThanhToan: [{ trang_thai: 'PENDING', expired_at: holdExpiry1 }],
        },
        {
          ngay_den: utc('2026-11-28T13:00:00.000Z'),
          ngay_di: utc('2026-11-29T05:00:00.000Z'),
          so_luong_phong_dat: 1,
          trang_thai: 'pending',
          het_han_giu_cho: holdExpiry2,
          ThanhToan: [{ trang_thai: 'PENDING', expired_at: holdExpiry2 }],
        },
      ];

      // Quy tắc 1 người giữ chỗ: dù mới giữ 2/5 phòng, cả khoảng ngày bị khóa (HOLD) với người khác
      const ranges = computeFullyBookedRangesWithStatus(bookings, 5, now, 5);
      expect(ranges).toHaveLength(1);
      expect(ranges[0]).toMatchObject({
        ngay_den: utc('2026-11-28T12:00:00.000Z'),
        ngay_di: utc('2026-11-29T05:00:00.000Z'),
        loai_chan: 'HOLD',
      });
      expect(ranges[0].hold_expires_at?.toISOString()).toBe(
        holdExpiry1.toISOString(),
      );

      const segments = computeRoomTypeOccupancySegments(bookings, 5, now, 5);
      expect(segments).toHaveLength(2);
      expect(segments[0]).toMatchObject({
        booked_rooms: 0,
        holding_rooms: 1,
        occupied_rooms: 1,
        remaining_rooms: 0,
      });
      expect(segments[1]).toMatchObject({
        booked_rooms: 0,
        holding_rooms: 2,
        occupied_rooms: 2,
        remaining_rooms: 0,
      });
      expect(segments[1].hold_expires_at?.toISOString()).toBe(
        holdExpiry1.toISOString(),
      );
      expect(Object.keys(segments[0]).sort()).toEqual([
        'booked_rooms',
        'hold_expires_at',
        'holding_rooms',
        'ngay_den',
        'ngay_di',
        'occupied_rooms',
        'remaining_rooms',
      ]);

      const summary = summarizeRoomTypeOccupancyInRange(
        bookings,
        5,
        utc('2026-11-28T12:00:00.000Z'),
        utc('2026-11-29T05:00:00.000Z'),
        now,
        5,
      );
      expect(summary).toEqual({
        booked_rooms: 0,
        holding_rooms: 2,
        occupied_rooms: 2,
        remaining_rooms: 0,
        earliest_hold_expires_at: holdExpiry1,
      });
    });

    it('keeps partially BOOKED (paid) rooms available to the next guest when no HOLD is active', () => {
      const now = utc('2026-12-01T00:00:00.000Z');
      const bookings = [
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-11T05:00:00.000Z'),
          so_luong_phong_dat: 1,
          trang_thai: 'confirmed',
          ThanhToan: [{ trang_thai: 'PAID' }],
        },
      ];

      expect(
        computeFullyBookedRangesWithStatus(bookings, 3, now, 15),
      ).toHaveLength(0);
      expect(
        computeRoomTypeOccupancySegments(bookings, 3, now, 15)[0],
      ).toMatchObject({
        booked_rooms: 1,
        holding_rooms: 0,
        remaining_rooms: 2,
      });
      expect(
        summarizeRoomTypeOccupancyInRange(
          bookings,
          3,
          utc('2026-12-10T07:00:00.000Z'),
          utc('2026-12-11T05:00:00.000Z'),
          now,
          15,
        ).remaining_rooms,
      ).toBe(2);
    });
  });

  describe('assertNoOtherPendingHoldForRoomType', () => {
    const roomType = { id: 7, ten_loai_phong: 'Deluxe' };
    const checkIn = utc('2026-12-10T07:00:00.000Z');
    const checkOut = utc('2026-12-11T05:00:00.000Z');
    const now = utc('2026-12-01T00:00:00.000Z');

    it('rejects a new hold when another unpaid hold overlaps the same room type', async () => {
      const findFirst = jest.fn().mockResolvedValue({ id: 99 });

      await expect(
        assertNoOtherPendingHoldForRoomType(
          { datPhong: { findFirst } } as never,
          {
            roomType,
            checkIn,
            checkOut,
            now,
            holdWindowMinutes: 15,
          },
        ),
      ).rejects.toThrow(
        'Hạng phòng "Deluxe" đang có khách khác giữ chỗ chờ thanh toán',
      );

      const where = findFirst.mock.calls[0][0].where;
      expect(where).toMatchObject({
        isDeleted: false,
        loai_phong_id: 7,
        trang_thai: 'pending',
        ThanhToan: { none: { isDeleted: false, trang_thai: 'PAID' } },
        AND: [{ ngay_den: { lt: checkOut } }, { ngay_di: { gt: checkIn } }],
      });
      expect(where.id).toBeUndefined();
    });

    it('passes when no other unpaid hold exists and excludes the booking being edited', async () => {
      const findFirst = jest.fn().mockResolvedValue(null);

      await expect(
        assertNoOtherPendingHoldForRoomType(
          { datPhong: { findFirst } } as never,
          {
            roomType,
            checkIn,
            checkOut,
            now,
            holdWindowMinutes: 15,
            excludeBookingId: 21,
          },
        ),
      ).resolves.toBeUndefined();
      expect(findFirst.mock.calls[0][0].where.id).toEqual({ not: 21 });
    });

    it('separates BOOKED and HOLD counts when a hotel room type has mixed reservations and full hold', () => {
      const now = utc('2026-12-01T00:00:00.000Z');
      const holdExpiry = utc('2026-12-01T00:05:00.000Z');

      const bookings = [
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-12T05:00:00.000Z'),
          so_luong_phong_dat: 2,
          trang_thai: 'confirmed',
          ThanhToan: [],
        },
        {
          ngay_den: utc('2026-12-10T07:00:00.000Z'),
          ngay_di: utc('2026-12-11T05:00:00.000Z'),
          so_luong_phong_dat: 3,
          trang_thai: 'pending',
          het_han_giu_cho: holdExpiry,
          ThanhToan: [{ trang_thai: 'PENDING', expired_at: holdExpiry }],
        },
      ];

      const segments = computeRoomTypeOccupancySegments(bookings, 5, now, 5);
      expect(segments).toHaveLength(2);
      // 10-11: 2 BOOKED + 3 HOLD = 5/5 (còn 0)
      expect(segments[0]).toMatchObject({
        booked_rooms: 2,
        holding_rooms: 3,
        occupied_rooms: 5,
        remaining_rooms: 0,
      });
      // 11-12: 2 BOOKED + 0 HOLD = 2/5 (còn 3)
      expect(segments[1]).toMatchObject({
        booked_rooms: 2,
        holding_rooms: 0,
        occupied_rooms: 2,
        remaining_rooms: 3,
        hold_expires_at: null,
      });
    });
  });
});
