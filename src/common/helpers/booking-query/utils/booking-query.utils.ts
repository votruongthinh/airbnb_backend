import { BadRequestException } from '@nestjs/common';
import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import {
  type BookingQueryInput,
  type BookingWhereInput,
  type PaginationState,
} from '../types';

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 5;
const BANGKOK_TIME_ZONE = 'Asia/Bangkok';
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Quy đổi mốc thời gian về ngày lịch (00:00 UTC) theo múi giờ Việt Nam (UTC+7). */
export const getBangkokDate = (value: Date): Date => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: BANGKOK_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const values = Object.fromEntries(
    parts
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );

  return new Date(
    Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day)),
  );
};

export const bookingUserSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  avatar: true,
  roleId: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const bookingRoomSelect = {
  id: true,
  ten_phong: true,
  khach: true,
  cho_phep_thu_cung: true,
  so_thu_cung_toi_da: true,
  phong_ngu: true,
  phong_tam: true,
  giuong: true,
  mo_ta: true,
  gia_tien: true,
  phu_thu_tre_em: true,
  phu_thu_thu_cung: true,
  may_giat: true,
  ban_la: true,
  ti_vi: true,
  dieu_hoa: true,
  wifi: true,
  bep: true,
  do_xe: true,
  ho_boi: true,
  hinh_anh: true,
  vi_tri_Id: true,
  host_id: true,
  loai_hinh_id: true,
  trang_thai: true,
  vi_do: true,
  kinh_do: true,
  dia_chi_chi_tiet: true,
  createdAt: true,
  updatedAt: true,
  LoaiHinhKinhDoanh: {
    select: {
      id: true,
      ten_loai: true,
      ho_tro_loai_phong: true,
    },
  },
  ViTri: {
    select: {
      id: true,
      ten_vi_tri: true,
      tinh_thanh: true,
      quoc_gia: true,
    },
  },
  NguoiDung: {
    select: bookingUserSelect,
  },
} as const;

export const bookingPaymentSelect = {
  id: true,
  dat_phong_id: true,
  ma_nguoi_dung: true,
  so_tien: true,
  phuong_thuc: true,
  order_id: true,
  trans_id: true,
  trang_thai: true,
  ghi_chu: true,
  paid_at: true,
  expired_at: true,
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.ThanhToanSelect;

export const bookingRoomTypeSelect = {
  id: true,
  ma_phong: true,
  ten_loai_phong: true,
  dien_tich: true,
  loai_giuong: true,
  so_giuong: true,
  so_khach_toi_da: true,
  so_luong_phong: true,
  gia_tien: true,
  phu_thu_tre_em: true,
  phu_thu_thu_cung: true,
  cho_phep_thu_cung: true,
  so_thu_cung_toi_da: true,
  huong_nhin: true,
  co_bua_sang: true,
  co_ban_cong: true,
  co_bon_tam: true,
  hinh_anh: true,
  trang_thai: true,
} as const;

export const bookingListInclude = {
  Phong: {
    select: bookingRoomSelect,
  },
  LoaiPhong: {
    select: bookingRoomTypeSelect,
  },
  NguoiDung: {
    select: bookingUserSelect,
  },
  TreEmDatPhong: {
    where: {
      isDeleted: false,
    },
    select: {
      id: true,
      tuoi: true,
    },
    orderBy: {
      id: 'asc',
    },
  },
  ThanhToan: {
    where: {
      isDeleted: false,
    },
    select: bookingPaymentSelect,
    orderBy: {
      id: 'desc',
    },
  },
  BinhLuan: {
    select: {
      id: true,
      sao_binh_luan: true,
      isDeleted: true,
    },
  },
  HoanTien: {
    select: {
      id: true,
      dat_phong_id: true,
      thanh_toan_id: true,
      ma_nguoi_yeu_cau: true,
      so_tien_goc: true,
      ty_le_hoan: true,
      so_tien_hoan: true,
      trang_thai: true,
      ly_do: true,
      nguoi_xu_ly_id: true,
      processed_at: true,
      isDeleted: true,
      createdAt: true,
    },
  },
} as const;

/** Điều kiện Prisma xác định các booking còn đang giữ lịch phòng hợp lệ tại thời điểm `now`. */
export const buildActiveBookingHoldWhere = (
  now: Date,
  holdWindowMinutes = 15,
): Prisma.DatPhongWhereInput => {
  const holdCutoff = new Date(now.getTime() - holdWindowMinutes * 60_000);

  return {
    OR: [
      { trang_thai: { in: ['confirmed', 'checked_in'] } },
      {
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
            createdAt: { gt: holdCutoff },
          },
        ],
      },
    ],
  };
};

/** Ngưỡng sai lệch đồng hồ tối đa (5 phút) khi kiểm tra check-in không nằm trong quá khứ. */
const PAST_CHECKIN_TOLERANCE_MS = 5 * 60_000;

/** Đảm bảo thời điểm nhận phòng chưa trôi qua so với hiện tại. */
export const assertCheckInNotInPast = (
  checkIn: Date,
  now: Date = new Date(),
): void => {
  if (checkIn.getTime() < now.getTime() - PAST_CHECKIN_TOLERANCE_MS) {
    throw new BadRequestException(
      'Thời gian nhận phòng không được ở trong quá khứ',
    );
  }
};

/** Khóa hàng Phong trong transaction MySQL để ngăn hai giao dịch đặt trùng lịch đồng thời. */
export const lockRoomForBooking = async (
  tx: unknown,
  roomId: number,
): Promise<void> => {
  const rawRunner = tx as {
    $queryRaw?: (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ) => Promise<unknown>;
  };
  if (typeof rawRunner.$queryRaw === 'function') {
    await rawRunner.$queryRaw`SELECT id FROM Phong WHERE id = ${roomId} AND isDeleted = 0 FOR UPDATE`;
  }
};

/** Khóa nhiều phòng theo thứ tự ID tăng dần nhằm ngăn deadlock khi đổi phòng. */
export const lockRoomsInOrder = async (
  tx: unknown,
  roomIds: Array<number | null | undefined>,
): Promise<void> => {
  const uniqueIds = Array.from(
    new Set(
      roomIds.filter(
        (id): id is number =>
          typeof id === 'number' && Number.isInteger(id) && id > 0,
      ),
    ),
  ).sort((a, b) => a - b);

  for (const roomId of uniqueIds) {
    await lockRoomForBooking(tx, roomId);
  }
};

/** Khóa hàng LoaiPhong trong transaction MySQL để chống overbooking đồng thời theo từng hạng phòng. */
export const lockRoomTypeForBooking = async (
  tx: unknown,
  roomTypeId: number,
): Promise<void> => {
  const rawRunner = tx as {
    $queryRaw?: (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ) => Promise<unknown>;
  };
  if (typeof rawRunner.$queryRaw === 'function') {
    await rawRunner.$queryRaw`SELECT id FROM LoaiPhong WHERE id = ${roomTypeId} AND isDeleted = 0 FOR UPDATE`;
  }
};

