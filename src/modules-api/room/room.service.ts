import { createHash } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { MOCK_PAYMENT_EXPIRE_MINUTES } from 'src/common/constant/app.constant';
import { RoomDto } from './dto/room.dto';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import {
  deleteImageFromCloudinary,
  deleteMultipleImagesFromCloudinary,
  MAX_ROOM_IMAGES,
  uploadMultipleImagesToCloudinary,
} from 'src/common/multer/cloud.config';
import { QueryRoomDto } from './dto/query-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { UpdateImagesOrderDto } from './dto/update-images-order.dto';
import {
  CreateRoomTypeDto,
  QueryRoomAvailabilityDto,
  UpdateRoomTypeDto,
} from './dto/room-type.dto';
import { ReplaceSleepingAreasDto } from './dto/sleeping-area.dto';
import {
  buildQueryPrismaRoom,
  getBusinessTypeSearchAliases,
  matchesAllSearchTokens,
  parseSearchDateRange,
  resolveAndValidateRoomPetPolicy,
} from 'src/common/helpers/room-query';
import {
  buildActiveBookingHoldWhere,
  calculatePeakFutureOccupiedRooms,
  classifyBookingAvailabilityBlock,
  computeFullyBookedRangesWithStatus,
  computeRoomTypeOccupancySegments,
  lockRoomForBooking,
  lockRoomTypeForBooking,
  summarizeRoomTypeOccupancyInRange,
  type AvailabilityBlockType,
  type AvailabilityRangeWithStatus,
} from 'src/common/helpers/booking-query';
import type { AuthUser } from 'src/common/types/auth-user.type';
import { NotificationsService } from '../notifications/notifications.service';

const MAX_ROOM_TYPE_IMAGES = 5;

const roomImagesInclude = {
  include: {
    HinhAnh: true,
  },
  orderBy: {
    thu_tu: 'asc' as const,
  },
};

const roomTypeImagesInclude = {
  include: {
    HinhAnh: true,
  },
  orderBy: {
    thu_tu: 'asc' as const,
  },
};

const activeRoomTypesInclude = {
  where: {
    isDeleted: false,
    trang_thai: 'ACTIVE' as const,
  },
  include: {
    HinhAnhLoaiPhong: roomTypeImagesInclude,
  },
  orderBy: [
    { thu_tu: 'asc' as const },
    { gia_tien: 'asc' as const },
    { id: 'asc' as const },
  ],
};

const allNonDeletedRoomTypesInclude = {
  where: {
    isDeleted: false,
  },
  include: {
    HinhAnhLoaiPhong: roomTypeImagesInclude,
  },
  orderBy: [
    { thu_tu: 'asc' as const },
    { gia_tien: 'asc' as const },
    { id: 'asc' as const },
  ],
};

const sleepingAreasInclude = {
  include: {
    GiuongKhuVuc: { orderBy: { id: 'asc' as const } },
  },
  orderBy: [{ thu_tu: 'asc' as const }, { id: 'asc' as const }],
};

/** Hồ bơi riêng chỉ có nghĩa khi chỗ ở có hồ bơi; mặc định coi là hồ bơi dùng chung. */
export function normalizePrivatePool(
  hoBoi: boolean | null | undefined,
  hoBoiRieng: boolean | undefined,
): boolean {
  return Boolean(hoBoi) && Boolean(hoBoiRieng);
}

const activeRoomCommentsInclude = {
  where: {
    isDeleted: false,
  },
  orderBy: {
    id: 'desc' as const,
  },
} as const;

const publicHostFilter = {
  isDeleted: false,
  roleId: 3,
} as const;

@Injectable()
export class RoomService {
  private readonly logger = new Logger(RoomService.name);

  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  private async assertRoomImageCapacity(roomId: number, incomingCount: number) {
    if (incomingCount <= 0) {
      return;
    }

    const existingCount = await this.prisma.hinhAnhPhong.count({
      where: { ma_phong: roomId },
    });

    if (existingCount + incomingCount > MAX_ROOM_IMAGES) {
      const remaining = Math.max(0, MAX_ROOM_IMAGES - existingCount);
      if (remaining === 0) {
        throw new BadRequestException(
          `Mỗi phòng tối đa ${MAX_ROOM_IMAGES} hình ảnh. Phòng hiện đã đủ ${MAX_ROOM_IMAGES} ảnh, vui lòng xóa bớt ảnh cũ trước khi thêm mới.`,
        );
      }
      throw new BadRequestException(
        `Mỗi phòng tối đa ${MAX_ROOM_IMAGES} hình ảnh (hiện có ${existingCount} ảnh, chỉ có thể thêm tối đa ${remaining} ảnh).`,
      );
    }
  }

  private assertNoDuplicateImageFiles(files?: Express.Multer.File[]) {
    if (!files || files.length <= 1) {
      return;
    }

    const seenHashes = new Set<string>();
    for (const file of files) {
      if (!file?.buffer) continue;
      const hash = createHash('sha256').update(file.buffer).digest('hex');
      if (seenHashes.has(hash)) {
        throw new BadRequestException(
          'Danh sách tải lên có hình ảnh bị trùng lặp. Vui lòng bỏ chọn ảnh giống nhau.',
        );
      }
      seenHashes.add(hash);
    }
  }

  async createRoom(
    body: RoomDto,
    userId: number,
    files?: Express.Multer.File[],
  ) {
    const {
      ten_phong,
      khach,
      phong_ngu,
      giuong,
      phong_tam,
      mo_ta,
      gia_tien,
      phu_thu_tre_em,
      phu_thu_thu_cung,
      may_giat,
      ban_la,
      ti_vi,
      dieu_hoa,
      wifi,
      bep,
      do_xe,
      ho_boi,
      cho_phep_thu_cung,
      so_thu_cung_toi_da,
      id_vi_tri,
      loai_hinh_id,
      dien_tich,
      so_tang,
      vi_tri_tang,
      ho_boi_rieng,
      chu_nha_o_cung,
      tu_lanh,
      dung_cu_nau_an,
      bbq,
      khu_vui_choi_tre_em,
      tien_ich_tre_em,
      phong_khach,
      phong_an,
      ban_cong,
      san_vuon,
    } = body;

    const petPolicy = resolveAndValidateRoomPetPolicy({
      cho_phep_thu_cung,
      so_thu_cung_toi_da,
    });

    const [existingRoom, location, businessType] = await Promise.all([
      this.prisma.phong.findFirst({
        where: {
          ten_phong: ten_phong,
          vi_tri_Id: id_vi_tri,
          isDeleted: false,
        },
      }),
      this.prisma.viTri.findFirst({
        where: {
          id: id_vi_tri,
          isDeleted: false,
        },
      }),
      this.prisma.loaiHinhKinhDoanh.findFirst({
        where: {
          id: loai_hinh_id,
          isDeleted: false,
        },
      }),
    ]);

    if (existingRoom) {
      throw new BadRequestException('Tên phòng đã tồn tại trong vị trí này');
    }

    if (!location) {
      throw new BadRequestException('Vị trí không tồn tại');
    }

    if (!businessType) {
      throw new BadRequestException('Loại hình kinh doanh không tồn tại');
    }

    if (files && files.length > 0) {
      this.assertNoDuplicateImageFiles(files);
    }

    const uploadedUrls =
      files && files.length > 0
        ? await uploadMultipleImagesToCloudinary(files)
        : [];

    let newRoom;
    try {
      newRoom = await this.prisma.$transaction(async (tx) => {
        const createdRoom = await tx.phong.create({
          data: {
            ten_phong: ten_phong,
            khach: khach,
            phong_ngu: phong_ngu,
            giuong: giuong,
            phong_tam: phong_tam,
            mo_ta: mo_ta,
            gia_tien: gia_tien,
            phu_thu_tre_em: Math.max(0, Number(phu_thu_tre_em ?? 0)),
            phu_thu_thu_cung: petPolicy.cho_phep_thu_cung
              ? Math.max(0, Number(phu_thu_thu_cung ?? 0))
              : 0,
            may_giat: may_giat,
            ban_la: ban_la,
            ti_vi: ti_vi,
            dieu_hoa: dieu_hoa,
            wifi: wifi,
            bep: bep,
            do_xe: do_xe,
            ho_boi: ho_boi,
            ho_boi_rieng: normalizePrivatePool(ho_boi, ho_boi_rieng),
            chu_nha_o_cung: chu_nha_o_cung ?? false,
            tu_lanh: tu_lanh ?? false,
            dung_cu_nau_an: dung_cu_nau_an ?? false,
            bbq: bbq ?? false,
            khu_vui_choi_tre_em: khu_vui_choi_tre_em ?? false,
            tien_ich_tre_em: tien_ich_tre_em ?? false,
            phong_khach: phong_khach ?? false,
            phong_an: phong_an ?? false,
            ban_cong: ban_cong ?? false,
            san_vuon: san_vuon ?? false,
            dien_tich: dien_tich ?? null,
            so_tang: so_tang ?? null,
            vi_tri_tang: vi_tri_tang ?? null,
            cho_phep_thu_cung: petPolicy.cho_phep_thu_cung,
            so_thu_cung_toi_da: petPolicy.so_thu_cung_toi_da,
            hinh_anh: uploadedUrls[0] ?? undefined,
            vi_tri_Id: id_vi_tri,
            loai_hinh_id,
            host_id: userId,
            // D3: phòng mới chờ Admin duyệt trước khi hiển thị cho khách.
            trang_thai: 'pending',
          },
        });

        for (let index = 0; index < uploadedUrls.length; index++) {
          const imageRecord = await tx.hinhAnh.create({
            data: {
              url_anh: uploadedUrls[index],
            },
          });

          await tx.hinhAnhPhong.create({
            data: {
              ma_phong: createdRoom.id,
              ma_hinh_anh: imageRecord.id,
              la_anh_dai_dien: index === 0,
              thu_tu: index + 1,
            },
          });
        }

        return tx.phong.findUniqueOrThrow({
          where: { id: createdRoom.id },
          include: {
            ViTri: true,
            LoaiHinhKinhDoanh: true,
            HinhAnhPhong: roomImagesInclude,
            LoaiPhong: allNonDeletedRoomTypesInclude,
          },
        });
      });
    } catch (error) {
      if (uploadedUrls.length > 0) {
        await deleteMultipleImagesFromCloudinary(uploadedUrls);
      }
      throw error;
    }

    await Promise.all([
      this.notifications.create({
        userId,
        type: 'room_created',
        title: 'Phòng mới đang chờ duyệt',
        content: `Phòng ${newRoom.ten_phong} đã được tạo và sẽ hiển thị cho khách sau khi Quản trị viên duyệt.`,
        path: '/app/host/rooms',
      }),
      this.notifications.notifyAdmins({
        type: 'room_created',
        title: 'Có phòng mới chờ duyệt',
        content: `Host vừa tạo phòng ${newRoom.ten_phong}, vui lòng kiểm tra và duyệt.`,
        path: `/app/admin/rooms/${newRoom.id}`,
      }),
    ]);

    return newRoom;
  }

  private computeRoomRatingStats(
    comments: Array<{ sao_binh_luan?: number | null }> | undefined,
  ): { average: number | null; count: number } {
    if (!Array.isArray(comments) || comments.length === 0) {
      return { average: null, count: 0 };
    }
    let totalStars = 0;
    let validCount = 0;
    for (const item of comments) {
      const stars = Number(item?.sao_binh_luan);
      if (Number.isFinite(stars) && stars > 0) {
        totalStars += Math.min(5, Math.max(1, stars));
        validCount++;
      }
    }
    if (validCount === 0) {
      return { average: null, count: 0 };
    }
    return { average: totalStars / validCount, count: validCount };
  }

