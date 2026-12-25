import { BadRequestException } from '@nestjs/common';
import { MOCK_PAYMENT_EXPIRE_MINUTES } from 'src/common/constant/app.constant';
import { buildActiveBookingHoldWhere } from 'src/common/helpers/booking-query';
import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import {
  roomBooleanFields,
  type PaginationState,
  type RoomBooleanField,
  type RoomQueryInput,
  type RoomWhereInput,
} from '../types/room-query.types';

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 5;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const parseRoomAvailabilityBoundary = (
  raw: string,
  defaultUtc7Time: string,
): Date => {
  const trimmed = raw.trim();
  return DATE_ONLY_PATTERN.test(trimmed)
    ? new Date(`${trimmed}T${defaultUtc7Time}+07:00`)
    : new Date(trimmed);
};

export const parseSearchDateRange = (
  input: { checkIn?: string; checkOut?: string },
  now: Date = new Date(),
): { checkInDate: Date; checkOutDate: Date } | null => {
  const hasCheckIn = Boolean(input.checkIn?.trim());
  const hasCheckOut = Boolean(input.checkOut?.trim());
  if (!hasCheckIn && !hasCheckOut) {
    return null;
  }
  if (hasCheckIn !== hasCheckOut) {
    throw new BadRequestException(
      'Vui lòng chọn đầy đủ cả ngày nhận phòng và ngày trả phòng',
    );
  }

  const checkInDate = parseRoomAvailabilityBoundary(
    input.checkIn!,
    '14:00:00.000',
  );
  const checkOutDate = parseRoomAvailabilityBoundary(
    input.checkOut!,
    '12:00:00.000',
  );

  if (
    Number.isNaN(checkInDate.getTime()) ||
    Number.isNaN(checkOutDate.getTime())
  ) {
    throw new BadRequestException('Khoảng ngày tìm kiếm không hợp lệ');
  }

  if (checkOutDate.getTime() <= checkInDate.getTime()) {
    throw new BadRequestException('Ngày trả phòng phải sau ngày nhận phòng');
  }

  if (checkOutDate.getTime() <= now.getTime()) {
    throw new BadRequestException('Ngày trả phòng phải ở trong tương lai');
  }

  return { checkInDate, checkOutDate };
};

/** API công khai `GET /api/room` theo cách app mobile tải dần: 10 phòng/trang, tối đa 100 (bản đồ). */
const PUBLIC_DEFAULT_PAGE_SIZE = 10;
const PUBLIC_MAX_PAGE_SIZE = 100;

export const normalizeRoomPagination = (
  query: Pick<RoomQueryInput, 'page' | 'pageSize'>,
  options: { publicList?: boolean } = {},
): PaginationState => {
  const defaultPageSize = options.publicList
    ? PUBLIC_DEFAULT_PAGE_SIZE
    : DEFAULT_PAGE_SIZE;
  let page = Number(query.page ?? DEFAULT_PAGE);
  let pageSize = Number(query.pageSize ?? defaultPageSize);

  if (!Number.isFinite(page) || page < 1) {
    page = DEFAULT_PAGE;
  }

  if (!Number.isFinite(pageSize) || pageSize < 1) {
    pageSize = defaultPageSize;
  }

  if (options.publicList) {
    pageSize = Math.min(pageSize, PUBLIC_MAX_PAGE_SIZE);
  }

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    take: pageSize,
    hasPagination:
      options.publicList === true ||
      query.page !== undefined ||
      query.pageSize !== undefined,
  };
};