/** Khóa nhiều hạng phòng theo thứ tự ID tăng dần nhằm ngăn deadlock khi đổi hạng phòng. */
export const lockRoomTypesInOrder = async (
  tx: unknown,
  roomTypeIds: Array<number | null | undefined>,
): Promise<void> => {
  const uniqueIds = Array.from(
    new Set(
      roomTypeIds.filter(
        (id): id is number =>
          typeof id === 'number' && Number.isInteger(id) && id > 0,
      ),
    ),
  ).sort((a, b) => a - b);

  for (const roomTypeId of uniqueIds) {
    await lockRoomTypeForBooking(tx, roomTypeId);
  }
};

/** Điều kiện Prisma: đơn `pending` chưa có phiên PAID và còn hạn giữ chỗ tại `now` (chỉ phần HOLD của `buildActiveBookingHoldWhere`). */
export const buildActivePendingHoldWhere = (
  now: Date,
  holdWindowMinutes = 15,
): Prisma.DatPhongWhereInput => {
  const holdCutoff = new Date(now.getTime() - holdWindowMinutes * 60_000);

  return {
    trang_thai: 'pending',
    ThanhToan: {
      none: {
        isDeleted: false,
        trang_thai: 'PAID',
      },
    },
    OR: [
      {
        ThanhToan: {
          some: {
            isDeleted: false,
            trang_thai: 'PENDING',
            expired_at: { gt: now },
          },
        },
      },
      { het_han_giu_cho: { gt: now } },
      { het_han_giu_cho: null, createdAt: { gt: holdCutoff } },
    ],
  };
};

/**
 * Quy tắc khách sạn: mỗi hạng phòng chỉ cho phép một đơn giữ chỗ chờ thanh toán tại một thời điểm
 * trong cùng khoảng ngày (trùng dù chỉ 1 đêm). Đơn đã thanh toán chỉ trừ tồn kho, không chặn người sau.
 * Gọi sau khi đã khóa hàng LoaiPhong để tránh hai giao dịch cùng vượt qua kiểm tra.
 */
export const assertNoOtherPendingHoldForRoomType = async (
  client: Pick<Prisma.TransactionClient, 'datPhong'>,
  params: {
    roomType: { id: number; ten_loai_phong: string };
    checkIn: Date;
    checkOut: Date;
    now: Date;
    holdWindowMinutes: number;
    excludeBookingId?: number;
  },
): Promise<void> => {
  const otherHold = await client.datPhong.findFirst({
    where: {
      isDeleted: false,
      loai_phong_id: params.roomType.id,
      ...(params.excludeBookingId !== undefined
        ? { id: { not: params.excludeBookingId } }
        : {}),
      ...buildActivePendingHoldWhere(params.now, params.holdWindowMinutes),
      AND: [
        { ngay_den: { lt: params.checkOut } },
        { ngay_di: { gt: params.checkIn } },
      ],
    },
    select: { id: true },
  });

  if (otherHold) {
    throw new BadRequestException(
      `Hạng phòng "${params.roomType.ten_loai_phong}" đang có khách khác giữ chỗ chờ thanh toán trong khoảng thời gian này. Vui lòng thử lại sau ít phút hoặc chọn hạng phòng khác.`,
    );
  }
};

/** Khoảng thời gian và số lượng phòng của một booking đang giữ tồn kho hạng phòng. */
export interface BookingRoomTypeInventoryItem {
  ngay_den: Date;
  ngay_di: Date;
  so_luong_phong_dat?: number | null;
}

/**
 * Tính đỉnh số lượng phòng đang bị chiếm đồng thời trong khoảng [rangeStart, rangeEnd)
 * bằng thuật toán Sweep-Line (sự kiện rời rạc -qty trước +qty tại cùng mốc thời gian).
 * Xử lý chính xác các đơn nối tiếp nhau (VD: 10-12 và 12-14 chỉ chiếm đỉnh = 1).
 */
export const calculatePeakOccupiedRooms = (
  bookings: BookingRoomTypeInventoryItem[],
  rangeStart: Date,
  rangeEnd: Date,
): number => {
  const startMs = rangeStart.getTime();
  const endMs = rangeEnd.getTime();
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return 0;
  }

  const events: Array<{ time: number; delta: number }> = [];
  for (const booking of bookings) {
    const qty = Math.max(
      1,
      Math.floor(Number(booking.so_luong_phong_dat ?? 1) || 1),
    );
    const clampedStart = Math.max(booking.ngay_den.getTime(), startMs);
    const clampedEnd = Math.min(booking.ngay_di.getTime(), endMs);
    if (clampedStart < clampedEnd) {
      events.push({ time: clampedStart, delta: qty });
      events.push({ time: clampedEnd, delta: -qty });
    }
  }

  if (events.length === 0) {
    return 0;
  }

  events.sort((a, b) => a.time - b.time || a.delta - b.delta);

  let current = 0;
  let peak = 0;
  for (const event of events) {
    current += event.delta;
    if (current > peak) {
      peak = current;
    }
  }
  return peak;
};

/** Tính đỉnh số phòng đang bị giữ tại bất kỳ thời điểm nào từ mốc `now` trở về tương lai. */
export const calculatePeakFutureOccupiedRooms = (
  bookings: BookingRoomTypeInventoryItem[],
  now: Date = new Date(),
): number => {
  const nowMs = now.getTime();
  let maxEndMs = nowMs;
  for (const booking of bookings) {
    const endMs = booking.ngay_di.getTime();
    if (endMs > maxEndMs) {
      maxEndMs = endMs;
    }
  }
  if (maxEndMs <= nowMs) {
    return 0;
  }
  return calculatePeakOccupiedRooms(bookings, now, new Date(maxEndMs));
};

/** Trả về các khoảng thời gian đã kín hết phòng (occupied >= totalRooms) từ mốc `now` trở đi. */
export const computeFullyBookedRanges = (
  bookings: BookingRoomTypeInventoryItem[],
  totalRooms: number,
  now: Date = new Date(),
): Array<{ ngay_den: Date; ngay_di: Date }> => {
  const safeTotal = Math.max(0, Math.floor(totalRooms));
  if (safeTotal <= 0) {
    return [];
  }

  const nowMs = now.getTime();
  const events: Array<{ time: number; delta: number }> = [];
  for (const booking of bookings) {
    const endMs = booking.ngay_di.getTime();
    if (endMs <= nowMs) continue;
    const startMs = Math.max(booking.ngay_den.getTime(), nowMs);
    if (startMs >= endMs) continue;
    const qty = Math.max(
      1,
      Math.floor(Number(booking.so_luong_phong_dat ?? 1) || 1),
    );
    events.push({ time: startMs, delta: qty });
    events.push({ time: endMs, delta: -qty });
  }

  if (events.length === 0) {
    return [];
  }

  events.sort((a, b) => a.time - b.time || a.delta - b.delta);

  const ranges: Array<{ ngay_den: Date; ngay_di: Date }> = [];
  let current = 0;
  let fullStartMs: number | null = null;

  let index = 0;
  while (index < events.length) {
    const time = events[index].time;
    while (index < events.length && events[index].time === time) {
      current += events[index].delta;
      index += 1;
    }

    if (current >= safeTotal && fullStartMs === null) {
      fullStartMs = time;
    } else if (current < safeTotal && fullStartMs !== null) {
      if (time > fullStartMs) {
        ranges.push({
          ngay_den: new Date(fullStartMs),
          ngay_di: new Date(time),
        });
      }
      fullStartMs = null;
    }
  }

  return ranges;
};