  private matchesRoomSearchKeyword(
    room: {
      ten_phong?: string | null;
      dia_chi_chi_tiet?: string | null;
      ViTri?: {
        ten_vi_tri?: string | null;
        tinh_thanh?: string | null;
        quoc_gia?: string | null;
      } | null;
      LoaiHinhKinhDoanh?: { ten_loai?: string | null } | null;
      LoaiPhong?: Array<{ ten_loai_phong?: string | null }> | null;
    },
    keyword?: string | null,
  ): boolean {
    const trimmed = keyword?.trim();
    if (!trimmed) return true;
    const typeAliases = getBusinessTypeSearchAliases(
      room.LoaiHinhKinhDoanh?.ten_loai,
    );
    const roomTypeNames = (room.LoaiPhong ?? []).map((rt) => rt.ten_loai_phong);
    return matchesAllSearchTokens(trimmed, [
      room.ten_phong,
      room.dia_chi_chi_tiet,
      room.ViTri?.ten_vi_tri,
      room.ViTri?.tinh_thanh,
      room.ViTri?.quoc_gia,
      room.LoaiHinhKinhDoanh?.ten_loai,
      ...typeAliases,
      ...roomTypeNames,
    ]);
  }

  private resolveEffectiveRoomPrice(
    room: {
      gia_tien: unknown;
      LoaiHinhKinhDoanh?: { ho_tro_loai_phong?: boolean | null } | null;
      LoaiPhong?: Array<{ gia_tien: unknown }> | null;
    },
    matchedHotelTypes?: Array<{ gia_tien: unknown }>,
  ): number {
    if (room.LoaiHinhKinhDoanh?.ho_tro_loai_phong === true) {
      const source =
        matchedHotelTypes && matchedHotelTypes.length > 0
          ? matchedHotelTypes
          : (room.LoaiPhong ?? []);
      const validPrices = source
        .map((rt) => Number(rt.gia_tien))
        .filter((price) => Number.isFinite(price) && price > 0);
      if (validPrices.length > 0) {
        return Math.min(...validPrices);
      }
    }
    const basePrice = Number(room.gia_tien ?? 0);
    return Number.isFinite(basePrice) ? basePrice : 0;
  }

  private async filterHotelCandidatesByAvailability<
    T extends {
      id: number;
      gia_tien: unknown;
      LoaiHinhKinhDoanh?: { ho_tro_loai_phong?: boolean | null } | null;
      LoaiPhong?: Array<{
        id: number;
        so_luong_phong: number;
        gia_tien: unknown;
        so_khach_toi_da: number;
        so_giuong?: number | null;
        cho_phep_thu_cung: boolean;
        so_thu_cung_toi_da: number;
      }>;
    },
  >(
    rooms: T[],
    query: QueryRoomDto,
    dateRange: { checkInDate: Date; checkOutDate: Date } | null,
    now: Date,
  ): Promise<{
    items: T[];
    matchedTypesByRoomId: Map<number, NonNullable<T['LoaiPhong']>>;
  }> {
    const matchedTypesByRoomId = new Map<number, NonNullable<T['LoaiPhong']>>();
    const hotelRooms = rooms.filter(
      (room) => room.LoaiHinhKinhDoanh?.ho_tro_loai_phong === true,
    );
    if (hotelRooms.length === 0) {
      return { items: rooms, matchedTypesByRoomId };
    }

    const roomTypeIds = hotelRooms.flatMap((room) =>
      (room.LoaiPhong ?? []).map((rt) => rt.id),
    );
    if (roomTypeIds.length === 0) {
      return {
        items: rooms.filter(
          (room) => room.LoaiHinhKinhDoanh?.ho_tro_loai_phong !== true,
        ),
        matchedTypesByRoomId,
      };
    }

    const overlappingHolds = dateRange
      ? await this.prisma.datPhong.findMany({
          where: {
            isDeleted: false,
            loai_phong_id: { in: roomTypeIds },
            ...buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
            AND: [
              { ngay_den: { lt: dateRange.checkOutDate } },
              { ngay_di: { gt: dateRange.checkInDate } },
            ],
          },
          select: {
            loai_phong_id: true,
            ngay_den: true,
            ngay_di: true,
            so_luong_phong_dat: true,
            trang_thai: true,
            het_han_giu_cho: true,
            createdAt: true,
            ThanhToan: {
              where: { isDeleted: false },
              select: { trang_thai: true, expired_at: true },
            },
          },
        })
      : [];

    const holdsByTypeId = new Map<number, typeof overlappingHolds>();
    for (const hold of overlappingHolds) {
      if (hold.loai_phong_id == null) continue;
      const list = holdsByTypeId.get(hold.loai_phong_id) ?? [];
      list.push(hold);
      holdsByTypeId.set(hold.loai_phong_id, list);
    }

    const requestedRooms = Math.max(1, Math.trunc(query.so_phong ?? 1));
    const requirePets =
      query.cho_phep_thu_cung === true ||
      (query.so_thu_cung !== undefined && query.so_thu_cung > 0);
    const minPets = Math.max(1, Math.trunc(query.so_thu_cung ?? 1));

    const items = rooms.filter((room) => {
      if (room.LoaiHinhKinhDoanh?.ho_tro_loai_phong !== true) {
        return true;
      }

      const activeTypes = room.LoaiPhong ?? [];
      if (activeTypes.length === 0) {
        return false;
      }

      const matchingTypes = activeTypes.filter((rt) => {
        const holds = holdsByTypeId.get(rt.id) ?? [];
        const remainingRooms = dateRange
          ? summarizeRoomTypeOccupancyInRange(
              holds,
              rt.so_luong_phong,
              dateRange.checkInDate,
              dateRange.checkOutDate,
              now,
              MOCK_PAYMENT_EXPIRE_MINUTES,
            ).remaining_rooms
          : Math.max(0, rt.so_luong_phong);
        if (remainingRooms < requestedRooms) {
          return false;
        }

        const rtPrice = Number(rt.gia_tien ?? 0);
        if (query.minPrice !== undefined && rtPrice < query.minPrice) {
          return false;
        }
        if (query.maxPrice !== undefined && rtPrice > query.maxPrice) {
          return false;
        }
        if (
          query.khach !== undefined &&
          rt.so_khach_toi_da * remainingRooms < query.khach
        ) {
          return false;
        }
        if (
          query.giuong !== undefined &&
          Number(rt.so_giuong ?? 0) < query.giuong
        ) {
          return false;
        }
        if (requirePets) {
          if (
            !rt.cho_phep_thu_cung ||
            rt.so_thu_cung_toi_da * remainingRooms < minPets
          ) {
            return false;
          }
        }
        return true;
      });

      if (matchingTypes.length === 0) {
        return false;
      }

      matchedTypesByRoomId.set(
        room.id,
        matchingTypes as NonNullable<T['LoaiPhong']>,
      );
      return true;
    });

    return { items, matchedTypesByRoomId };
  }

  async findAllRooms(query: QueryRoomDto) {
    const now = new Date();
    const hasKeyword = Boolean(query.ten_phong?.trim());
    const {
      skip,
      page,
      pageSize,
      where: baseWhere,
      hasPagination,
      take,
    } = buildQueryPrismaRoom(query, {
      publicList: true,
      skipKeywordSqlFilter: hasKeyword,
    });
    const searchDateRange = parseSearchDateRange(
      { checkIn: query.checkIn, checkOut: query.checkOut },
      now,
    );
    const where = {
      ...baseWhere,
      trang_thai: 'approved' as const,
      NguoiDung: publicHostFilter,
    };

    const include = {
      ViTri: true,
      BinhLuan: activeRoomCommentsInclude,
      LoaiHinhKinhDoanh: true,
      HinhAnhPhong: roomImagesInclude,
      LoaiPhong: activeRoomTypesInclude,
    };

    const orderBy: any =
      query.sort === 'price_asc'
        ? [{ gia_tien: 'asc' }, { createdAt: 'desc' }]
        : query.sort === 'price_desc'
          ? [{ gia_tien: 'desc' }, { createdAt: 'desc' }]
          : { createdAt: 'desc' };

    const needsHotelPostFilter =
      searchDateRange !== null ||
      query.minPrice !== undefined ||
      query.maxPrice !== undefined ||
      query.khach !== undefined ||
      (query.so_phong !== undefined && query.so_phong > 1) ||
      query.giuong !== undefined ||
      query.cho_phep_thu_cung === true ||
      (query.so_thu_cung !== undefined && query.so_thu_cung > 0);

    const needsComputedSort =
      query.sort === 'rating_desc' ||
      query.sort === 'price_asc' ||
      query.sort === 'price_desc';

    if (hasKeyword || needsHotelPostFilter || needsComputedSort) {
      const allMatched = await this.prisma.phong.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include,
      });

      const keywordMatched = hasKeyword
        ? allMatched.filter((room) =>
            this.matchesRoomSearchKeyword(room, query.ten_phong),
          )
        : allMatched;

      const { items: filtered, matchedTypesByRoomId } = needsHotelPostFilter
        ? await this.filterHotelCandidatesByAvailability(
            keywordMatched,
            query,
            searchDateRange,
            now,
          )
        : {
            items: keywordMatched,
            matchedTypesByRoomId: new Map<
              number,
              (typeof allMatched)[number]['LoaiPhong']
            >(),
          };

      const sorted =
        query.sort === 'rating_desc'
          ? [...filtered].sort((a, b) => {
              const statsA = this.computeRoomRatingStats(a.BinhLuan);
              const statsB = this.computeRoomRatingStats(b.BinhLuan);
              const avgDiff = (statsB.average ?? -1) - (statsA.average ?? -1);
              if (avgDiff !== 0) return avgDiff;
              const countDiff = statsB.count - statsA.count;
              if (countDiff !== 0) return countDiff;
              return b.createdAt.getTime() - a.createdAt.getTime();
            })
          : query.sort === 'price_asc' || query.sort === 'price_desc'
            ? [...filtered].sort((a, b) => {
                const priceA = this.resolveEffectiveRoomPrice(
                  a,
                  matchedTypesByRoomId.get(a.id),
                );
                const priceB = this.resolveEffectiveRoomPrice(
                  b,
                  matchedTypesByRoomId.get(b.id),
                );
                const diff =
                  query.sort === 'price_asc'
                    ? priceA - priceB
                    : priceB - priceA;
                if (diff !== 0) return diff;
                return b.createdAt.getTime() - a.createdAt.getTime();
              })
            : filtered;

      const totalItem = sorted.length;
      const pagedItems = hasPagination
        ? sorted.slice(skip, skip + take)
        : sorted;
      const items = await this.attachBookingCounts(pagedItems);
      const totalPage = hasPagination ? Math.ceil(totalItem / pageSize) : 1;