export const buildRoomWhere = (
  query: RoomQueryInput,
  now: Date = new Date(),
  options: { skipKeywordSqlFilter?: boolean } = {},
): RoomWhereInput => {
  const where = { isDeleted: false } as RoomWhereInput;
  const booleanWhere = where as unknown as Record<
    RoomBooleanField,
    boolean | null | undefined
  >;
  const andConditions: RoomWhereInput[] = [];

  const roomName = query.ten_phong?.trim();
  if (roomName && !options.skipKeywordSqlFilter) {
    // Collation utf8mb4_0900_ai_ci bỏ qua dấu thanh nhưng coi "đ" khác "d": thêm biến thể d→đ để "da lat" khớp "Đà Lạt".
    const dVariant = roomName.replace(/d/gi, 'đ');
    const keywords = dVariant === roomName ? [roomName] : [roomName, dVariant];
    andConditions.push({
      OR: keywords.flatMap((keyword) => [
        { ten_phong: { contains: keyword } },
        { ViTri: { ten_vi_tri: { contains: keyword } } },
        { ViTri: { tinh_thanh: { contains: keyword } } },
        { LoaiHinhKinhDoanh: { ten_loai: { contains: keyword } } },
      ]),
    });
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    const roomPriceFilter: Prisma.DecimalFilter<'Phong'> = {};
    const roomTypePriceFilter: Prisma.DecimalFilter<'LoaiPhong'> = {};
    if (query.minPrice !== undefined) {
      roomPriceFilter.gte = query.minPrice;
      roomTypePriceFilter.gte = query.minPrice;
    }
    if (query.maxPrice !== undefined) {
      roomPriceFilter.lte = query.maxPrice;
      roomTypePriceFilter.lte = query.maxPrice;
    }
    andConditions.push({
      OR: [
        {
          LoaiHinhKinhDoanh: { ho_tro_loai_phong: false },
          gia_tien: roomPriceFilter,
        },
        {
          LoaiHinhKinhDoanh: { ho_tro_loai_phong: true },
          LoaiPhong: {
            some: {
              isDeleted: false,
              trang_thai: 'ACTIVE',
              gia_tien: roomTypePriceFilter,
            },
          },
        },
      ],
    });
  }

  if (query.khach !== undefined) {
    andConditions.push({
      OR: [
        { khach: { gte: query.khach } },
        {
          LoaiHinhKinhDoanh: { ho_tro_loai_phong: true },
          LoaiPhong: {
            some: {
              isDeleted: false,
              trang_thai: 'ACTIVE',
            },
          },
        },
      ],
    });
  }

  if (query.so_phong !== undefined && query.so_phong > 1) {
    const requestedRooms = Math.trunc(query.so_phong);
    andConditions.push({
      OR: [
        {
          LoaiHinhKinhDoanh: { ho_tro_loai_phong: false },
          phong_ngu: { gte: requestedRooms },
        },
        {
          LoaiHinhKinhDoanh: { ho_tro_loai_phong: true },
          LoaiPhong: {
            some: {
              isDeleted: false,
              trang_thai: 'ACTIVE',
              so_luong_phong: { gte: requestedRooms },
            },
          },
        },
      ],
    });
  }

  if (query.phong_ngu !== undefined) {
    where.phong_ngu = { gte: query.phong_ngu };
  }

  if (query.phong_tam !== undefined) {
    where.phong_tam = { gte: query.phong_tam };
  }

  if (query.giuong !== undefined) {
    andConditions.push({
      OR: [
        {
          LoaiHinhKinhDoanh: { ho_tro_loai_phong: false },
          giuong: { gte: query.giuong },
        },
        {
          LoaiHinhKinhDoanh: { ho_tro_loai_phong: true },
          LoaiPhong: {
            some: {
              isDeleted: false,
              trang_thai: 'ACTIVE',
              so_giuong: { gte: query.giuong },
            },
          },
        },
      ],
    });
  }

  const locationId = query.id_vi_tri ?? query.vi_tri_Id;
  if (locationId !== undefined) {
    where.vi_tri_Id = locationId;
  }

  if (query.loai_hinh_id !== undefined) {
    where.loai_hinh_id = query.loai_hinh_id;
  }

  if (query.trang_thai !== undefined) {
    where.trang_thai = query.trang_thai;
  }

  roomBooleanFields.forEach((field) => {
    const value = query[field];

    if (value !== undefined) {
      booleanWhere[field] = value;
    }
  });

  if (query.so_thu_cung !== undefined) {
    if (!Number.isInteger(query.so_thu_cung) || query.so_thu_cung < 0) {
      throw new BadRequestException(
        'Số thú cưng phải là số nguyên lớn hơn hoặc bằng 0',
      );
    }
    if (query.so_thu_cung > 0) {
      where.cho_phep_thu_cung = true;
      andConditions.push({
        OR: [
          { so_thu_cung_toi_da: { gte: query.so_thu_cung } },
          {
            LoaiHinhKinhDoanh: { ho_tro_loai_phong: true },
            LoaiPhong: {
              some: {
                isDeleted: false,
                trang_thai: 'ACTIVE',
                cho_phep_thu_cung: true,
                so_thu_cung_toi_da: { gte: 1 },
              },
            },
          },
        ],
      });
    }
  }

  const dateRange = parseSearchDateRange(
    { checkIn: query.checkIn, checkOut: query.checkOut },
    now,
  );
  if (dateRange) {
    const { checkInDate, checkOutDate } = dateRange;
    andConditions.push({
      OR: [
        {
          LoaiHinhKinhDoanh: {
            ho_tro_loai_phong: true,
          },
          LoaiPhong: {
            some: {
              isDeleted: false,
              trang_thai: 'ACTIVE',
            },
          },
        },
        {
          LoaiHinhKinhDoanh: {
            ho_tro_loai_phong: false,
          },
          DatPhong: {
            none: {
              isDeleted: false,
              ...buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
              AND: [
                { ngay_den: { lt: checkOutDate } },
                { ngay_di: { gt: checkInDate } },
              ],
            },
          },
        },
      ],
    });
  }

  if (andConditions.length > 0) {
    where.AND = andConditions;
  }

  return where;
};