export type AvailabilityBlockType = 'BOOKED' | 'HOLD';

export interface AvailabilityRangeWithStatus {
  ngay_den: Date;
  ngay_di: Date;
  loai_chan: AvailabilityBlockType;
  hold_expires_at: Date | null;
}

export interface BookingAvailabilityStatusItem
  extends BookingRoomTypeInventoryItem, BookingHoldExpiryInput {}

/**
 * Phân loại một booking đang chiếm lịch thành `BOOKED` (đã xác nhận/đang lưu trú/đã thanh toán)
 * hoặc `HOLD` (đang giữ chỗ tạm thời chờ thanh toán kèm mốc hết hạn `hold_expires_at`).
 * Tuyệt đối không chứa thông tin định danh cá nhân (PII) để an toàn cho API public.
 */
export const classifyBookingAvailabilityBlock = (
  booking: BookingHoldExpiryInput,
  holdWindowMinutes = 15,
  now: Date = new Date(),
): { loai_chan: AvailabilityBlockType; hold_expires_at: Date | null } => {
  const status = String(booking.trang_thai ?? '')
    .trim()
    .toLowerCase();

  if (status === 'confirmed' || status === 'checked_in') {
    return { loai_chan: 'BOOKED', hold_expires_at: null };
  }

  if (status === 'pending') {
    const payments = booking.ThanhToan ?? [];
    if (payments.some((payment) => payment.trang_thai === 'PAID')) {
      return { loai_chan: 'BOOKED', hold_expires_at: null };
    }
    const holdInfo = resolveBookingHoldExpiry(booking, holdWindowMinutes, now);
    return {
      loai_chan: 'HOLD',
      hold_expires_at: holdInfo.hold_expires_at,
    };
  }

  return { loai_chan: 'BOOKED', hold_expires_at: null };
};

/**
 * Trả về các khoảng thời gian đã kín hết phòng (`occupied >= totalRooms`) từ mốc `now` trở đi,
 * đồng thời phân biệt chính xác đoạn bị kín bởi đơn đã xác nhận/đã thanh toán (`BOOKED`)
 * với đoạn chỉ tạm kín do đang có giao dịch giữ phòng chờ thanh toán (`HOLD`).
 */
export const computeFullyBookedRangesWithStatus = (
  bookings: BookingAvailabilityStatusItem[],
  totalRooms: number,
  now: Date = new Date(),
  holdWindowMinutes = 15,
): AvailabilityRangeWithStatus[] => {
  const safeTotal = Math.max(0, Math.floor(totalRooms));
  if (safeTotal <= 0) {
    return [];
  }

  const nowMs = now.getTime();
  const normalized: Array<{
    startMs: number;
    endMs: number;
    qty: number;
    loai_chan: AvailabilityBlockType;
    hold_expires_at: Date | null;
  }> = [];
  const boundarySet = new Set<number>();

  for (const booking of bookings) {
    const endMs = booking.ngay_di.getTime();
    if (endMs <= nowMs) continue;
    const startMs = Math.max(booking.ngay_den.getTime(), nowMs);
    if (startMs >= endMs) continue;

    const qty = Math.max(
      1,
      Math.floor(Number(booking.so_luong_phong_dat ?? 1) || 1),
    );
    const classified = classifyBookingAvailabilityBlock(
      booking,
      holdWindowMinutes,
      now,
    );
    normalized.push({
      startMs,
      endMs,
      qty,
      loai_chan: classified.loai_chan,
      hold_expires_at: classified.hold_expires_at,
    });
    boundarySet.add(startMs);
    boundarySet.add(endMs);
  }

  if (normalized.length === 0) {
    return [];
  }

  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const result: AvailabilityRangeWithStatus[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const segStart = boundaries[i];
    const segEnd = boundaries[i + 1];
    if (segEnd <= segStart) continue;

    let bookedQty = 0;
    let holdQty = 0;
    let earliestHoldExpiry: Date | null = null;

    for (const item of normalized) {
      if (item.startMs <= segStart && item.endMs >= segEnd) {
        if (item.loai_chan === 'BOOKED') {
          bookedQty += item.qty;
        } else {
          holdQty += item.qty;
          if (
            item.hold_expires_at &&
            (!earliestHoldExpiry ||
              item.hold_expires_at.getTime() < earliestHoldExpiry.getTime())
          ) {
            earliestHoldExpiry = item.hold_expires_at;
          }
        }
      }
    }

    // Đang có đơn giữ chỗ chờ thanh toán thì hạng phòng bị khóa với người khác dù còn phòng trống.
    if (bookedQty + holdQty < safeTotal && holdQty === 0) {
      continue;
    }

    const loai_chan: AvailabilityBlockType =
      bookedQty >= safeTotal ? 'BOOKED' : 'HOLD';
    const hold_expires_at = loai_chan === 'HOLD' ? earliestHoldExpiry : null;

    const prev = result[result.length - 1];
    const sameExpiry =
      (prev?.hold_expires_at?.getTime() ?? null) ===
      (hold_expires_at?.getTime() ?? null);

    if (
      prev &&
      prev.ngay_di.getTime() === segStart &&
      prev.loai_chan === loai_chan &&
      sameExpiry
    ) {
      prev.ngay_di = new Date(segEnd);
    } else {
      result.push({
        ngay_den: new Date(segStart),
        ngay_di: new Date(segEnd),
        loai_chan,
        hold_expires_at,
      });
    }
  }

  return result;
};

export interface RoomTypeOccupancySegment {
  ngay_den: Date;
  ngay_di: Date;
  booked_rooms: number;
  holding_rooms: number;
  occupied_rooms: number;
  remaining_rooms: number;
  hold_expires_at: Date | null;
}

export interface RoomTypeRangeOccupancySummary {
  booked_rooms: number;
  holding_rooms: number;
  occupied_rooms: number;
  remaining_rooms: number;
  earliest_hold_expires_at: Date | null;
}

/**
 * Phân tách tồn kho hạng phòng khách sạn theo từng phân đoạn có ít nhất 1 phòng bị chiếm
 * (`booked_rooms + holding_rooms > 0`), bao gồm cả trường hợp mới giữ/đặt một phần chưa kín toàn bộ.
 * Không chứa thông tin định danh khách (PII) để an toàn cho API public.
 */