      return {
        message: 'Lấy danh sách phòng thành công',
        totalItem,
        totalPage,
        page: hasPagination ? page : 1,
        pageSize: hasPagination ? pageSize : totalItem,
        items,
      };
    }

    const queryOptions: any = {
      where,
      orderBy,
      include,
    };

    if (hasPagination) {
      queryOptions.skip = skip;
      queryOptions.take = take;
    }

    const [rawItems, totalItem] = await Promise.all([
      this.prisma.phong.findMany(queryOptions),
      this.prisma.phong.count({ where }),
    ]);

    const items = await this.attachBookingCounts(rawItems);
    const totalPage = hasPagination ? Math.ceil(totalItem / pageSize) : 1;

    return {
      message: 'Lấy danh sách phòng thành công',
      totalItem,
      totalPage,
      page: hasPagination ? page : 1,
      pageSize: hasPagination ? pageSize : totalItem,
      items,
    };
  }

  private async attachBookingCounts<T extends { id: number }>(
    rooms: T[],
  ): Promise<Array<T & { so_luot_dat: number }>> {
    if (rooms.length === 0) return [];
    const roomIds = rooms.map((room) => room.id);
    const bookingCountByRoomId = new Map<number, number>();
    if (
      this.prisma?.datPhong &&
      typeof this.prisma.datPhong.groupBy === 'function'
    ) {
      const grouped = await this.prisma.datPhong.groupBy({
        by: ['ma_phong'],
        where: {
          ma_phong: { in: roomIds },
          isDeleted: false,
          trang_thai: { in: ['confirmed', 'checked_in', 'completed'] },
        },
        _count: { _all: true },
      });
      for (const row of grouped) {
        bookingCountByRoomId.set(row.ma_phong, row._count._all);
      }
    }
    return rooms.map((room) => ({
      ...room,
      so_luot_dat: bookingCountByRoomId.get(room.id) ?? 0,
    }));
  }

  /**
   * Lấy danh sách gọn các phòng đề xuất tiêu biểu trên Trang chủ:
   * ưu tiên đại diện các mô hình kinh doanh được đặt nhiều nhất (`DatPhong` hiệu lực)
   * rồi điền tiếp theo số lượt đặt giảm dần.
   */
  async getFeaturedHomeRooms(rawLimit?: number) {
    const parsedLimit = Number(rawLimit ?? 6);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(12, Math.max(1, Math.trunc(parsedLimit)))
      : 6;

    const approvedRooms = await this.prisma.phong.findMany({
      where: {
        isDeleted: false,
        trang_thai: 'approved',
        NguoiDung: publicHostFilter,
      },
      orderBy: { createdAt: 'desc' },
      include: {
        ViTri: true,
        BinhLuan: activeRoomCommentsInclude,
        LoaiHinhKinhDoanh: true,
        HinhAnhPhong: roomImagesInclude,
        LoaiPhong: activeRoomTypesInclude,
      },
    });

    const withCounts = await this.attachBookingCounts(approvedRooms);

    const compareRooms = (
      a: (typeof withCounts)[number],
      b: (typeof withCounts)[number],
    ) => {
      const bookingDiff = b.so_luot_dat - a.so_luot_dat;
      if (bookingDiff !== 0) return bookingDiff;
      const statsA = this.computeRoomRatingStats(a.BinhLuan);
      const statsB = this.computeRoomRatingStats(b.BinhLuan);
      const ratingDiff = (statsB.average ?? -1) - (statsA.average ?? -1);
      if (ratingDiff !== 0) return ratingDiff;
      return b.createdAt.getTime() - a.createdAt.getTime();
    };

    const byBusinessType = new Map<
      number,
      Array<(typeof withCounts)[number]>
    >();
    for (const room of withCounts) {
      const bucket = byBusinessType.get(room.loai_hinh_id) ?? [];
      bucket.push(room);
      byBusinessType.set(room.loai_hinh_id, bucket);
    }

    for (const bucket of byBusinessType.values()) {
      bucket.sort(compareRooms);
    }

    // Sắp xếp các mô hình theo lượt đặt cao nhất / tổng lượt đặt giảm dần.
    const rankedBuckets = [...byBusinessType.values()].sort((a, b) => {
      const topDiff = (b[0]?.so_luot_dat ?? 0) - (a[0]?.so_luot_dat ?? 0);
      if (topDiff !== 0) return topDiff;
      const sumA = a.reduce((acc, item) => acc + item.so_luot_dat, 0);
      const sumB = b.reduce((acc, item) => acc + item.so_luot_dat, 0);
      return sumB - sumA;
    });

    const selected: Array<(typeof withCounts)[number]> = [];
    const selectedIds = new Set<number>();

    // Vòng 1: chọn đại diện số 1 của từng mô hình kinh doanh tiêu biểu.
    for (const bucket of rankedBuckets) {
      if (selected.length >= limit) break;
      const topRoom = bucket[0];
      if (topRoom && !selectedIds.has(topRoom.id)) {
        selected.push(topRoom);
        selectedIds.add(topRoom.id);
      }
    }

    // Vòng 2: điền tiếp các phòng được đặt nhiều tiếp theo cho đủ `limit`.
    if (selected.length < limit) {
      const remaining = [...withCounts]
        .filter((room) => !selectedIds.has(room.id))
        .sort(compareRooms);
      for (const room of remaining) {
        if (selected.length >= limit) break;
        selected.push(room);
        selectedIds.add(room.id);
      }
    }

    selected.sort(compareRooms);

    return {
      message: 'Lấy danh sách phòng đề xuất nổi bật thành công',
      totalItem: selected.length,
      items: selected,
    };
  }

  async findAllRoomsAdmin(query: QueryRoomDto) {
    const { skip, take, page, pageSize, hasPagination, where } =
      buildQueryPrismaRoom(query);
    const effectiveSkip = hasPagination ? skip : (page - 1) * pageSize;
    const effectiveTake = hasPagination ? take : pageSize;

    const [items, totalItem] = await Promise.all([
      this.prisma.phong.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: effectiveSkip,
        take: effectiveTake,
        include: {
          ViTri: true,
          BinhLuan: activeRoomCommentsInclude,
          LoaiHinhKinhDoanh: true,
          HinhAnhPhong: roomImagesInclude,
          LoaiPhong: allNonDeletedRoomTypesInclude,
          NguoiDung: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              avatar: true,
              roleId: true,
              isDeleted: true,
            },
          },
        },
      }),
      this.prisma.phong.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách phòng quản trị thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items,
    };
  }

  async getBusinessTypes() {
    const items = await this.prisma.loaiHinhKinhDoanh.findMany({
      where: {
        isDeleted: false,
      },
      select: {
        id: true,
        ten_loai: true,
        ho_tro_loai_phong: true,
      },
      orderBy: {
        id: 'asc',
      },
    });

    return {
      message: 'Lấy danh sách loại hình kinh doanh thành công',
      items,
    };
  }

  async findRoomsByLocationId(id_vi_tri: number) {
    const location = await this.prisma.viTri.findFirst({
      where: {
        id: id_vi_tri,
        isDeleted: false,
      },
    });

    if (!location) {
      throw new BadRequestException('Không tìm thấy vị trí');
    }

    const items = await this.prisma.phong.findMany({
      where: {
        vi_tri_Id: id_vi_tri,
        isDeleted: false,
        trang_thai: 'approved',
        NguoiDung: publicHostFilter,
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        ViTri: true,
        BinhLuan: activeRoomCommentsInclude,
        LoaiHinhKinhDoanh: true,
        HinhAnhPhong: roomImagesInclude,
        LoaiPhong: activeRoomTypesInclude,
      },
    });

    return {
      message: 'Lấy danh sách phòng theo vị trí thành công',
      totalItem: items.length,
      items,
    };
  }

  async findRoomsByName(query: QueryRoomDto) {
    const roomName = query.ten_phong?.trim();

    if (!roomName) {
      throw new BadRequestException('Vui lòng nhập ten_phong để tìm kiếm');
    }

    let page = Number(query.page ?? 1);
    let pageSize = Number(query.pageSize ?? 5);

    if (!Number.isFinite(page) || page < 1) page = 1;
    if (!Number.isFinite(pageSize) || pageSize < 1) pageSize = 5;

    const hasPagination =
      query.page !== undefined || query.pageSize !== undefined;

    const skip = (page - 1) * pageSize;
    const where = {
      isDeleted: false,
      trang_thai: 'approved' as const,
      NguoiDung: publicHostFilter,
    };

    const allApproved = await this.prisma.phong.findMany({
      where,
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        ViTri: true,
        BinhLuan: activeRoomCommentsInclude,
        LoaiHinhKinhDoanh: true,
        HinhAnhPhong: roomImagesInclude,
        LoaiPhong: activeRoomTypesInclude,
      },
    });

    const matched = allApproved.filter((room) =>
      this.matchesRoomSearchKeyword(room, roomName),
    );
    const totalItem = matched.length;
    const items = hasPagination
      ? matched.slice(skip, skip + pageSize)
      : matched;
    const totalPage = hasPagination ? Math.ceil(totalItem / pageSize) : 1;

    return {
      message: 'Lấy danh sách phòng theo tên thành công',
      totalItem,
      totalPage,
      page: hasPagination ? page : 1,
      pageSize: hasPagination ? pageSize : totalItem,
      items,
    };
  }

  async findRoomsById(id: number, includeInactiveRoomTypes = false) {
    const existingRoom = await this.prisma.phong.findFirst({
      where: {
        id: id,
        isDeleted: false,
        NguoiDung: {
          isDeleted: false,
        },
      },
      include: {
        BinhLuan: activeRoomCommentsInclude,
        ViTri: true,
        LoaiHinhKinhDoanh: true,
        HinhAnhPhong: roomImagesInclude,
        LoaiPhong: includeInactiveRoomTypes
          ? allNonDeletedRoomTypesInclude
          : activeRoomTypesInclude,
        KhuVucNgu: sleepingAreasInclude,
        NguoiDung: {
          select: {
            id: true,
            name: true,
            avatar: true,
            createdAt: true,
          },
        },
      },
    });
    if (!existingRoom) {
      throw new BadRequestException('không tìm thấy phòng');
    }
    return {
      message: 'lấy chi tiết phòng thành công',
      item: existingRoom,
    };
  }

  async updateRooms(
    body: UpdateRoomDto,
    userId: number,
    id: number,
    files?: Express.Multer.File[],
  ) {
    const existingRoom = await this.prisma.phong.findFirst({
      where: {
        id,
        host_id: userId,
        isDeleted: false,
      },
      include: {
        LoaiHinhKinhDoanh: {
          select: {
            id: true,
            ho_tro_loai_phong: true,
          },
        },
        _count: { select: { KhuVucNgu: true } },
      },
    });

    if (!existingRoom) {
      throw new BadRequestException('không tìm thấy phòng');
    }
    // Đã khai bố trí giường thì phong_ngu/giuong được tính từ đó, không nhận số nhập tay.
    const hasSleepingAreas = (existingRoom._count?.KhuVucNgu ?? 0) > 0;

    if (body.id_vi_tri) {
      const location = await this.prisma.viTri.findFirst({
        where: {
          id: body.id_vi_tri,
          isDeleted: false,
        },
      });

      if (!location) {
        throw new BadRequestException('Vị trí không tồn tại');
      }
    }

    let isSwitchingHotelToNonHotel = false;
    let isSwitchingNonHotelToHotel = false;

    if (body.loai_hinh_id) {
      const businessType = await this.prisma.loaiHinhKinhDoanh.findFirst({
        where: {
          id: body.loai_hinh_id,
          isDeleted: false,
        },
        select: {
          id: true,
          ho_tro_loai_phong: true,
        },
      });

      if (!businessType) {
        throw new BadRequestException('Loại hình kinh doanh không tồn tại');
      }

      isSwitchingHotelToNonHotel =
        Boolean(existingRoom.LoaiHinhKinhDoanh?.ho_tro_loai_phong) &&
        !businessType.ho_tro_loai_phong;
      isSwitchingNonHotelToHotel =
        !existingRoom.LoaiHinhKinhDoanh?.ho_tro_loai_phong &&
        Boolean(businessType.ho_tro_loai_phong);

      if (isSwitchingHotelToNonHotel || isSwitchingNonHotelToHotel) {
        const now = new Date();
        const activeBooking = await this.prisma.datPhong.findFirst({
          where: {
            ma_phong: id,
            isDeleted: false,
            OR: [
              { trang_thai: 'checked_in' },
              {
                AND: [
                  buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
                  { ngay_di: { gt: now } },
                ],
              },
            ],
          },
          select: { id: true },
        });
        if (activeBooking) {
          throw new BadRequestException(
            isSwitchingHotelToNonHotel
              ? 'Không thể đổi sang loại hình không hỗ trợ hạng phòng khi chỗ nghỉ đang có đơn đặt hoạt động'
              : 'Không thể chuyển sang loại hình đặt theo hạng phòng khi chỗ nghỉ đang có đơn đặt hoạt động',
          );
        }
      }
    }

    const petPolicy =
      body.cho_phep_thu_cung !== undefined ||
      body.so_thu_cung_toi_da !== undefined
        ? resolveAndValidateRoomPetPolicy({
            cho_phep_thu_cung: body.cho_phep_thu_cung,
            so_thu_cung_toi_da: body.so_thu_cung_toi_da,
            fallbackAllowed: existingRoom.cho_phep_thu_cung,
            fallbackMaxPets: existingRoom.so_thu_cung_toi_da,
          })
        : null;

    const nextData = Object.fromEntries(
      Object.entries({
        ten_phong: body.ten_phong,
        vi_tri_Id: body.id_vi_tri,
        loai_hinh_id: body.loai_hinh_id,
        khach: body.khach,
        phong_ngu: hasSleepingAreas ? undefined : body.phong_ngu,
        giuong: hasSleepingAreas ? undefined : body.giuong,
        phong_tam: body.phong_tam,
        dien_tich: body.dien_tich,
        so_tang: body.so_tang,
        vi_tri_tang: body.vi_tri_tang,
        chu_nha_o_cung: body.chu_nha_o_cung,
        tu_lanh: body.tu_lanh,
        dung_cu_nau_an: body.dung_cu_nau_an,
        bbq: body.bbq,
        khu_vui_choi_tre_em: body.khu_vui_choi_tre_em,
        tien_ich_tre_em: body.tien_ich_tre_em,
        phong_khach: body.phong_khach,
        phong_an: body.phong_an,
        ban_cong: body.ban_cong,
        san_vuon: body.san_vuon,
        ho_boi_rieng:
          body.ho_boi === undefined && body.ho_boi_rieng === undefined
            ? undefined
            : (body.ho_boi ?? existingRoom.ho_boi)
              ? body.ho_boi_rieng
              : false,
        mo_ta: body.mo_ta,
        gia_tien: body.gia_tien,
        phu_thu_tre_em:
          body.phu_thu_tre_em !== undefined
            ? Math.max(0, Number(body.phu_thu_tre_em))
            : undefined,
        phu_thu_thu_cung:
          petPolicy && !petPolicy.cho_phep_thu_cung
            ? 0
            : body.phu_thu_thu_cung !== undefined
              ? (petPolicy?.cho_phep_thu_cung ?? existingRoom.cho_phep_thu_cung)
                ? Math.max(0, Number(body.phu_thu_thu_cung))
                : 0
              : undefined,
        may_giat: body.may_giat,
        ban_la: body.ban_la,
        ti_vi: body.ti_vi,
        dieu_hoa: body.dieu_hoa,
        wifi: body.wifi,
        bep: body.bep,
        do_xe: body.do_xe,
        ho_boi: body.ho_boi,
        cho_phep_thu_cung: petPolicy?.cho_phep_thu_cung,
        so_thu_cung_toi_da: petPolicy?.so_thu_cung_toi_da,
      }).filter(([, value]) => value !== undefined),
    ) as Partial<{
      ten_phong: string;
      vi_tri_Id: number;
      loai_hinh_id: number;
      khach: number;
      phong_ngu: number;
      giuong: number;
      phong_tam: number;
      dien_tich: number | null;
      so_tang: number | null;
      vi_tri_tang: number | null;
      chu_nha_o_cung: boolean;
      tu_lanh: boolean;
      dung_cu_nau_an: boolean;
      bbq: boolean;
      khu_vui_choi_tre_em: boolean;
      tien_ich_tre_em: boolean;
      phong_khach: boolean;
      phong_an: boolean;
      ban_cong: boolean;
      san_vuon: boolean;
      ho_boi_rieng: boolean;
      mo_ta: string;
      gia_tien: number;
      phu_thu_tre_em: number;
      phu_thu_thu_cung: number;
      may_giat: boolean;
      ban_la: boolean;
      ti_vi: boolean;
      dieu_hoa: boolean;
      wifi: boolean;
      bep: boolean;
      do_xe: boolean;
      ho_boi: boolean;
      cho_phep_thu_cung: boolean;
      so_thu_cung_toi_da: number;
    }>;

    const duplicateRoom = await this.prisma.phong.findFirst({
      where: {
        ten_phong: nextData.ten_phong ?? existingRoom.ten_phong,
        vi_tri_Id: nextData.vi_tri_Id ?? existingRoom.vi_tri_Id,
        isDeleted: false,
        id: {
          not: id,
        },
      },
    });

    if (duplicateRoom) {
      throw new BadRequestException('Tên phòng đã tồn tại trong vị trí này');
    }

    if (files && files.length > 0) {
      await this.assertRoomImageCapacity(id, files.length);
      this.assertNoDuplicateImageFiles(files);
    }

    const uploadedUrls =
      files && files.length > 0
        ? await uploadMultipleImagesToCloudinary(files)
        : [];

    let updatedRoom;
    try {
      updatedRoom = await this.prisma.$transaction(async (tx) => {
        if (isSwitchingHotelToNonHotel || isSwitchingNonHotelToHotel) {
          await lockRoomForBooking(tx, id);
          const nowTx = new Date();
          const activeBookingTx = await tx.datPhong.findFirst({
            where: {
              ma_phong: id,
              isDeleted: false,
              OR: [
                { trang_thai: 'checked_in' },
                {
                  AND: [
                    buildActiveBookingHoldWhere(
                      nowTx,
                      MOCK_PAYMENT_EXPIRE_MINUTES,
                    ),
                    { ngay_di: { gt: nowTx } },
                  ],
                },
              ],
            },
            select: { id: true },
          });
          if (activeBookingTx) {
            throw new BadRequestException(
              isSwitchingHotelToNonHotel
                ? 'Không thể đổi sang loại hình không hỗ trợ hạng phòng khi chỗ nghỉ đang có đơn đặt hoạt động'
                : 'Không thể chuyển sang loại hình đặt theo hạng phòng khi chỗ nghỉ đang có đơn đặt hoạt động',
            );
          }

          if (
            isSwitchingHotelToNonHotel &&
            tx.loaiPhong &&
            typeof tx.loaiPhong.updateMany === 'function'
          ) {
            await tx.loaiPhong.updateMany({
              where: { ma_phong: id, isDeleted: false },
              data: {
                isDeleted: true,
                trang_thai: 'INACTIVE',
                deletedBy: userId,
                deletedAt: nowTx,
              },
            });
          }

          // Đặt theo hạng phòng thì giường khai trong từng hạng; bỏ bố trí giường cấp nguyên căn.
          if (
            isSwitchingNonHotelToHotel &&
            tx.khuVucNgu &&
            typeof tx.khuVucNgu.deleteMany === 'function'
          ) {
            await tx.khuVucNgu.deleteMany({ where: { ma_phong: id } });
          }
        }

        // Đặt theo hạng phòng: sức chứa, giá và thú cưng lấy từ hạng phòng đang mở bán,
        // nên không để giá trị nhập ở form chỗ nghỉ ghi đè số liệu đã đồng bộ.
        const targetBooksByRoomType =
          isSwitchingNonHotelToHotel ||
          (Boolean(existingRoom.LoaiHinhKinhDoanh?.ho_tro_loai_phong) &&
            !isSwitchingHotelToNonHotel);
        if (
          targetBooksByRoomType &&
          (await this.syncHotelSummaryFields(tx, id))
        ) {
          delete nextData.khach;
          delete nextData.gia_tien;
          delete nextData.cho_phep_thu_cung;
          delete nextData.so_thu_cung_toi_da;
          delete nextData.phu_thu_thu_cung;
        }

        let primaryImageUrl: string | undefined;

        if (uploadedUrls.length > 0) {
          const existingLinks = await tx.hinhAnhPhong.findMany({
            where: { ma_phong: id },
            orderBy: { thu_tu: 'desc' },
          });

          const hasPrimary = existingLinks.some((item) => item.la_anh_dai_dien);
          const maxOrder =
            existingLinks.length > 0 ? existingLinks[0].thu_tu : 0;

          for (let index = 0; index < uploadedUrls.length; index++) {
            const isPrimary = !hasPrimary && index === 0;
            if (isPrimary) {
              primaryImageUrl = uploadedUrls[index];
            }

            const imageRecord = await tx.hinhAnh.create({
              data: {
                url_anh: uploadedUrls[index],
              },
            });

            await tx.hinhAnhPhong.create({
              data: {
                ma_phong: id,
                ma_hinh_anh: imageRecord.id,
                la_anh_dai_dien: isPrimary,
                thu_tu: maxOrder + index + 1,
              },
            });
          }
        }

        const shouldUpdateCover =
          primaryImageUrl || (!existingRoom.hinh_anh && uploadedUrls[0]);

        return tx.phong.update({
          where: { id },
          data: {
            ...nextData,
            ...(shouldUpdateCover
              ? { hinh_anh: primaryImageUrl ?? uploadedUrls[0] }
              : {}),
          },
          include: {
            ViTri: true,
            LoaiHinhKinhDoanh: true,
            HinhAnhPhong: roomImagesInclude,
            LoaiPhong: allNonDeletedRoomTypesInclude,
            KhuVucNgu: sleepingAreasInclude,
          },
        });
      });
    } catch (error) {
      if (uploadedUrls.length > 0) {
        await deleteMultipleImagesFromCloudinary(uploadedUrls);
      }
      throw error;
    }

    await this.notifications.notifyAdmins({
      type: 'room_updated',
      title: 'Phòng đã được cập nhật',
      content: `Host vừa cập nhật thông tin phòng ${updatedRoom.ten_phong}.`,
      path: `/app/admin/rooms/${updatedRoom.id}`,
    });

    return {
      message: 'Cập nhật phòng thành công',
      item: updatedRoom,
    };
  }

  async approveRoom(id: number) {
    const room = await this.prisma.phong.findFirst({
      where: { id, isDeleted: false },
      select: { id: true, ten_phong: true, host_id: true, trang_thai: true },
    });

    if (!room) {
      throw new BadRequestException('Không tìm thấy phòng');
    }

    if (room.trang_thai === 'approved') {
      return { message: 'Phòng đã được duyệt trước đó', item: room };
    }

    const item = await this.prisma.phong.update({
      where: { id },
      data: { trang_thai: 'approved' },
    });

    await this.notifications.create({
      userId: room.host_id,
      type: 'room_approved',
      title: 'Phòng của bạn đã được duyệt',
      content: `Phòng ${room.ten_phong} đã được duyệt và sẵn sàng hiển thị cho khách.`,
      path: '/app/host/rooms',
    });

    return { message: 'Duyệt phòng thành công', item };
  }

  async deleteRooms(id: number, user: AuthUser) {
    const now = new Date();
    const { existingRoom, deleteRoom } = await this.prisma.$transaction(
      async (tx) => {
        await lockRoomForBooking(tx, id);

        const existingRoom = await tx.phong.findFirst({
          where: {
            id: id,
            isDeleted: false,
            ...(user.roleId === 1 ? {} : { host_id: user.userId }),
          },
          include: {
            HinhAnhPhong: {
              include: {
                HinhAnh: true,
              },
            },
          },
        });
        if (!existingRoom) {
          throw new BadRequestException(
            'không tìm thấy id phòng hoặc không có quyền xóa',
          );
        }

        const activeBooking = await tx.datPhong.findFirst({
          where: {
            ma_phong: id,
            isDeleted: false,
            OR: [
              { trang_thai: 'checked_in' },
              {
                AND: [
                  buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
                  { ngay_di: { gt: now } },
                ],
              },
            ],
          },
          select: { id: true },
        });
        if (activeBooking) {
          throw new BadRequestException('phòng đang có lịch đặt,không thể xóa');
        }

        await tx.binhLuan.updateMany({
          where: { ma_phong: id, isDeleted: false },
          data: {
            isDeleted: true,
            deletedBy: user.userId,
            deletedAt: now,
          },
        });

        if (tx.loaiPhong && typeof tx.loaiPhong.updateMany === 'function') {
          await tx.loaiPhong.updateMany({
            where: { ma_phong: id, isDeleted: false },
            data: {
              isDeleted: true,
              trang_thai: 'INACTIVE',
              deletedBy: user.userId,
              deletedAt: now,
            },
          });
        }

        const deleteRoom = await tx.phong.update({
          where: { id },
          data: {
            isDeleted: true,
            deletedBy: user.userId,
            deletedAt: now,
          },
        });

        return { existingRoom, deleteRoom };
      },
    );

    if (user.roleId === 1) {
      await this.notifications.create({
        userId: existingRoom.host_id,
        type: 'room_deleted',
        title: 'Phòng đã bị xóa',
        content: `Quản trị viên đã xóa phòng ${existingRoom.ten_phong}.`,
        path: '/app/host/rooms',
      });
    } else {
      await this.notifications.notifyAdmins({
        type: 'room_deleted',
        title: 'Host đã xóa phòng',
        content: `Host đã xóa phòng ${existingRoom.ten_phong}.`,
        path: '/app/admin/rooms',
      });
    }

    return {
      message: 'xóa phòng thành công',
      item: deleteRoom,
    };
  }

  async addImagesToRoom(
    id: number,
    files: Express.Multer.File[],
    userId: number,
  ) {
    if (!files || !files.length) {
      throw new BadRequestException('Vui lòng chọn ít nhất 1 file hình ảnh');
    }

    const room = await this.prisma.phong.findFirst({
      where: {
        id: id,
        host_id: userId,
        isDeleted: false,
      },
    });

    if (!room) {
      throw new BadRequestException(
        'Phòng không tồn tại hoặc bạn không có quyền cập nhật',
      );
    }

    await this.assertRoomImageCapacity(id, files.length);
    this.assertNoDuplicateImageFiles(files);

    const uploadedUrls = await uploadMultipleImagesToCloudinary(files);

    try {
      const updatedRoom = await this.prisma.$transaction(async (tx) => {
        const existingLinks = await tx.hinhAnhPhong.findMany({
          where: { ma_phong: id },
          orderBy: { thu_tu: 'desc' },
        });

        const hasPrimary = existingLinks.some((item) => item.la_anh_dai_dien);
        const maxOrder = existingLinks.length > 0 ? existingLinks[0].thu_tu : 0;

        let newPrimaryUrl: string | undefined;

        for (let index = 0; index < uploadedUrls.length; index++) {
          const isPrimary = !hasPrimary && index === 0;
          if (isPrimary) {
            newPrimaryUrl = uploadedUrls[index];
          }

          const imageRecord = await tx.hinhAnh.create({
            data: {
              url_anh: uploadedUrls[index],
            },
          });

          await tx.hinhAnhPhong.create({
            data: {
              ma_phong: id,
              ma_hinh_anh: imageRecord.id,
              la_anh_dai_dien: isPrimary,
              thu_tu: maxOrder + index + 1,
            },
          });
        }

        if (newPrimaryUrl || !room.hinh_anh) {
          await tx.phong.update({
            where: { id },
            data: {
              hinh_anh: newPrimaryUrl ?? uploadedUrls[0],
            },
          });
        }

        return tx.phong.findUniqueOrThrow({
          where: { id },
          include: {
            ViTri: true,
            LoaiHinhKinhDoanh: true,
            HinhAnhPhong: roomImagesInclude,
            LoaiPhong: allNonDeletedRoomTypesInclude,
          },
        });
      });

      return {
        message: 'Thêm danh sách hình ảnh vào phòng thành công',
        totalUploaded: uploadedUrls.length,
        item: updatedRoom,
      };
    } catch (error) {
      await deleteMultipleImagesFromCloudinary(uploadedUrls);
      throw error;
    }
  }

  async uploadImageRoom(
    id: number,
    files: Express.Multer.File[],
    userId: number,
  ) {
    return this.addImagesToRoom(id, files, userId);
  }

  async getRoomImages(roomId: number) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
      },
      select: { id: true, ten_phong: true, hinh_anh: true },
    });

    if (!room) {
      throw new BadRequestException('Không tìm thấy phòng');
    }

    const items = await this.prisma.hinhAnhPhong.findMany({
      where: { ma_phong: roomId },
      include: {
        HinhAnh: true,
      },
      orderBy: {
        thu_tu: 'asc',
      },
    });

    return {
      message: 'Lấy danh sách hình ảnh của phòng thành công',
      ma_phong: roomId,
      totalItem: items.length,
      items,
    };
  }

  async setPrimaryImage(roomId: number, imageId: number, user: AuthUser) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
        ...(user.roleId === 1 ? {} : { host_id: user.userId }),
      },
      select: { id: true },
    });

    if (!room) {
      throw new BadRequestException(
        'Phòng không tồn tại hoặc bạn không có quyền cập nhật',
      );
    }

    const targetLink = await this.prisma.hinhAnhPhong.findUnique({
      where: {
        ma_phong_ma_hinh_anh: {
          ma_phong: roomId,
          ma_hinh_anh: imageId,
        },
      },
      include: {
        HinhAnh: true,
      },
    });

    if (!targetLink) {
      throw new BadRequestException(
        'Hình ảnh không thuộc phòng này hoặc không tồn tại',
      );
    }

    const updatedLink = await this.prisma.$transaction(async (tx) => {
      await tx.hinhAnhPhong.updateMany({
        where: {
          ma_phong: roomId,
          la_anh_dai_dien: true,
        },
        data: {
          la_anh_dai_dien: false,
        },
      });

      const primaryLink = await tx.hinhAnhPhong.update({
        where: {
          ma_phong_ma_hinh_anh: {
            ma_phong: roomId,
            ma_hinh_anh: imageId,
          },
        },
        data: {
          la_anh_dai_dien: true,
        },
        include: {
          HinhAnh: true,
        },
      });

      await tx.phong.update({
        where: { id: roomId },
        data: {
          hinh_anh: targetLink.HinhAnh.url_anh,
        },
      });

      return primaryLink;
    });

    return {
      message: 'Đặt ảnh đại diện cho phòng thành công',
      item: updatedLink,
    };
  }

  async updateImagesOrder(
    roomId: number,
    body: UpdateImagesOrderDto,
    user: AuthUser,
  ) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
        ...(user.roleId === 1 ? {} : { host_id: user.userId }),
      },
      select: { id: true },
    });

    if (!room) {
      throw new BadRequestException(
        'Phòng không tồn tại hoặc bạn không có quyền cập nhật',
      );
    }

    const imageIds = body.orders.map((item) => item.ma_hinh_anh);
    const uniqueImageIds = new Set(imageIds);

    if (uniqueImageIds.size !== imageIds.length) {
      throw new BadRequestException(
        'Danh sách thứ tự ảnh chứa ma_hinh_anh bị trùng lặp',
      );
    }

    const existingLinks = await this.prisma.hinhAnhPhong.findMany({
      where: {
        ma_phong: roomId,
        ma_hinh_anh: { in: imageIds },
      },
      select: { ma_hinh_anh: true },
    });

    if (existingLinks.length !== imageIds.length) {
      throw new BadRequestException(
        'Một hoặc nhiều ma_hinh_anh không thuộc phòng này',
      );
    }

    const items = await this.prisma.$transaction(async (tx) => {
      for (const orderItem of body.orders) {
        await tx.hinhAnhPhong.update({
          where: {
            ma_phong_ma_hinh_anh: {
              ma_phong: roomId,
              ma_hinh_anh: orderItem.ma_hinh_anh,
            },
          },
          data: {
            thu_tu: orderItem.thu_tu,
          },
        });
      }

      return tx.hinhAnhPhong.findMany({
        where: { ma_phong: roomId },
        include: { HinhAnh: true },
        orderBy: { thu_tu: 'asc' },
      });
    });

    return {
      message: 'Cập nhật thứ tự hiển thị ảnh thành công',
      ma_phong: roomId,
      totalItem: items.length,
      items,
    };
  }

  async deleteImageFromRoom(roomId: number, imageId: number, user: AuthUser) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
        ...(user.roleId === 1 ? {} : { host_id: user.userId }),
      },
      select: { id: true, hinh_anh: true },
    });

    if (!room) {
      throw new BadRequestException(
        'Phòng không tồn tại hoặc bạn không có quyền xóa ảnh',
      );
    }

    const targetLink = await this.prisma.hinhAnhPhong.findUnique({
      where: {
        ma_phong_ma_hinh_anh: {
          ma_phong: roomId,
          ma_hinh_anh: imageId,
        },
      },
      include: {
        HinhAnh: true,
      },
    });

    if (!targetLink) {
      throw new BadRequestException(
        'Hình ảnh không thuộc phòng này hoặc không tồn tại',
      );
    }

    const { shouldDeleteCloudinary, nextPrimaryImage } =
      await this.prisma.$transaction(async (tx) => {
        await tx.hinhAnhPhong.delete({
          where: {
            ma_phong_ma_hinh_anh: {
              ma_phong: roomId,
              ma_hinh_anh: imageId,
            },
          },
        });

        // Đếm cả liên kết hạng phòng như deleteImageFromRoomType: chỉ xóa ảnh khi không còn nơi nào dùng.
        const [remainingRoomLinks, remainingTypeLinks] = await Promise.all([
          tx.hinhAnhPhong.count({ where: { ma_hinh_anh: imageId } }),
          tx.hinhAnhLoaiPhong.count({ where: { ma_hinh_anh: imageId } }),
        ]);
        const isOrphan = remainingRoomLinks === 0 && remainingTypeLinks === 0;

        if (isOrphan) {
          await tx.hinhAnh.delete({
            where: { id: imageId },
          });
        }

        let promotedLink: Awaited<
          ReturnType<typeof tx.hinhAnhPhong.findFirst>
        > = null;
        if (targetLink.la_anh_dai_dien) {
          const candidate = await tx.hinhAnhPhong.findFirst({
            where: { ma_phong: roomId },
            include: { HinhAnh: true },
            orderBy: { thu_tu: 'asc' },
          });

          if (candidate) {
            promotedLink = await tx.hinhAnhPhong.update({
              where: {
                ma_phong_ma_hinh_anh: {
                  ma_phong: roomId,
                  ma_hinh_anh: candidate.ma_hinh_anh,
                },
              },
              data: { la_anh_dai_dien: true },
              include: { HinhAnh: true },
            });

            await tx.phong.update({
              where: { id: roomId },
              data: { hinh_anh: candidate.HinhAnh.url_anh },
            });
          } else {
            await tx.phong.update({
              where: { id: roomId },
              data: { hinh_anh: null },
            });
          }
        }

        return {
          shouldDeleteCloudinary: isOrphan,
          nextPrimaryImage: promotedLink,
        };
      });

    if (shouldDeleteCloudinary && targetLink.HinhAnh.url_anh) {
      try {
        await deleteImageFromCloudinary(targetLink.HinhAnh.url_anh);
      } catch (error) {
        this.logger.error('Xóa ảnh trên Cloudinary thất bại:', error);
      }
    }

    return {
      message: 'Xóa hình ảnh khỏi phòng thành công',
      deletedImageId: imageId,
      nextPrimaryImage,
    };
  }

  async getMyRooms(userId: number, query: QueryRoomDto) {
    const {
      skip,
      take,
      page,
      pageSize,
      hasPagination,
      where: roomWhere,
    } = buildQueryPrismaRoom(query);
    const where = {
      ...roomWhere,
      host_id: userId,
    };
    const queryOptions: any = {
      where,
      include: {
        ViTri: true,
        LoaiHinhKinhDoanh: true,
        HinhAnhPhong: roomImagesInclude,
        LoaiPhong: allNonDeletedRoomTypesInclude,
      },
      orderBy: {
        createdAt: 'desc',
      },
    };

    if (hasPagination) {
      queryOptions.skip = skip;
      queryOptions.take = take;
    }

    const [items, totalItem] = await Promise.all([
      this.prisma.phong.findMany(queryOptions),
      this.prisma.phong.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách phòng của host thành công',
      totalItem,
      totalPage: hasPagination ? Math.ceil(totalItem / pageSize) : 1,
      page: hasPagination ? page : 1,
      pageSize: hasPagination ? pageSize : totalItem,
      items,
    };
  }

  /** Đồng bộ các trường tóm tắt trên Phong (giá thấp nhất, khách cao nhất, thú cưng) từ các hạng phòng ACTIVE. */
  /**
   * Thay toàn bộ bố trí chỗ ngủ của chỗ nghỉ thuê nguyên căn (Apartment/House/Villa...).
   * Đồng bộ lại `phong_ngu` (số khu vực PHONG_NGU) và `giuong` (tổng số giường) để thẻ phòng,
   * tìm kiếm và trang admin cũ vẫn đúng. `khach` không đổi: sức chứa do chủ nhà xác nhận.
   */
  async replaceSleepingAreas(
    roomId: number,
    body: ReplaceSleepingAreasDto,
    user: AuthUser,
  ) {
    const room = await this.prisma.phong.findFirst({
      where: { id: roomId, host_id: user.userId, isDeleted: false },
      select: {
        id: true,
        LoaiHinhKinhDoanh: { select: { ho_tro_loai_phong: true } },
      },
    });
    if (!room) {
      throw new BadRequestException(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền quản lý',
      );
    }
    if (room.LoaiHinhKinhDoanh?.ho_tro_loai_phong) {
      throw new BadRequestException(
        'Chỗ nghỉ đặt theo hạng phòng khai báo giường trong từng hạng phòng',
      );
    }

    const areas = body.khu_vuc ?? [];
    const seenNames = new Set<string>();
    for (const area of areas) {
      const nameKey = area.ten_khu_vuc.trim().toLowerCase();
      if (seenNames.has(nameKey)) {
        throw new BadRequestException(
          `Tên khu vực bị trùng: "${area.ten_khu_vuc.trim()}"`,
        );
      }
      seenNames.add(nameKey);
      const bedTypes = new Set(area.giuong.map((bed) => bed.loai_giuong));
      if (bedTypes.size !== area.giuong.length) {
        throw new BadRequestException(
          'Mỗi loại giường chỉ khai báo một lần trong cùng khu vực',
        );
      }
    }

    const items = await this.prisma.$transaction(async (tx) => {
      await tx.khuVucNgu.deleteMany({ where: { ma_phong: roomId } });
      for (const [index, area] of areas.entries()) {
        await tx.khuVucNgu.create({
          data: {
            ma_phong: roomId,
            ten_khu_vuc: area.ten_khu_vuc.trim(),
            loai_khu_vuc: area.loai_khu_vuc,
            co_phong_tam_rieng: area.co_phong_tam_rieng ?? false,
            thu_tu: index + 1,
            GiuongKhuVuc: {
              create: area.giuong.map((bed) => ({
                loai_giuong: bed.loai_giuong,
                so_luong: bed.so_luong,
              })),
            },
          },
        });
      }
      if (areas.length > 0) {
        await tx.phong.update({
          where: { id: roomId },
          data: {
            phong_ngu: areas.filter((a) => a.loai_khu_vuc === 'PHONG_NGU')
              .length,
            giuong: areas.reduce(
              (sum, a) => sum + a.giuong.reduce((s, b) => s + b.so_luong, 0),
              0,
            ),
          },
        });
      }
      return tx.khuVucNgu.findMany({
        where: { ma_phong: roomId },
        ...sleepingAreasInclude,
      });
    });

    return { message: 'Cập nhật bố trí chỗ ngủ thành công', items };
  }

  /** Đồng bộ giá/sức chứa cơ sở từ hạng phòng đang mở bán; trả về false nếu chưa có hạng phòng nào. */
  async syncHotelSummaryFields(tx: any, roomId: number): Promise<boolean> {
    const activeTypes = await tx.loaiPhong.findMany({
      where: {
        ma_phong: roomId,
        isDeleted: false,
        trang_thai: 'ACTIVE',
      },
      select: {
        gia_tien: true,
        so_khach_toi_da: true,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: true,
      },
    });

    if (activeTypes.length === 0) {
      return false;
    }

    let minPrice = Number(activeTypes[0].gia_tien);
    let maxGuests = activeTypes[0].so_khach_toi_da;
    let anyPetsAllowed = false;
    let maxPets = 0;

    for (const rt of activeTypes) {
      const price = Number(rt.gia_tien);
      if (price < minPrice) minPrice = price;
      if (rt.so_khach_toi_da > maxGuests) maxGuests = rt.so_khach_toi_da;
      if (rt.cho_phep_thu_cung && rt.so_thu_cung_toi_da > 0) {
        anyPetsAllowed = true;
        if (rt.so_thu_cung_toi_da > maxPets) {
          maxPets = rt.so_thu_cung_toi_da;
        }
      }
    }

    await tx.phong.update({
      where: { id: roomId },
      data: {
        gia_tien: minPrice,
        khach: maxGuests,
        cho_phep_thu_cung: anyPetsAllowed,
        so_thu_cung_toi_da: anyPetsAllowed ? maxPets : 0,
      },
    });
    return true;
  }

  async getRoomTypes(roomId: number, includeInactive = false) {
    const room = await this.prisma.phong.findFirst({
      where: { id: roomId, isDeleted: false },
      select: {
        id: true,
        ten_phong: true,
        LoaiHinhKinhDoanh: {
          select: { id: true, ten_loai: true, ho_tro_loai_phong: true },
        },
      },
    });

    if (!room) {
      throw new BadRequestException('Không tìm thấy chỗ nghỉ');
    }

    const items = await this.prisma.loaiPhong.findMany({
      where: {
        ma_phong: roomId,
        isDeleted: false,
        ...(includeInactive ? {} : { trang_thai: 'ACTIVE' }),
      },
      include: {
        HinhAnhLoaiPhong: roomTypeImagesInclude,
      },
      orderBy: [{ thu_tu: 'asc' }, { gia_tien: 'asc' }, { id: 'asc' }],
    });

    return {
      message: 'Lấy danh sách hạng phòng thành công',
      ma_phong: roomId,
      ho_tro_loai_phong: Boolean(room.LoaiHinhKinhDoanh?.ho_tro_loai_phong),
      totalItem: items.length,
      items,
    };
  }

  /** Danh sách hạng phòng kể cả tạm ngưng: chỉ chủ khách sạn hoặc admin được xem. */
  async getManageableRoomTypes(roomId: number, user: AuthUser) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
        ...(user.roleId === 1 ? {} : { host_id: user.userId }),
      },
      select: { id: true },
    });

    if (!room) {
      throw new BadRequestException(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền quản lý',
      );
    }

    return this.getRoomTypes(roomId, true);
  }

  async createRoomType(
    roomId: number,
    body: CreateRoomTypeDto,
    userId: number,
    files?: Express.Multer.File[],
  ) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        host_id: userId,
        isDeleted: false,
      },
      include: {
        LoaiHinhKinhDoanh: {
          select: { id: true, ten_loai: true, ho_tro_loai_phong: true },
        },
      },
    });

    if (!room) {
      throw new BadRequestException(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền quản lý',
      );
    }

    if (!room.LoaiHinhKinhDoanh?.ho_tro_loai_phong) {
      throw new BadRequestException(
        'Chỉ chỗ nghỉ thuộc loại hình hỗ trợ hạng phòng (như Khách sạn) mới có thể tạo hạng phòng',
      );
    }

    const duplicate = await this.prisma.loaiPhong.findFirst({
      where: {
        ma_phong: roomId,
        ten_loai_phong: body.ten_loai_phong,
        isDeleted: false,
      },
      select: { id: true },
    });

    if (duplicate) {
      throw new BadRequestException(
        'Tên hạng phòng đã tồn tại trong chỗ nghỉ này',
      );
    }

    const petPolicy = resolveAndValidateRoomPetPolicy({
      cho_phep_thu_cung: body.cho_phep_thu_cung,
      so_thu_cung_toi_da: body.so_thu_cung_toi_da,
    });

    if (files && files.length > 0) {
      if (files.length > MAX_ROOM_TYPE_IMAGES) {
        throw new BadRequestException(
          `Mỗi hạng phòng tối đa ${MAX_ROOM_TYPE_IMAGES} hình ảnh`,
        );
      }
      this.assertNoDuplicateImageFiles(files);
    }

    const uploadedUrls =
      files && files.length > 0
        ? await uploadMultipleImagesToCloudinary(files)
        : [];

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await lockRoomForBooking(tx, roomId);

        const roomType = await tx.loaiPhong.create({
          data: {
            ma_phong: roomId,
            ten_loai_phong: body.ten_loai_phong,
            mo_ta: body.mo_ta ?? null,
            dien_tich: body.dien_tich ?? null,
            loai_giuong: body.loai_giuong ?? null,
            so_giuong: body.so_giuong ?? 1,
            so_khach_toi_da: body.so_khach_toi_da ?? 2,
            so_luong_phong: body.so_luong_phong,
            gia_tien: body.gia_tien,
            phu_thu_tre_em: Math.max(0, Number(body.phu_thu_tre_em ?? 0)),
            phu_thu_thu_cung: petPolicy.cho_phep_thu_cung
              ? Math.max(0, Number(body.phu_thu_thu_cung ?? 0))
              : 0,
            cho_phep_thu_cung: petPolicy.cho_phep_thu_cung,
            so_thu_cung_toi_da: petPolicy.so_thu_cung_toi_da,
            huong_nhin: body.huong_nhin ?? null,
            co_bua_sang: body.co_bua_sang ?? false,
            co_ban_cong: body.co_ban_cong ?? false,
            co_bon_tam: body.co_bon_tam ?? false,
            phong_tam_rieng: body.phong_tam_rieng ?? true,
            hinh_anh: uploadedUrls[0] ?? null,
            trang_thai: body.trang_thai ?? 'ACTIVE',
            thu_tu: body.thu_tu ?? 0,
          },
        });

        for (let index = 0; index < uploadedUrls.length; index++) {
          const imageRecord = await tx.hinhAnh.create({
            data: { url_anh: uploadedUrls[index] },
          });
          await tx.hinhAnhLoaiPhong.create({
            data: {
              ma_loai_phong: roomType.id,
              ma_hinh_anh: imageRecord.id,
              la_anh_dai_dien: index === 0,
              thu_tu: index + 1,
            },
          });
        }

        await this.syncHotelSummaryFields(tx, roomId);

        return tx.loaiPhong.findUniqueOrThrow({
          where: { id: roomType.id },
          include: {
            HinhAnhLoaiPhong: roomTypeImagesInclude,
          },
        });
      });

      return {
        message: 'Tạo hạng phòng thành công',
        item: created,
      };
    } catch (error) {
      if (uploadedUrls.length > 0) {
        await deleteMultipleImagesFromCloudinary(uploadedUrls);
      }
      throw error;
    }
  }

  async updateRoomType(
    roomId: number,
    typeId: number,
    body: UpdateRoomTypeDto,
    userId: number,
    files?: Express.Multer.File[],
  ) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        host_id: userId,
        isDeleted: false,
      },
      include: {
        LoaiHinhKinhDoanh: {
          select: { id: true, ho_tro_loai_phong: true },
        },
      },
    });

    if (!room) {
      throw new BadRequestException(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền cập nhật',
      );
    }

    const existing = await this.prisma.loaiPhong.findFirst({
      where: {
        id: typeId,
        ma_phong: roomId,
        isDeleted: false,
      },
    });

    if (!existing) {
      throw new BadRequestException('Không tìm thấy hạng phòng');
    }

    if (
      body.ten_loai_phong !== undefined &&
      body.ten_loai_phong !== existing.ten_loai_phong
    ) {
      const duplicate = await this.prisma.loaiPhong.findFirst({
        where: {
          ma_phong: roomId,
          ten_loai_phong: body.ten_loai_phong,
          isDeleted: false,
          id: { not: typeId },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new BadRequestException(
          'Tên hạng phòng đã tồn tại trong chỗ nghỉ này',
        );
      }
    }

    const petPolicy =
      body.cho_phep_thu_cung !== undefined ||
      body.so_thu_cung_toi_da !== undefined
        ? resolveAndValidateRoomPetPolicy({
            cho_phep_thu_cung: body.cho_phep_thu_cung,
            so_thu_cung_toi_da: body.so_thu_cung_toi_da,
            fallbackAllowed: existing.cho_phep_thu_cung,
            fallbackMaxPets: existing.so_thu_cung_toi_da,
          })
        : null;

    if (files && files.length > 0) {
      const existingImgCount = await this.prisma.hinhAnhLoaiPhong.count({
        where: { ma_loai_phong: typeId },
      });
      if (existingImgCount + files.length > MAX_ROOM_TYPE_IMAGES) {
        const remaining = Math.max(0, MAX_ROOM_TYPE_IMAGES - existingImgCount);
        throw new BadRequestException(
          `Mỗi hạng phòng tối đa ${MAX_ROOM_TYPE_IMAGES} hình ảnh (hiện có ${existingImgCount} ảnh, chỉ có thể thêm tối đa ${remaining} ảnh).`,
        );
      }
      this.assertNoDuplicateImageFiles(files);
    }

    const uploadedUrls =
      files && files.length > 0
        ? await uploadMultipleImagesToCloudinary(files)
        : [];

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        await lockRoomForBooking(tx, roomId);
        await lockRoomTypeForBooking(tx, typeId);

        const lockedType = await tx.loaiPhong.findFirst({
          where: { id: typeId, ma_phong: roomId, isDeleted: false },
        });
        if (!lockedType) {
          throw new BadRequestException('Không tìm thấy hạng phòng');
        }

        if (
          body.so_luong_phong !== undefined &&
          body.so_luong_phong < lockedType.so_luong_phong
        ) {
          const now = new Date();
          const activeHolds = await tx.datPhong.findMany({
            where: {
              loai_phong_id: typeId,
              isDeleted: false,
              OR: [
                { trang_thai: 'checked_in' },
                {
                  AND: [
                    buildActiveBookingHoldWhere(
                      now,
                      MOCK_PAYMENT_EXPIRE_MINUTES,
                    ),
                    { ngay_di: { gt: now } },
                  ],
                },
              ],
            },
            select: {
              ngay_den: true,
              ngay_di: true,
              so_luong_phong_dat: true,
            },
          });
          const peakFutureBooked = calculatePeakFutureOccupiedRooms(
            activeHolds,
            now,
          );
          if (body.so_luong_phong < peakFutureBooked) {
            throw new BadRequestException(
              `Không thể giảm số lượng phòng xuống ${body.so_luong_phong} vì hiện đang có tối đa ${peakFutureBooked} phòng được đặt đồng thời trong lịch sắp tới`,
            );
          }
        }

        let newPrimaryUrl: string | undefined;
        if (uploadedUrls.length > 0) {
          const existingLinks = await tx.hinhAnhLoaiPhong.findMany({
            where: { ma_loai_phong: typeId },
            orderBy: { thu_tu: 'desc' },
          });
          const hasPrimary = existingLinks.some((item) => item.la_anh_dai_dien);
          const maxOrder =
            existingLinks.length > 0 ? existingLinks[0].thu_tu : 0;

          for (let index = 0; index < uploadedUrls.length; index++) {
            const isPrimary = !hasPrimary && index === 0;
            if (isPrimary) {
              newPrimaryUrl = uploadedUrls[index];
            }
            const imageRecord = await tx.hinhAnh.create({
              data: { url_anh: uploadedUrls[index] },
            });
            await tx.hinhAnhLoaiPhong.create({
              data: {
                ma_loai_phong: typeId,
                ma_hinh_anh: imageRecord.id,
                la_anh_dai_dien: isPrimary,
                thu_tu: maxOrder + index + 1,
              },
            });
          }
        }

        const nextData = Object.fromEntries(
          Object.entries({
            ten_loai_phong: body.ten_loai_phong,
            mo_ta: body.mo_ta,
            dien_tich: body.dien_tich,
            loai_giuong: body.loai_giuong,
            so_giuong: body.so_giuong,
            so_khach_toi_da: body.so_khach_toi_da,
            so_luong_phong: body.so_luong_phong,
            gia_tien: body.gia_tien,
            phu_thu_tre_em:
              body.phu_thu_tre_em !== undefined
                ? Math.max(0, Number(body.phu_thu_tre_em))
                : undefined,
            phu_thu_thu_cung:
              petPolicy && !petPolicy.cho_phep_thu_cung
                ? 0
                : body.phu_thu_thu_cung !== undefined
                  ? (petPolicy?.cho_phep_thu_cung ??
                    lockedType.cho_phep_thu_cung)
                    ? Math.max(0, Number(body.phu_thu_thu_cung))
                    : 0
                  : undefined,
            cho_phep_thu_cung: petPolicy?.cho_phep_thu_cung,
            so_thu_cung_toi_da: petPolicy?.so_thu_cung_toi_da,
            huong_nhin: body.huong_nhin,
            co_bua_sang: body.co_bua_sang,
            co_ban_cong: body.co_ban_cong,
            co_bon_tam: body.co_bon_tam,
            phong_tam_rieng: body.phong_tam_rieng,
            trang_thai: body.trang_thai,
            thu_tu: body.thu_tu,
            ...(newPrimaryUrl || (!lockedType.hinh_anh && uploadedUrls[0])
              ? { hinh_anh: newPrimaryUrl ?? uploadedUrls[0] }
              : {}),
          }).filter(([, value]) => value !== undefined),
        );

        const saved = await tx.loaiPhong.update({
          where: { id: typeId },
          data: nextData,
          include: {
            HinhAnhLoaiPhong: roomTypeImagesInclude,
          },
        });

        await this.syncHotelSummaryFields(tx, roomId);

        return saved;
      });

      return {
        message: 'Cập nhật hạng phòng thành công',
        item: updated,
      };
    } catch (error) {
      if (uploadedUrls.length > 0) {
        await deleteMultipleImagesFromCloudinary(uploadedUrls);
      }
      throw error;
    }
  }

  async deleteRoomType(roomId: number, typeId: number, user: AuthUser) {
    const now = new Date();
    const deleted = await this.prisma.$transaction(async (tx) => {
      await lockRoomForBooking(tx, roomId);
      await lockRoomTypeForBooking(tx, typeId);

      const room = await tx.phong.findFirst({
        where: {
          id: roomId,
          isDeleted: false,
          ...(user.roleId === 1 ? {} : { host_id: user.userId }),
        },
        select: { id: true },
      });

      if (!room) {
        throw new BadRequestException(
          'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền xóa',
        );
      }

      const existing = await tx.loaiPhong.findFirst({
        where: { id: typeId, ma_phong: roomId, isDeleted: false },
        select: { id: true },
      });

      if (!existing) {
        throw new BadRequestException('Không tìm thấy hạng phòng');
      }

      const activeBooking = await tx.datPhong.findFirst({
        where: {
          loai_phong_id: typeId,
          isDeleted: false,
          OR: [
            { trang_thai: 'checked_in' },
            {
              AND: [
                buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
                { ngay_di: { gt: now } },
              ],
            },
          ],
        },
        select: { id: true },
      });

      if (activeBooking) {
        throw new BadRequestException(
          'Hạng phòng đang có lịch đặt hoạt động, không thể xóa',
        );
      }

      const item = await tx.loaiPhong.update({
        where: { id: typeId },
        data: {
          isDeleted: true,
          trang_thai: 'INACTIVE',
          deletedBy: user.userId,
          deletedAt: now,
        },
      });

      await this.syncHotelSummaryFields(tx, roomId);
      return item;
    });

    return {
      message: 'Xóa hạng phòng thành công',
      item: deleted,
    };
  }

  async deleteImageFromRoomType(
    roomId: number,
    typeId: number,
    imageId: number,
    user: AuthUser,
  ) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
        ...(user.roleId === 1 ? {} : { host_id: user.userId }),
      },
      select: { id: true },
    });

    if (!room) {
      throw new BadRequestException(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền xóa ảnh',
      );
    }

    const roomType = await this.prisma.loaiPhong.findFirst({
      where: { id: typeId, ma_phong: roomId, isDeleted: false },
      select: { id: true },
    });

    if (!roomType) {
      throw new BadRequestException('Không tìm thấy hạng phòng');
    }

    const targetLink = await this.prisma.hinhAnhLoaiPhong.findUnique({
      where: {
        ma_loai_phong_ma_hinh_anh: {
          ma_loai_phong: typeId,
          ma_hinh_anh: imageId,
        },
      },
      include: { HinhAnh: true },
    });

    if (!targetLink) {
      throw new BadRequestException(
        'Hình ảnh không thuộc hạng phòng này hoặc không tồn tại',
      );
    }

    const { shouldDeleteCloudinary } = await this.prisma.$transaction(
      async (tx) => {
        await tx.hinhAnhLoaiPhong.delete({
          where: {
            ma_loai_phong_ma_hinh_anh: {
              ma_loai_phong: typeId,
              ma_hinh_anh: imageId,
            },
          },
        });

        const [remainingRoomLinks, remainingTypeLinks] = await Promise.all([
          tx.hinhAnhPhong.count({ where: { ma_hinh_anh: imageId } }),
          tx.hinhAnhLoaiPhong.count({ where: { ma_hinh_anh: imageId } }),
        ]);

        const isOrphan = remainingRoomLinks === 0 && remainingTypeLinks === 0;
        if (isOrphan) {
          await tx.hinhAnh.delete({ where: { id: imageId } });
        }

        if (targetLink.la_anh_dai_dien) {
          const candidate = await tx.hinhAnhLoaiPhong.findFirst({
            where: { ma_loai_phong: typeId },
            include: { HinhAnh: true },
            orderBy: { thu_tu: 'asc' },
          });

          if (candidate) {
            await tx.hinhAnhLoaiPhong.update({
              where: {
                ma_loai_phong_ma_hinh_anh: {
                  ma_loai_phong: typeId,
                  ma_hinh_anh: candidate.ma_hinh_anh,
                },
              },
              data: { la_anh_dai_dien: true },
            });
            await tx.loaiPhong.update({
              where: { id: typeId },
              data: { hinh_anh: candidate.HinhAnh.url_anh },
            });
          } else {
            await tx.loaiPhong.update({
              where: { id: typeId },
              data: { hinh_anh: null },
            });
          }
        }

        return { shouldDeleteCloudinary: isOrphan };
      },
    );

    if (shouldDeleteCloudinary && targetLink.HinhAnh.url_anh) {
      try {
        await deleteImageFromCloudinary(targetLink.HinhAnh.url_anh);
      } catch (error) {
        this.logger.error(
          'Xóa ảnh hạng phòng trên Cloudinary thất bại:',
          error,
        );
      }
    }

    return {
      message: 'Xóa hình ảnh hạng phòng thành công',
      deletedImageId: imageId,
    };
  }

  /** Đặt 1 ảnh làm ảnh đại diện hạng phòng; đồng bộ cột bìa `LoaiPhong.hinh_anh` (giống `setPrimaryImage` của khách sạn). */
  async setPrimaryRoomTypeImage(
    roomId: number,
    typeId: number,
    imageId: number,
    user: AuthUser,
  ) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
        ...(user.roleId === 1 ? {} : { host_id: user.userId }),
      },
      select: { id: true },
    });

    if (!room) {
      throw new BadRequestException(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền cập nhật',
      );
    }

    const roomType = await this.prisma.loaiPhong.findFirst({
      where: { id: typeId, ma_phong: roomId, isDeleted: false },
      select: { id: true },
    });

    if (!roomType) {
      throw new BadRequestException('Không tìm thấy hạng phòng');
    }

    const targetLink = await this.prisma.hinhAnhLoaiPhong.findUnique({
      where: {
        ma_loai_phong_ma_hinh_anh: {
          ma_loai_phong: typeId,
          ma_hinh_anh: imageId,
        },
      },
      include: { HinhAnh: true },
    });

    if (!targetLink) {
      throw new BadRequestException(
        'Hình ảnh không thuộc hạng phòng này hoặc không tồn tại',
      );
    }

    const updatedLink = await this.prisma.$transaction(async (tx) => {
      await tx.hinhAnhLoaiPhong.updateMany({
        where: { ma_loai_phong: typeId, la_anh_dai_dien: true },
        data: { la_anh_dai_dien: false },
      });

      const primaryLink = await tx.hinhAnhLoaiPhong.update({
        where: {
          ma_loai_phong_ma_hinh_anh: {
            ma_loai_phong: typeId,
            ma_hinh_anh: imageId,
          },
        },
        data: { la_anh_dai_dien: true },
        include: { HinhAnh: true },
      });

      await tx.loaiPhong.update({
        where: { id: typeId },
        data: { hinh_anh: targetLink.HinhAnh.url_anh },
      });

      return primaryLink;
    });

    return {
      message: 'Đặt ảnh đại diện cho hạng phòng thành công',
      item: updatedLink,
    };
  }

  private computeAllRoomTypesFullRanges(
    perTypeRanges: Array<Array<AvailabilityRangeWithStatus>>,
  ): Array<AvailabilityRangeWithStatus> {
    const typeCount = perTypeRanges.length;
    if (typeCount === 0) return [];
    if (typeCount === 1) return perTypeRanges[0];

    const boundarySet = new Set<number>();
    for (const ranges of perTypeRanges) {
      for (const range of ranges) {
        const startMs = range.ngay_den.getTime();
        const endMs = range.ngay_di.getTime();
        if (startMs < endMs) {
          boundarySet.add(startMs);
          boundarySet.add(endMs);
        }
      }
    }
    if (boundarySet.size < 2) return [];

    const boundaries = Array.from(boundarySet).sort((a, b) => a - b);
    const result: AvailabilityRangeWithStatus[] = [];

    for (let i = 0; i < boundaries.length - 1; i++) {
      const segStart = boundaries[i];
      const segEnd = boundaries[i + 1];
      if (segEnd <= segStart) continue;

      let allFull = true;
      let anyHold = false;
      let earliestHoldExpiry: Date | null = null;

      for (const ranges of perTypeRanges) {
        const covering = ranges.find(
          (range) =>
            range.ngay_den.getTime() <= segStart &&
            range.ngay_di.getTime() >= segEnd,
        );
        if (!covering) {
          allFull = false;
          break;
        }
        if (covering.loai_chan === 'HOLD') {
          anyHold = true;
          if (
            covering.hold_expires_at &&
            (!earliestHoldExpiry ||
              covering.hold_expires_at.getTime() < earliestHoldExpiry.getTime())
          ) {
            earliestHoldExpiry = covering.hold_expires_at;
          }
        }
      }

      if (!allFull) continue;

      const loai_chan: AvailabilityBlockType = anyHold ? 'HOLD' : 'BOOKED';
      const hold_expires_at = anyHold ? earliestHoldExpiry : null;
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
  }

  async getRoomAvailability(roomId: number, query?: QueryRoomAvailabilityDto) {
    const room = await this.prisma.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
      },
      select: {
        id: true,
        LoaiHinhKinhDoanh: {
          select: {
            id: true,
            ho_tro_loai_phong: true,
          },
        },
      },
    });

    if (!room) {
      throw new BadRequestException('Không tìm thấy phòng');
    }

    const now = new Date();
    const isHotel = Boolean(room.LoaiHinhKinhDoanh?.ho_tro_loai_phong);

    if (!isHotel) {
      const activeRows = await this.prisma.datPhong.findMany({
        where: {
          ma_phong: roomId,
          isDeleted: false,
          ngay_di: { gt: now },
          ...buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
        },
        select: {
          ngay_den: true,
          ngay_di: true,
          trang_thai: true,
          het_han_giu_cho: true,
          createdAt: true,
          ThanhToan: {
            where: { isDeleted: false },
            select: {
              trang_thai: true,
              expired_at: true,
            },
          },
        },
        orderBy: { ngay_den: 'asc' },
      });

      const unavailableRanges: AvailabilityRangeWithStatus[] = activeRows.map(
        (row) => {
          const classified = classifyBookingAvailabilityBlock(
            row,
            MOCK_PAYMENT_EXPIRE_MINUTES,
            now,
          );
          return {
            ngay_den: row.ngay_den,
            ngay_di: row.ngay_di,
            loai_chan: classified.loai_chan,
            hold_expires_at: classified.hold_expires_at,
          };
        },
      );

      return {
        message: 'Lấy ngày phòng không khả dụng thành công',
        isHotel: false,
        unavailableRanges,
      };
    }

    const dateRange = parseSearchDateRange(
      { checkIn: query?.checkIn, checkOut: query?.checkOut },
      now,
    );

    const activeTypes = await this.prisma.loaiPhong.findMany({
      where: {
        ma_phong: roomId,
        isDeleted: false,
        trang_thai: 'ACTIVE',
        ...(query?.loai_phong_id ? { id: query.loai_phong_id } : {}),
      },
      orderBy: [{ thu_tu: 'asc' }, { gia_tien: 'asc' }, { id: 'asc' }],
    });

    if (query?.loai_phong_id && activeTypes.length === 0) {
      throw new BadRequestException(
        'Không tìm thấy hạng phòng hợp lệ trong chỗ nghỉ này',
      );
    }

    const typeIds = activeTypes.map((rt) => rt.id);
    const activeHolds =
      typeIds.length > 0
        ? await this.prisma.datPhong.findMany({
            where: {
              loai_phong_id: { in: typeIds },
              isDeleted: false,
              ngay_di: { gt: now },
              ...buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
            },
            select: {
              loai_phong_id: true,
              ngay_den: true,
              ngay_di: true,
              so_luong_phong_dat: true,
              trang_thai: true,
              het_han_giu_cho: true,
              createdAt: true,
              ThanhToan: {
                where: { isDeleted: false },
                select: {
                  trang_thai: true,
                  expired_at: true,
                },
              },
            },
            orderBy: { ngay_den: 'asc' },
          })
        : [];

    const holdsByTypeId = new Map<number, typeof activeHolds>();
    for (const hold of activeHolds) {
      if (hold.loai_phong_id == null) continue;
      const list = holdsByTypeId.get(hold.loai_phong_id) ?? [];
      list.push(hold);
      holdsByTypeId.set(hold.loai_phong_id, list);
    }

    const roomTypesAvailability = activeTypes.map((rt) => {
      const holds = holdsByTypeId.get(rt.id) ?? [];
      const rtUnavailableRanges = computeFullyBookedRangesWithStatus(
        holds,
        rt.so_luong_phong,
        now,
        MOCK_PAYMENT_EXPIRE_MINUTES,
      );
      const occupancySegments = computeRoomTypeOccupancySegments(
        holds,
        rt.so_luong_phong,
        now,
        MOCK_PAYMENT_EXPIRE_MINUTES,
      );
      let activeHoldingRooms = 0;
      let upcomingEarliestHoldExpiry: Date | null = null;
      for (const segment of occupancySegments) {
        if (segment.holding_rooms > activeHoldingRooms) {
          activeHoldingRooms = segment.holding_rooms;
        }
        if (
          segment.holding_rooms > 0 &&
          segment.hold_expires_at &&
          (!upcomingEarliestHoldExpiry ||
            segment.hold_expires_at.getTime() <
              upcomingEarliestHoldExpiry.getTime())
        ) {
          upcomingEarliestHoldExpiry = segment.hold_expires_at;
        }
      }

      const rangeSummary = dateRange
        ? summarizeRoomTypeOccupancyInRange(
            holds,
            rt.so_luong_phong,
            dateRange.checkInDate,
            dateRange.checkOutDate,
            now,
            MOCK_PAYMENT_EXPIRE_MINUTES,
          )
        : null;
      const occupiedRooms = rangeSummary ? rangeSummary.occupied_rooms : 0;
      const remainingRooms = rangeSummary
        ? rangeSummary.remaining_rooms
        : Math.max(0, rt.so_luong_phong);

      return {
        loai_phong_id: rt.id,
        ten_loai_phong: rt.ten_loai_phong,
        so_luong_phong: rt.so_luong_phong,
        occupied_rooms: occupiedRooms,
        remaining_rooms: remainingRooms,
        booked_rooms: rangeSummary ? rangeSummary.booked_rooms : 0,
        holding_rooms: rangeSummary ? rangeSummary.holding_rooms : 0,
        active_holding_rooms: activeHoldingRooms,
        earliest_hold_expires_at: rangeSummary
          ? rangeSummary.earliest_hold_expires_at
          : upcomingEarliestHoldExpiry,
        has_date_range: Boolean(dateRange),
        gia_tien: Number(rt.gia_tien),
        so_khach_toi_da: rt.so_khach_toi_da,
        unavailableRanges: rtUnavailableRanges,
        occupancySegments,
      };
    });

    const unavailableRanges = query?.loai_phong_id
      ? (roomTypesAvailability[0]?.unavailableRanges ?? [])
      : this.computeAllRoomTypesFullRanges(
          roomTypesAvailability.map((item) => item.unavailableRanges),
        );

    return {
      message: 'Lấy ngày phòng không khả dụng thành công',
      isHotel: true,
      unavailableRanges,
      roomTypesAvailability,
    };
  }
}