/** Kiểm tra và chuẩn hóa chính sách thú cưng khớp ràng buộc Phong_chk_pet_policy trên DB. */
export const resolveAndValidateRoomPetPolicy = (input: {
  cho_phep_thu_cung?: boolean;
  so_thu_cung_toi_da?: number;
  fallbackAllowed?: boolean;
  fallbackMaxPets?: number;
}): { cho_phep_thu_cung: boolean; so_thu_cung_toi_da: number } => {
  if (
    input.so_thu_cung_toi_da !== undefined &&
    (!Number.isInteger(input.so_thu_cung_toi_da) ||
      input.so_thu_cung_toi_da < 0 ||
      input.so_thu_cung_toi_da > 255)
  ) {
    throw new BadRequestException(
      'Số thú cưng tối đa phải là số nguyên từ 0 đến 255',
    );
  }

  const allowed =
    input.cho_phep_thu_cung !== undefined
      ? input.cho_phep_thu_cung
      : input.so_thu_cung_toi_da !== undefined
        ? input.so_thu_cung_toi_da > 0
        : (input.fallbackAllowed ?? (input.fallbackMaxPets ?? 0) > 0);

  if (!allowed) {
    if (
      input.so_thu_cung_toi_da !== undefined &&
      input.so_thu_cung_toi_da > 0
    ) {
      throw new BadRequestException(
        'Khi không cho phép thú cưng, số thú cưng tối đa phải bằng 0',
      );
    }

    return {
      cho_phep_thu_cung: false,
      so_thu_cung_toi_da: 0,
    };
  }

  const maxPets = input.so_thu_cung_toi_da ?? input.fallbackMaxPets ?? 0;

  if (!Number.isInteger(maxPets) || maxPets < 1 || maxPets > 255) {
    throw new BadRequestException(
      'Khi cho phép thú cưng, số thú cưng tối đa phải từ 1 đến 255',
    );
  }

  return {
    cho_phep_thu_cung: true,
    so_thu_cung_toi_da: maxPets,
  };
};