export const computeRoomTypeOccupancySegments = (
  bookings: BookingAvailabilityStatusItem[],
  totalRooms: number,
  now: Date = new Date(),
  holdWindowMinutes = 15,
): RoomTypeOccupancySegment[] => {
  const safeTotal = Math.max(0, Math.floor(totalRooms));
  if (safeTotal <= 0) {
    return [];
  }

  const nowMs = now.getTime();
  const normalized: Array<{
    startMs: number;
    endMs: number;
    qty: number;
    loai_chan: AvailabilityBlockType;
    hold_expires_at: Date | null;
  }> = [];
  const boundarySet = new Set<number>();

  for (const booking of bookings) {
    const endMs = booking.ngay_di.getTime();
    if (endMs <= nowMs) continue;
    const startMs = Math.max(booking.ngay_den.getTime(), nowMs);
    if (startMs >= endMs) continue;

    const qty = Math.max(
      1,
      Math.floor(Number(booking.so_luong_phong_dat ?? 1) || 1),
    );
    const classified = classifyBookingAvailabilityBlock(
      booking,
      holdWindowMinutes,
      now,
    );
    normalized.push({
      startMs,
      endMs,
      qty,
      loai_chan: classified.loai_chan,
      hold_expires_at: classified.hold_expires_at,
    });
    boundarySet.add(startMs);
    boundarySet.add(endMs);
  }

  if (normalized.length === 0) {
    return [];
  }

  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
  const result: RoomTypeOccupancySegment[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const segStart = boundaries[i];
    const segEnd = boundaries[i + 1];
    if (segEnd <= segStart) continue;

    let bookedQty = 0;
    let holdQty = 0;
    let earliestHoldExpiry: Date | null = null;

    for (const item of normalized) {
      if (item.startMs <= segStart && item.endMs >= segEnd) {
        if (item.loai_chan === 'BOOKED') {
          bookedQty += item.qty;
        } else {
          holdQty += item.qty;
          if (
            item.hold_expires_at &&
            (!earliestHoldExpiry ||
              item.hold_expires_at.getTime() < earliestHoldExpiry.getTime())
          ) {
            earliestHoldExpiry = item.hold_expires_at;
          }
        }
      }
    }

    const occupiedQty = bookedQty + holdQty;
    if (occupiedQty <= 0) continue;

    // Đang có đơn giữ chỗ chờ thanh toán thì không còn phòng nào cho người khác đặt.
    const remainingRooms =
      holdQty > 0 ? 0 : Math.max(0, safeTotal - occupiedQty);
    const holdExpiresAt = holdQty > 0 ? earliestHoldExpiry : null;
    const prev = result[result.length - 1];
    const sameExpiry =
      (prev?.hold_expires_at?.getTime() ?? null) ===
      (holdExpiresAt?.getTime() ?? null);

    if (
      prev &&
      prev.ngay_di.getTime() === segStart &&
      prev.booked_rooms === bookedQty &&
      prev.holding_rooms === holdQty &&
      sameExpiry
    ) {
      prev.ngay_di = new Date(segEnd);
    } else {
      result.push({
        ngay_den: new Date(segStart),
        ngay_di: new Date(segEnd),
        booked_rooms: bookedQty,
        holding_rooms: holdQty,
        occupied_rooms: occupiedQty,
        remaining_rooms: remainingRooms,
        hold_expires_at: holdExpiresAt,
      });
    }
  }

  return result;
};

/**
 * Tổng hợp số phòng đã đặt (`BOOKED`), đang giữ tạm (`HOLD`), tổng đang chiếm và còn trống
 * của một hạng phòng trong khoảng `[rangeStart, rangeEnd)`.
 */
export const summarizeRoomTypeOccupancyInRange = (
  bookings: BookingAvailabilityStatusItem[],
  totalRooms: number,
  rangeStart: Date,
  rangeEnd: Date,
  now: Date = new Date(),
  holdWindowMinutes = 15,
): RoomTypeRangeOccupancySummary => {
  const safeTotal = Math.max(0, Math.floor(totalRooms));
  const startMs = rangeStart.getTime();
  const endMs = rangeEnd.getTime();
  if (
    safeTotal <= 0 ||
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return {
      booked_rooms: 0,
      holding_rooms: 0,
      occupied_rooms: 0,
      remaining_rooms: safeTotal,
      earliest_hold_expires_at: null,
    };
  }

  const bookedItems: BookingRoomTypeInventoryItem[] = [];
  const holdItems: BookingRoomTypeInventoryItem[] = [];
  let earliestHoldExpiry: Date | null = null;

  for (const booking of bookings) {
    const bStart = booking.ngay_den.getTime();
    const bEnd = booking.ngay_di.getTime();
    if (bStart >= endMs || bEnd <= startMs) continue;

    const classified = classifyBookingAvailabilityBlock(
      booking,
      holdWindowMinutes,
      now,
    );
    if (classified.loai_chan === 'BOOKED') {
      bookedItems.push(booking);
    } else {
      holdItems.push(booking);
      if (
        classified.hold_expires_at &&
        (!earliestHoldExpiry ||
          classified.hold_expires_at.getTime() < earliestHoldExpiry.getTime())
      ) {
        earliestHoldExpiry = classified.hold_expires_at;
      }
    }
  }

  const occupiedRooms = calculatePeakOccupiedRooms(
    bookings,
    rangeStart,
    rangeEnd,
  );
  const bookedRooms = calculatePeakOccupiedRooms(
    bookedItems,
    rangeStart,
    rangeEnd,
  );
  const holdingRooms = calculatePeakOccupiedRooms(
    holdItems,
    rangeStart,
    rangeEnd,
  );

  return {
    booked_rooms: bookedRooms,
    holding_rooms: holdingRooms,
    occupied_rooms: occupiedRooms,
    // Đang có đơn giữ chỗ chờ thanh toán trong khoảng ngày thì không còn phòng cho người khác.
    remaining_rooms:
      holdingRooms > 0 ? 0 : Math.max(0, safeTotal - occupiedRooms),
    earliest_hold_expires_at: holdingRooms > 0 ? earliestHoldExpiry : null,
  };
};

export interface BookingHoldExpiryInput {
  trang_thai?: string | null;
  het_han_giu_cho?: Date | null;
  createdAt?: Date | null;
  ThanhToan?: Array<{
    trang_thai?: string | null;
    expired_at?: Date | null;
    ghi_chu?: string | null;
  }> | null;
}

/** Tính thời điểm hết hạn giữ chỗ (`hold_expires_at`) và cờ hết hạn (`is_hold_expired`) đồng nhất với SQL giữ chỗ. */
export const resolveBookingHoldExpiry = (
  booking: BookingHoldExpiryInput,
  holdWindowMinutes = 15,
  now: Date = new Date(),
): { hold_expires_at: Date | null; is_hold_expired: boolean } => {
  if (booking.trang_thai === 'expired') {
    return {
      hold_expires_at: booking.het_han_giu_cho ?? null,
      is_hold_expired: true,
    };
  }

  if (booking.trang_thai !== 'pending') {
    return { hold_expires_at: null, is_hold_expired: false };
  }

  const payments = booking.ThanhToan ?? [];
  if (payments.some((payment) => payment.trang_thai === 'PAID')) {
    return { hold_expires_at: null, is_hold_expired: false };
  }

  const pendingPayment = payments.find(
    (payment) => payment.trang_thai === 'PENDING',
  );
  if (pendingPayment && pendingPayment.expired_at) {
    return {
      hold_expires_at: pendingPayment.expired_at,
      is_hold_expired: pendingPayment.expired_at.getTime() <= now.getTime(),
    };
  }

  if (booking.het_han_giu_cho) {
    return {
      hold_expires_at: booking.het_han_giu_cho,
      is_hold_expired: booking.het_han_giu_cho.getTime() <= now.getTime(),
    };
  }

  if (booking.createdAt) {
    const safeMinutes = Number.isFinite(holdWindowMinutes)
      ? Math.max(1, Math.floor(holdWindowMinutes))
      : 15;
    const expiresAt = new Date(
      booking.createdAt.getTime() + safeMinutes * 60_000,
    );
    return {
      hold_expires_at: expiresAt,
      is_hold_expired: expiresAt.getTime() <= now.getTime(),
    };
  }

  if (payments.length > 0) {
    return {
      hold_expires_at: payments[0]?.expired_at ?? null,
      is_hold_expired: true,
    };
  }

  return { hold_expires_at: null, is_hold_expired: true };
};

export const bookingDetailInclude = bookingListInclude;

const buildContainsFilter = (value?: string) => {
  const normalizedValue = value?.trim();

  return normalizedValue ? { contains: normalizedValue } : undefined;
};

const hasWhereKeys = (
  value: BookingWhereInput | undefined,
): value is BookingWhereInput =>
  value !== undefined && Object.keys(value).length > 0;

export const parseBangkokRangeStart = (value: string): Date =>
  DATE_ONLY_PATTERN.test(value.trim())
    ? new Date(`${value.trim()}T00:00:00.000+07:00`)
    : new Date(value);

export const parseBangkokRangeEnd = (value: string): Date =>
  DATE_ONLY_PATTERN.test(value.trim())
    ? new Date(`${value.trim()}T23:59:59.999+07:00`)
    : new Date(value);

/** Tính số đêm lịch theo múi giờ Việt Nam (UTC+7); trả về null nếu ngày trả <= ngày nhận hoặc < 1 đêm. */
export const calculateStayUnits = (
  checkIn: Date,
  checkOut: Date,
): number | null => {
  if (
    Number.isNaN(checkIn.getTime()) ||
    Number.isNaN(checkOut.getTime()) ||
    checkOut.getTime() <= checkIn.getTime()
  ) {
    return null;
  }

  const dayMs = 24 * 60 * 60 * 1000;
  const startBangkok = getBangkokDate(checkIn).getTime();
  const endBangkok = getBangkokDate(checkOut).getTime();
  const calendarNights = Math.round((endBangkok - startBangkok) / dayMs);

  return calendarNights >= 1 ? calendarNights : null;
};

/** Bắt buộc thời gian lưu trú có ngày trả > ngày nhận và tối thiểu 1 đêm theo lịch Asia/Bangkok. */
export const assertMinimumOneNight = (
  checkIn: Date,
  checkOut: Date,
): number => {
  if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) {
    throw new BadRequestException(
      'Ngày nhận phòng hoặc trả phòng không hợp lệ',
    );
  }

  if (checkOut.getTime() <= checkIn.getTime()) {
    throw new BadRequestException('Ngày đi phải lớn hơn ngày đến');
  }

  const nights = calculateStayUnits(checkIn, checkOut);
  if (nights === null || nights < 1) {
    throw new BadRequestException(
      'Ngày trả phòng phải sau ngày nhận phòng ít nhất 1 đêm',
    );
  }

  return nights;
};

export const MAX_BOOKING_NIGHTS = 30;
export const MAX_BOOKING_ADVANCE_DAYS = 365;

/** Giới hạn độ dài kỳ lưu trú và khoảng đặt trước (theo lịch Asia/Bangkok) để một đơn không giữ phòng vô hạn. */
export const assertBookingStayWindow = (
  checkIn: Date,
  checkOut: Date,
  now: Date = new Date(),
): void => {
  const nights = calculateStayUnits(checkIn, checkOut);
  if (nights !== null && nights > MAX_BOOKING_NIGHTS) {
    throw new BadRequestException(
      `Mỗi đơn đặt phòng chỉ được tối đa ${MAX_BOOKING_NIGHTS} đêm`,
    );
  }

  const dayMs = 24 * 60 * 60 * 1000;
  const daysAhead = Math.round(
    (getBangkokDate(checkIn).getTime() - getBangkokDate(now).getTime()) / dayMs,
  );
  if (daysAhead > MAX_BOOKING_ADVANCE_DAYS) {
    throw new BadRequestException(
      `Chỉ được đặt trước tối đa ${MAX_BOOKING_ADVANCE_DAYS} ngày`,
    );
  }
};

export const buildDateRangeCondition = (
  field: 'ngay_den' | 'createdAt',
  from?: string,
  to?: string,
): BookingWhereInput | undefined => {
  if (!from && !to) {
    return undefined;
  }

  const dateFilter: Prisma.DateTimeFilter<'DatPhong'> = {};

  if (from) {
    dateFilter.gte = parseBangkokRangeStart(from);
  }

  if (to) {
    dateFilter.lte = parseBangkokRangeEnd(to);
  }

  return {
    [field]: dateFilter,
  } as BookingWhereInput;
};

const buildBookingSearchWhere = (
  search?: string,
): BookingWhereInput | undefined => {
  const normalizedSearch = search?.trim();

  if (!normalizedSearch) {
    return undefined;
  }

  const orConditions: Prisma.DatPhongWhereInput[] = [];
  const numericSearch = Number(normalizedSearch);

  if (Number.isFinite(numericSearch)) {
    orConditions.push(
      {
        id: numericSearch,
      },
      {
        ma_phong: numericSearch,
      },
      {
        ma_nguoi_dat: numericSearch,
      },
      {
        Phong: {
          host_id: numericSearch,
        },
      },
    );
  }

  orConditions.push(
    {
      Phong: {
        ten_phong: buildContainsFilter(normalizedSearch),
      },
    },
    {
      NguoiDung: {
        name: buildContainsFilter(normalizedSearch),
      },
    },
    {
      NguoiDung: {
        email: buildContainsFilter(normalizedSearch),
      },
    },
    {
      NguoiDung: {
        phone: buildContainsFilter(normalizedSearch),
      },
    },
    {
      ten_nguoi_dat: buildContainsFilter(normalizedSearch),
    },
    {
      email_nguoi_dat: buildContainsFilter(normalizedSearch),
    },
    {
      sdt_nguoi_dat: buildContainsFilter(normalizedSearch),
    },
    {
      ten_loai_phong_snapshot: buildContainsFilter(normalizedSearch),
    },
  );

  return {
    OR: orConditions,
  };
};

export const normalizeBookingPagination = (
  query: Pick<BookingQueryInput, 'page' | 'pageSize'>,
): PaginationState => {
  let page = Number(query.page ?? DEFAULT_PAGE);
  let pageSize = Number(query.pageSize ?? DEFAULT_PAGE_SIZE);

  if (!Number.isFinite(page) || page < 1) {
    page = DEFAULT_PAGE;
  }

  if (!Number.isFinite(pageSize) || pageSize < 1) {
    pageSize = DEFAULT_PAGE_SIZE;
  }

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    take: pageSize,
    hasPagination: query.page !== undefined || query.pageSize !== undefined,
  };
};

export const buildAdminBookingWhere = (
  query: BookingQueryInput,
): BookingWhereInput => {
  const conditions: BookingWhereInput[] = [
    {
      isDeleted: false,
    },
  ];

  if (query.ma_nguoi_dat !== undefined) {
    conditions.push({
      ma_nguoi_dat: query.ma_nguoi_dat,
    });
  }

  if (query.ma_phong !== undefined) {
    conditions.push({
      ma_phong: query.ma_phong,
    });
  }

  if (query.host_id !== undefined) {
    conditions.push({
      Phong: {
        host_id: query.host_id,
      },
    });
  }

  if (query.trang_thai) {
    conditions.push({
      trang_thai: query.trang_thai,
    });
  }

  const checkInRange = buildDateRangeCondition(
    'ngay_den',
    query.ngay_den_from,
    query.ngay_den_to,
  );

  if (checkInRange) {
    conditions.push(checkInRange);
  }

  const createdAtRange = buildDateRangeCondition(
    'createdAt',
    query.created_from,
    query.created_to,
  );

  if (createdAtRange) {
    conditions.push(createdAtRange);
  }

  const searchWhere = buildBookingSearchWhere(query.search);

  if (hasWhereKeys(searchWhere)) {
    conditions.push(searchWhere);
  }

  return conditions.length === 1 ? conditions[0] : { AND: conditions };
};

export const buildMyBookingWhere = (
  userId: number,
  query: BookingQueryInput,
): BookingWhereInput => {
  const conditions: BookingWhereInput[] = [
    {
      isDeleted: false,
    },
    {
      ma_nguoi_dat: userId,
    },
  ];

  if (query.ma_phong !== undefined) {
    conditions.push({
      ma_phong: query.ma_phong,
    });
  }

  if (query.trang_thai) {
    conditions.push({
      trang_thai: query.trang_thai,
    });
  }

  const checkInRange = buildDateRangeCondition(
    'ngay_den',
    query.ngay_den_from,
    query.ngay_den_to,
  );

  if (checkInRange) {
    conditions.push(checkInRange);
  }

  const createdAtRange = buildDateRangeCondition(
    'createdAt',
    query.created_from,
    query.created_to,
  );

  if (createdAtRange) {
    conditions.push(createdAtRange);
  }

  const searchWhere = buildBookingSearchWhere(query.search);

  if (hasWhereKeys(searchWhere)) {
    conditions.push(searchWhere);
  }

  return conditions.length === 1 ? conditions[0] : { AND: conditions };
};

export const buildHostBookingWhere = (
  hostId: number,
  query: BookingQueryInput,
): BookingWhereInput => {
  const conditions: BookingWhereInput[] = [
    {
      isDeleted: false,
    },
    {
      Phong: {
        host_id: hostId,
      },
    },
  ];

  if (query.ma_nguoi_dat !== undefined) {
    conditions.push({
      ma_nguoi_dat: query.ma_nguoi_dat,
    });
  }

  if (query.ma_phong !== undefined) {
    conditions.push({
      ma_phong: query.ma_phong,
    });
  }

  if (query.trang_thai) {
    conditions.push({
      trang_thai: query.trang_thai,
    });
  }

  const checkInRange = buildDateRangeCondition(
    'ngay_den',
    query.ngay_den_from,
    query.ngay_den_to,
  );

  if (checkInRange) {
    conditions.push(checkInRange);
  }

  const createdAtRange = buildDateRangeCondition(
    'createdAt',
    query.created_from,
    query.created_to,
  );

  if (createdAtRange) {
    conditions.push(createdAtRange);
  }

  const searchWhere = buildBookingSearchWhere(query.search);

  if (hasWhereKeys(searchWhere)) {
    conditions.push(searchWhere);
  }

  return conditions.length === 1 ? conditions[0] : { AND: conditions };
};

export interface BookingGuestValidationInput {
  adults?: number;
  children?: number;
  childAges?: number[];
  pets?: number;
  legacyGuestCount?: number;
  roomQuantity?: number;
  room: {
    khach: number;
    cho_phep_thu_cung?: boolean | null;
    so_thu_cung_toi_da?: number | null;
  };
}

export interface ResolvedBookingGuests {
  so_nguoi_lon: number;
  so_tre_em: number;
  do_tuoi_tre_em: number[];
  so_thu_cung: number;
  so_luong_khach: number;
}

const MAX_UNSIGNED_TINYINT = 255;
const MIN_CHILD_AGE = 0;
const MAX_CHILD_AGE = 17;

/** Kiểm tra và chuẩn hóa cơ cấu khách (người lớn >= 18, trẻ em 0..17, thú cưng) theo chính sách phòng. */
export const resolveAndValidateBookingGuests = ({
  adults,
  children,
  childAges,
  pets,
  legacyGuestCount,
  roomQuantity,
  room,
}: BookingGuestValidationInput): ResolvedBookingGuests => {
  if (
    roomQuantity !== undefined &&
    (!Number.isInteger(roomQuantity) || roomQuantity < 1 || roomQuantity > 50)
  ) {
    throw new BadRequestException(
      'Số lượng phòng đặt phải là số nguyên từ 1 đến 50',
    );
  }
  const safeRoomQuantity = roomQuantity ?? 1;

  const isLegacyOnly =
    adults === undefined &&
    children === undefined &&
    childAges === undefined &&
    legacyGuestCount !== undefined;

  const resolvedAdults = isLegacyOnly ? legacyGuestCount : adults;

  if (
    resolvedAdults === undefined ||
    !Number.isInteger(resolvedAdults) ||
    resolvedAdults < 1
  ) {
    throw new BadRequestException(
      'Số người lớn phải là số nguyên lớn hơn hoặc bằng 1',
    );
  }

  if (resolvedAdults > MAX_UNSIGNED_TINYINT) {
    throw new BadRequestException(
      `Số người lớn không được vượt quá ${MAX_UNSIGNED_TINYINT}`,
    );
  }

  const resolvedChildren = children ?? (childAges ? childAges.length : 0);

  if (!Number.isInteger(resolvedChildren) || resolvedChildren < 0) {
    throw new BadRequestException(
      'Số trẻ em phải là số nguyên lớn hơn hoặc bằng 0',
    );
  }

  if (resolvedChildren > MAX_UNSIGNED_TINYINT) {
    throw new BadRequestException(
      `Số trẻ em không được vượt quá ${MAX_UNSIGNED_TINYINT}`,
    );
  }

  const resolvedChildAges = childAges ?? [];

  if (resolvedChildren === 0) {
    if (resolvedChildAges.length > 0) {
      throw new BadRequestException(
        'Không thể truyền độ tuổi trẻ em khi số trẻ em bằng 0',
      );
    }
  } else {
    if (resolvedChildAges.length !== resolvedChildren) {
      throw new BadRequestException(
        'Vui lòng chọn đầy đủ độ tuổi cho từng trẻ em (từ 0 đến 17 tuổi)',
      );
    }

    for (const age of resolvedChildAges) {
      if (
        !Number.isInteger(age) ||
        age < MIN_CHILD_AGE ||
        age > MAX_CHILD_AGE
      ) {
        throw new BadRequestException(
          `Độ tuổi trẻ em phải là số nguyên từ ${MIN_CHILD_AGE} đến ${MAX_CHILD_AGE}`,
        );
      }
    }
  }

  const ageGroups = classifyChildAges(resolvedChildAges);
  const effectiveAdults =
    resolvedAdults + ageGroups.adultEquivalentChildrenCount;
  const totalHumans =
    effectiveAdults +
    ageGroups.chargeableChildrenCount +
    ageGroups.freeChildrenCount;

  const maxHumans = room.khach * safeRoomQuantity;
  if (totalHumans > maxHumans) {
    throw new BadRequestException(
      safeRoomQuantity > 1
        ? `Số lượng khách (${totalHumans}) vượt quá sức chứa tối đa của ${safeRoomQuantity} phòng (${maxHumans})`
        : `Số lượng khách (${totalHumans}) vượt quá sức chứa tối đa của phòng (${room.khach})`,
    );
  }

  const resolvedPets = pets ?? 0;

  if (!Number.isInteger(resolvedPets) || resolvedPets < 0) {
    throw new BadRequestException(
      'Số thú cưng phải là số nguyên lớn hơn hoặc bằng 0',
    );
  }

  if (resolvedPets > MAX_UNSIGNED_TINYINT) {
    throw new BadRequestException(
      `Số thú cưng không được vượt quá ${MAX_UNSIGNED_TINYINT}`,
    );
  }

  const petsAllowed = Boolean(room.cho_phep_thu_cung);
  const maxPets = petsAllowed
    ? (room.so_thu_cung_toi_da ?? 0) * safeRoomQuantity
    : 0;

  if (resolvedPets > 0 && (!petsAllowed || maxPets <= 0)) {
    throw new BadRequestException(
      'Chỗ nghỉ này không cho phép mang theo thú cưng',
    );
  }

  if (resolvedPets > maxPets) {
    throw new BadRequestException(
      `Số lượng thú cưng (${resolvedPets}) vượt quá giới hạn tối đa (${maxPets})`,
    );
  }

  return {
    so_nguoi_lon: resolvedAdults,
    so_tre_em: resolvedChildren,
    do_tuoi_tre_em: [...resolvedChildAges],
    so_thu_cung: resolvedPets,
    so_luong_khach: totalHumans,
  };
};

/** Ngưỡng tuổi trẻ em (hằng số nghiệp vụ, không lưu cột DB): <6 miễn phí, 6-11 phụ thu, >=12 tính như người lớn. */
export const CHILD_FREE_MAX_AGE = 5;
export const CHILD_SURCHARGE_MIN_AGE = 6;
export const CHILD_SURCHARGE_MAX_AGE = 11;
export const CHILD_ADULT_MIN_AGE = 12;

export interface ChildAgeGroupCounts {
  freeChildrenCount: number;
  chargeableChildrenCount: number;
  adultEquivalentChildrenCount: number;
}

/** Phân nhóm danh sách tuổi trẻ em theo hằng số nghiệp vụ (<6 miễn phí, 6-11 phụ thu, >=12 tính người lớn). */
export const classifyChildAges = (
  childAges: number[] = [],
): ChildAgeGroupCounts => {
  let freeChildrenCount = 0;
  let chargeableChildrenCount = 0;
  let adultEquivalentChildrenCount = 0;

  for (const age of childAges) {
    if (!Number.isInteger(age)) continue;
    if (age <= CHILD_FREE_MAX_AGE) {
      freeChildrenCount += 1;
    } else if (
      age >= CHILD_SURCHARGE_MIN_AGE &&
      age <= CHILD_SURCHARGE_MAX_AGE
    ) {
      chargeableChildrenCount += 1;
    } else if (age >= CHILD_ADULT_MIN_AGE) {
      adultEquivalentChildrenCount += 1;
    }
  }

  return {
    freeChildrenCount,
    chargeableChildrenCount,
    adultEquivalentChildrenCount,
  };
};

/** Hằng số chính sách hủy & hoàn tiền giả lập theo số ngày trước ngay_den (múi giờ Asia/Bangkok). */
export const REFUND_FULL_MIN_DAYS = 7;
export const REFUND_PARTIAL_MIN_DAYS = 3;
export const REFUND_FULL_RATE = 100;
export const REFUND_PARTIAL_RATE = 50;
export const REFUND_NONE_RATE = 0;

export interface CancellationRefundCalculation {
  days_before_check_in: number;
  ty_le_hoan: number;
  so_tien_goc: number;
  so_tien_hoan: number;
  policy_note: string;
}

/** Tính tỷ lệ và số tiền hoàn theo mốc ngày lịch Asia/Bangkok trước ngay_den: >=7d 100%, 3..<7d 50%, <3d 0%. */
export const calculateCancellationRefund = (params: {
  checkIn: Date;
  paidAmount: unknown;
  now?: Date;
}): CancellationRefundCalculation => {
  const now = params.now ?? new Date();
  const dayMs = 24 * 60 * 60 * 1000;
  const checkInDay = getBangkokDate(params.checkIn).getTime();
  const todayDay = getBangkokDate(now).getTime();
  const daysBeforeCheckIn = Math.floor((checkInDay - todayDay) / dayMs);

  let refundRate = REFUND_NONE_RATE;
  let policyNote =
    'Hủy dưới 3 ngày trước ngày nhận phòng: không hoàn tiền (0%)';

  if (daysBeforeCheckIn >= REFUND_FULL_MIN_DAYS) {
    refundRate = REFUND_FULL_RATE;
    policyNote = 'Hủy trước từ 7 ngày trở lên: hoàn 100% số tiền đã thanh toán';
  } else if (daysBeforeCheckIn >= REFUND_PARTIAL_MIN_DAYS) {
    refundRate = REFUND_PARTIAL_RATE;
    policyNote =
      'Hủy trước từ 3 đến dưới 7 ngày: hoàn 50% số tiền đã thanh toán';
  }

  const originalAmount = Math.max(
    0,
    Math.round(Number(params.paidAmount ?? 0) || 0),
  );
  const refundAmount = Math.round((originalAmount * refundRate) / 100);

  return {
    days_before_check_in: daysBeforeCheckIn,
    ty_le_hoan: refundRate,
    so_tien_goc: originalAmount,
    so_tien_hoan: refundAmount,
    policy_note: policyNote,
  };
};

export interface BookingPricingBreakdown {
  unitPrice: number;
  stayUnits: number;
  roomQuantity: number;
  chargeableChildrenCount: number;
  tien_phong: number;
  phu_thu_tre_em: number;
  phu_thu_thu_cung: number;
  tong_tien: number;
}

/** Tính chi tiết tiền phòng + phụ thu trẻ em (6-11 tuổi) + phụ thu thú cưng theo số đêm và số lượng phòng. */
export const calculateBookingPricingBreakdown = (params: {
  unitPrice: unknown;
  childSurchargePerNight?: unknown;
  petSurchargePerNight?: unknown;
  stayUnits: number;
  roomQuantity?: number;
  childAges?: number[];
  pets?: number;
}): BookingPricingBreakdown => {
  const safeUnits = Math.max(1, Math.floor(params.stayUnits));
  const safeRoomQuantity = Math.max(
    1,
    Math.floor(Number(params.roomQuantity ?? 1) || 1),
  );
  const unitPrice = Math.max(0, Number(params.unitPrice ?? 0) || 0);
  const childFee = Math.max(0, Number(params.childSurchargePerNight ?? 0) || 0);
  const petFee = Math.max(0, Number(params.petSurchargePerNight ?? 0) || 0);
  const { chargeableChildrenCount } = classifyChildAges(params.childAges);
  const safePets = Math.max(0, Math.floor(params.pets ?? 0));

  const tienPhong = Math.round(unitPrice) * safeUnits * safeRoomQuantity;
  const phuThuTreEm =
    chargeableChildrenCount * Math.round(childFee) * safeUnits;
  const phuThuThuCung = safePets * Math.round(petFee) * safeUnits;
  const tongTien = tienPhong + phuThuTreEm + phuThuThuCung;

  return {
    unitPrice,
    stayUnits: safeUnits,
    roomQuantity: safeRoomQuantity,
    chargeableChildrenCount,
    tien_phong: tienPhong,
    phu_thu_tre_em: phuThuTreEm,
    phu_thu_thu_cung: phuThuThuCung,
    tong_tien: tongTien,
  };
};

export interface BookingSnapshotSource {
  so_luong_khach: number;
  so_nguoi_lon?: number | null;
  so_tre_em?: number | null;
  so_thu_cung?: number | null;
  loai_phong_id?: number | null;
  ten_loai_phong_snapshot?: string | null;
  so_luong_phong_dat?: number | null;
  gia_don_vi?: unknown;
  tong_tien?: unknown;
  tien_phong?: unknown;
  phu_thu_tre_em?: unknown;
  phu_thu_thu_cung?: unknown;
  tam_tinh?: unknown;
  hang_vip_id?: number | null;
  ten_hang_vip_snapshot?: string | null;
  ty_le_giam_vip?: unknown;
  tien_giam_vip?: unknown;
  voucher_id?: number | null;
  ma_voucher_snapshot?: string | null;
  tien_giam_voucher?: unknown;
  tong_giam_gia?: unknown;
  ngay_den: Date;
  ngay_di: Date;
  TreEmDatPhong?: Array<{ tuoi: number }> | null;
  LoaiPhong?: {
    id?: number;
    ten_loai_phong?: string | null;
    gia_tien?: unknown;
  } | null;
  Phong?: {
    gia_tien?: unknown;
  } | null;
  ThanhToan?: Array<{
    trang_thai?: string | null;
    so_tien?: unknown;
  }> | null;
}

/** Chuẩn hóa thông tin khách & đơn giá booking (an toàn cả với dữ liệu legacy chưa backfill). */
export const normalizeBookingBreakdown = (booking: BookingSnapshotSource) => {
  const rawChildrenAges =
    booking.TreEmDatPhong?.map((item) => item.tuoi).filter((age) =>
      Number.isInteger(age),
    ) ?? [];
  const rawChildren = booking.so_tre_em ?? rawChildrenAges.length;
  const rawAdults = booking.so_nguoi_lon ?? 1;
  const isUnbackfilledLegacy =
    rawChildren === 0 && booking.so_luong_khach > rawAdults + rawChildren;

  const soNguoiLon = isUnbackfilledLegacy
    ? booking.so_luong_khach
    : Math.max(1, rawAdults);
  const soTreEm = Math.max(0, rawChildren);
  const soLuongKhach = soNguoiLon + soTreEm;
  const soThuCung = Math.max(0, booking.so_thu_cung ?? 0);
  const soLuongPhongDat = Math.max(
    1,
    Math.floor(Number(booking.so_luong_phong_dat ?? 1) || 1),
  );

  const unitPrice =
    booking.gia_don_vi !== null && booking.gia_don_vi !== undefined
      ? Number(booking.gia_don_vi)
      : booking.LoaiPhong?.gia_tien !== null &&
          booking.LoaiPhong?.gia_tien !== undefined
        ? Number(booking.LoaiPhong.gia_tien)
        : Number(booking.Phong?.gia_tien ?? 0);

  const stayUnits = calculateStayUnits(booking.ngay_den, booking.ngay_di) ?? 1;
  const paidOrLatestPayment =
    booking.ThanhToan?.find((p) => p.trang_thai === 'PAID') ??
    booking.ThanhToan?.[0];

  const phuThuTreEm =
    booking.phu_thu_tre_em !== null && booking.phu_thu_tre_em !== undefined
      ? Number(booking.phu_thu_tre_em)
      : 0;
  const phuThuThuCung =
    booking.phu_thu_thu_cung !== null && booking.phu_thu_thu_cung !== undefined
      ? Number(booking.phu_thu_thu_cung)
      : 0;

  const tyLeGiamVip =
    booking.ty_le_giam_vip !== null && booking.ty_le_giam_vip !== undefined
      ? Number(booking.ty_le_giam_vip)
      : 0;
  const tienGiamVip =
    booking.tien_giam_vip !== null && booking.tien_giam_vip !== undefined
      ? Number(booking.tien_giam_vip)
      : 0;
  const tienGiamVoucher =
    booking.tien_giam_voucher !== null &&
    booking.tien_giam_voucher !== undefined
      ? Number(booking.tien_giam_voucher)
      : 0;
  const tongGiamGia =
    booking.tong_giam_gia !== null && booking.tong_giam_gia !== undefined
      ? Number(booking.tong_giam_gia)
      : tienGiamVip + tienGiamVoucher;

  const totalAmount =
    booking.tong_tien !== null && booking.tong_tien !== undefined
      ? Number(booking.tong_tien)
      : paidOrLatestPayment?.so_tien !== null &&
          paidOrLatestPayment?.so_tien !== undefined
        ? Number(paidOrLatestPayment.so_tien)
        : Math.max(
            0,
            unitPrice * stayUnits * soLuongPhongDat +
              phuThuTreEm +
              phuThuThuCung -
              tongGiamGia,
          );

  const rawRoomSubtotal =
    booking.tien_phong !== null && booking.tien_phong !== undefined
      ? Number(booking.tien_phong)
      : 0;
  const tienPhong =
    rawRoomSubtotal > 0
      ? rawRoomSubtotal
      : Math.max(0, totalAmount + tongGiamGia - phuThuTreEm - phuThuThuCung);

  const rawTamTinh =
    booking.tam_tinh !== null && booking.tam_tinh !== undefined
      ? Number(booking.tam_tinh)
      : 0;
  const tamTinh =
    rawTamTinh > 0 ? rawTamTinh : tienPhong + phuThuTreEm + phuThuThuCung;

  return {
    loai_phong_id: booking.loai_phong_id ?? null,
    ten_loai_phong_snapshot:
      booking.ten_loai_phong_snapshot ??
      booking.LoaiPhong?.ten_loai_phong ??
      null,
    so_luong_phong_dat: soLuongPhongDat,
    so_nguoi_lon: soNguoiLon,
    so_tre_em: soTreEm,
    so_thu_cung: soThuCung,
    so_luong_khach: soLuongKhach,
    do_tuoi_tre_em: rawChildrenAges,
    gia_don_vi: unitPrice,
    tien_phong: tienPhong,
    phu_thu_tre_em: phuThuTreEm,
    phu_thu_thu_cung: phuThuThuCung,
    tam_tinh: tamTinh,
    hang_vip_id: booking.hang_vip_id ?? null,
    ten_hang_vip_snapshot: booking.ten_hang_vip_snapshot ?? null,
    ty_le_giam_vip: tyLeGiamVip,
    tien_giam_vip: tienGiamVip,
    voucher_id: booking.voucher_id ?? null,
    ma_voucher_snapshot: booking.ma_voucher_snapshot ?? null,
    tien_giam_voucher: tienGiamVoucher,
    tong_giam_gia: tongGiamGia,
    tong_tien: totalAmount,
  };
};
