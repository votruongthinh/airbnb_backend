import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import {
  BOOKING_AUTO_COMPLETE_GRACE_HOURS,
  MOCK_PAYMENT_EXPIRE_MINUTES,
} from 'src/common/constant/app.constant';
import {
  assertCheckInNotInPast,
  assertBookingStayWindow,
  assertMinimumOneNight,
  assertNoOtherPendingHoldForRoomType,
  BOOKING_STATUSES,
  bookingDetailInclude,
  bookingListInclude,
  buildActiveBookingHoldWhere,
  buildQueryPrismaBooking,
  buildQueryPrismaHostBooking,
  buildQueryPrismaMyBooking,
  calculateBookingPricingBreakdown,
  calculateCancellationRefund,
  calculatePeakOccupiedRooms,
  getBangkokDate,
  lockRoomForBooking,
  lockRoomsInOrder,
  lockRoomTypeForBooking,
  lockRoomTypesInOrder,
  normalizeBookingBreakdown,
  parseBangkokRangeEnd,
  parseBangkokRangeStart,
  resolveAndValidateBookingGuests,
  resolveBookingHoldExpiry,
  type BookingHoldExpiryInput,
  type BookingSnapshotSource,
  type BookingStatus,
} from 'src/common/helpers/booking-query';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { calculateBookingDiscountBreakdown } from 'src/common/helpers/vip-voucher/discount-pricing.helper';
import { QueryBookingDto } from './dto/query-booking.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { VipService, type VipUpgradeResult } from '../vip/vip.service';
import { VouchersService } from '../vouchers/vouchers.service';

const dateKey = (value: Date) => value.toISOString().slice(0, 10);

const startOfWeek = (value: Date) => {
  const weekStart = new Date(value);
  const daysSinceMonday = (weekStart.getUTCDay() + 6) % 7;
  weekStart.setUTCDate(weekStart.getUTCDate() - daysSinceMonday);
  return weekStart;
};

const addDays = (value: Date, days: number) => {
  const result = new Date(value);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
};

const addMonths = (value: Date, months: number) =>
  new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + months, 1));

const dayLabel = (value: Date) =>
  `${['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][value.getUTCDay()]} ${String(
    value.getUTCDate(),
  ).padStart(2, '0')}`;

const monthLabel = (value: Date) =>
  `Thg ${String(value.getUTCMonth() + 1).padStart(2, '0')}`;

const sum = (values: number[]) =>
  values.reduce((total, value) => total + value, 0);

@Injectable()
export class BookingsService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
    @Optional() private vipService?: VipService,
    @Optional() private vouchersService?: VouchersService,
  ) {}

  /** Ghi chú hoàn tiền dùng chung cho thông báo hủy đơn (D7: hoàn tiền chờ khách liên hệ). */
  private formatRefundNote(
    refund: { ty_le_hoan: number; so_tien_hoan: number } | null,
  ) {
    if (!refund) return undefined;
    const base = `Hoàn tiền ${refund.ty_le_hoan}% (${refund.so_tien_hoan.toLocaleString('vi-VN')} VNĐ).`;
    return refund.so_tien_hoan > 0
      ? `${base} Khoản hoàn đang chờ xử lý: khách vui lòng liên hệ Stayly qua tin nhắn để nhận tiền.`
      : base;
  }

  private async notifyBookingStatus(
    booking: {
      id: number;
      ma_nguoi_dat: number;
      Phong: { ten_phong: string; host_id: number };
    },
    status: 'confirmed' | 'cancelled' | 'checked_in' | 'completed' | 'no_show',
    actor: 'admin' | 'host',
    extraNote?: string,
  ) {
    const suffix = extraNote ? ` ${extraNote}` : '';
    const statusCopy: Record<
      typeof status,
      {
        userTitle: string;
        userContent: string;
        adminHostTitle: string;
        adminContent: string;
        hostTitle: string;
        hostContent: string;
      }
    > = {
      confirmed: {
        userTitle: 'Booking đã được xác nhận',
        userContent: `Booking #${booking.id} cho phòng ${booking.Phong.ten_phong} đã được xác nhận.`,
        adminHostTitle: 'Host đã xác nhận booking',
        adminContent: `Booking #${booking.id} của phòng ${booking.Phong.ten_phong} đã được xác nhận.`,
        hostTitle: 'Admin đã xác nhận booking',
        hostContent: `Booking #${booking.id} cho phòng ${booking.Phong.ten_phong} đã được quản trị viên xác nhận.`,
      },
      cancelled: {
        userTitle: 'Booking đã bị hủy',
        userContent: `Booking #${booking.id} cho phòng ${booking.Phong.ten_phong} đã bị hủy.${suffix}`,
        adminHostTitle: 'Host đã hủy booking',
        adminContent: `Booking #${booking.id} của phòng ${booking.Phong.ten_phong} đã bị hủy.${suffix}`,
        hostTitle: 'Admin đã hủy booking',
        hostContent: `Booking #${booking.id} cho phòng ${booking.Phong.ten_phong} đã bị quản trị viên hủy.${suffix}`,
      },
      checked_in: {
        userTitle: 'Bạn đã nhận phòng thành công',
        userContent: `Booking #${booking.id} tại ${booking.Phong.ten_phong} đã được xác nhận nhận phòng.`,
        adminHostTitle: 'Host đã xác nhận nhận phòng',
        adminContent: `Booking #${booking.id} của phòng ${booking.Phong.ten_phong} đã chuyển sang đang lưu trú.`,
        hostTitle: 'Admin đã xác nhận nhận phòng',
        hostContent: `Booking #${booking.id} tại ${booking.Phong.ten_phong} đã được quản trị viên chuyển sang đang lưu trú.`,
      },
      completed: {
        userTitle: 'Chuyến đi đã hoàn thành',
        userContent: `Booking #${booking.id} tại ${booking.Phong.ten_phong} đã trả phòng. Bạn có thể chia sẻ đánh giá về trải nghiệm của mình.`,
        adminHostTitle: 'Host đã xác nhận trả phòng',
        adminContent: `Booking #${booking.id} của phòng ${booking.Phong.ten_phong} đã hoàn thành.`,
        hostTitle: 'Admin đã xác nhận trả phòng',
        hostContent: `Booking #${booking.id} tại ${booking.Phong.ten_phong} đã được quản trị viên xác nhận hoàn thành.`,
      },
      no_show: {
        userTitle: 'Đơn đặt phòng được ghi nhận không đến',
        userContent: `Booking #${booking.id} tại ${booking.Phong.ten_phong} đã được ghi nhận không đến nhận phòng.`,
        adminHostTitle: 'Host đã đánh dấu khách không đến',
        adminContent: `Booking #${booking.id} của phòng ${booking.Phong.ten_phong} đã được chuyển sang không đến.`,
        hostTitle: 'Admin đã ghi nhận khách không đến',
        hostContent: `Booking #${booking.id} tại ${booking.Phong.ten_phong} đã được quản trị viên ghi nhận không đến.`,
      },
    };
    const copy = statusCopy[status];
    const userNotification = this.notifications.create({
      userId: booking.ma_nguoi_dat,
      type: `booking_${status}`,
      title: copy.userTitle,
      content: copy.userContent,
      path: `/app/bookings/${booking.id}`,
    });

    const jobs: Promise<unknown>[] = [userNotification];

    if (actor === 'host') {
      jobs.push(
        this.notifications.notifyAdmins({
          type: `booking_${status}`,
          title: copy.adminHostTitle,
          content: copy.adminContent,
          path: `/app/admin/bookings/${booking.id}`,
        }),
      );
    } else if (actor === 'admin' && booking.Phong?.host_id) {
      jobs.push(
        this.notifications.create({
          userId: booking.Phong.host_id,
          type: `booking_${status}`,
          title: copy.hostTitle,
          content: copy.hostContent,
          path: `/app/host/bookings/${booking.id}`,
        }),
      );
    }

    await Promise.all(jobs);
  }

  private normalizeRefundRecord(
    refund?: {
      id: number;
      dat_phong_id: number;
      thanh_toan_id: number | null;
      ma_nguoi_yeu_cau: number;
      so_tien_goc: unknown;
      ty_le_hoan: unknown;
      so_tien_hoan: unknown;
      trang_thai: string;
      ly_do: string | null;
      nguoi_xu_ly_id: number | null;
      processed_at: Date | null;
      isDeleted?: boolean;
      createdAt?: Date;
    } | null,
  ) {
    if (!refund || refund.isDeleted) {
      return null;
    }
    return {
      id: refund.id,
      dat_phong_id: refund.dat_phong_id,
      thanh_toan_id: refund.thanh_toan_id,
      ma_nguoi_yeu_cau: refund.ma_nguoi_yeu_cau,
      so_tien_goc: Number(refund.so_tien_goc ?? 0),
      ty_le_hoan: Number(refund.ty_le_hoan ?? 0),
      so_tien_hoan: Number(refund.so_tien_hoan ?? 0),
      trang_thai: refund.trang_thai,
      ly_do: refund.ly_do ?? null,
      nguoi_xu_ly_id: refund.nguoi_xu_ly_id ?? null,
      processed_at: refund.processed_at ?? null,
      createdAt: refund.createdAt ?? null,
    };
  }

  private serializeBooking<
    T extends BookingSnapshotSource &
      BookingHoldExpiryInput & {
        BinhLuan?: {
          id: number;
          sao_binh_luan?: number | null;
          isDeleted?: boolean;
        } | null;
        HoanTien?: {
          id: number;
          dat_phong_id: number;
          thanh_toan_id: number | null;
          ma_nguoi_yeu_cau: number;
          so_tien_goc: unknown;
          ty_le_hoan: unknown;
          so_tien_hoan: unknown;
          trang_thai: string;
          ly_do: string | null;
          nguoi_xu_ly_id: number | null;
          processed_at: Date | null;
          isDeleted?: boolean;
          createdAt?: Date;
        } | null;
      },
  >(booking: T) {
    const activeReview =
      booking.BinhLuan && !booking.BinhLuan.isDeleted ? booking.BinhLuan : null;
    const normalizedRefund = this.normalizeRefundRecord(booking.HoanTien);
    const normalizedPayments = Array.isArray(booking.ThanhToan)
      ? booking.ThanhToan.map((payment) =>
          payment && typeof payment === 'object' && 'so_tien' in payment
            ? {
                ...payment,
                so_tien: Number(
                  (payment as { so_tien?: unknown }).so_tien ?? 0,
                ),
              }
            : payment,
        )
      : booking.ThanhToan;

    return {
      ...booking,
      ...(normalizedPayments !== undefined
        ? { ThanhToan: normalizedPayments }
        : {}),
      HoanTien: normalizedRefund,
      has_review: activeReview !== null,
      review_id: activeReview?.id ?? null,
      ...normalizeBookingBreakdown(booking),
      ...resolveBookingHoldExpiry(booking, MOCK_PAYMENT_EXPIRE_MINUTES),
    };
  }

  private async findActiveRoomOrThrow(
    roomId: number,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const room = await client.phong.findFirst({
      where: {
        id: roomId,
        isDeleted: false,
        NguoiDung: {
          isDeleted: false,
          roleId: 3,
        },
      },
      select: {
        id: true,
        khach: true,
        gia_tien: true,
        phu_thu_tre_em: true,
        phu_thu_thu_cung: true,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: true,
        host_id: true,
        loai_hinh_id: true,
        vi_tri_Id: true,
        trang_thai: true,
        LoaiHinhKinhDoanh: {
          select: {
            id: true,
            ten_loai: true,
            ho_tro_loai_phong: true,
          },
        },
      },
    });

    if (!room) {
      throw new NotFoundException('Không tìm thấy phòng');
    }

    if (room.trang_thai && room.trang_thai !== 'approved') {
      throw new BadRequestException('Phòng hiện chưa sẵn sàng nhận đặt phòng');
    }

    return room;
  }

  private async resolveRoomTypeForBooking(
    tx: Prisma.TransactionClient | PrismaService,
    room: {
      id: number;
      khach: number;
      gia_tien: unknown;
      phu_thu_tre_em: unknown;
      phu_thu_thu_cung: unknown;
      cho_phep_thu_cung: boolean;
      so_thu_cung_toi_da: number;
      LoaiHinhKinhDoanh?: { ho_tro_loai_phong?: boolean | null } | null;
    },
    loaiPhongId: number | undefined | null,
    requestedRoomQty: number | undefined | null,
    options?: { skipLock?: boolean },
  ) {
    const isHotel = Boolean(room.LoaiHinhKinhDoanh?.ho_tro_loai_phong);
    if (!isHotel) {
      if (loaiPhongId != null) {
        throw new BadRequestException(
          'Loại hình chỗ nghỉ này không hỗ trợ đặt theo hạng phòng',
        );
      }
      if (requestedRoomQty != null && requestedRoomQty !== 1) {
        throw new BadRequestException(
          'Loại hình chỗ nghỉ này chỉ hỗ trợ đặt 1 đơn vị mỗi lần',
        );
      }
      return {
        isHotel: false as const,
        roomType: null,
        roomQuantity: 1,
        pricingSource: {
          khach: room.khach,
          gia_tien: room.gia_tien,
          phu_thu_tre_em: room.phu_thu_tre_em,
          phu_thu_thu_cung: room.phu_thu_thu_cung,
          cho_phep_thu_cung: room.cho_phep_thu_cung,
          so_thu_cung_toi_da: room.so_thu_cung_toi_da,
        },
      };
    }

    if (loaiPhongId == null) {
      throw new BadRequestException(
        'Vui lòng chọn hạng phòng trước khi đặt chỗ nghỉ này',
      );
    }

    const roomQuantity = requestedRoomQty ?? 1;
    if (
      !Number.isInteger(roomQuantity) ||
      roomQuantity < 1 ||
      roomQuantity > 50
    ) {
      throw new BadRequestException(
        'Số lượng phòng đặt phải là số nguyên từ 1 đến 50',
      );
    }

    if (!options?.skipLock) {
      await lockRoomTypeForBooking(tx, loaiPhongId);
    }

    const roomType = await tx.loaiPhong.findFirst({
      where: {
        id: loaiPhongId,
        ma_phong: room.id,
        isDeleted: false,
        trang_thai: 'ACTIVE',
      },
    });

    if (!roomType) {
      throw new BadRequestException(
        'Hạng phòng không tồn tại hoặc hiện đã tạm ngưng bán',
      );
    }

    if (roomQuantity > roomType.so_luong_phong) {
      throw new BadRequestException(
        `Hạng phòng "${roomType.ten_loai_phong}" chỉ có tối đa ${roomType.so_luong_phong} phòng`,
      );
    }

    return {
      isHotel: true as const,
      roomType,
      roomQuantity,
      pricingSource: {
        khach: roomType.so_khach_toi_da,
        gia_tien: roomType.gia_tien,
        phu_thu_tre_em: roomType.phu_thu_tre_em,
        phu_thu_thu_cung: roomType.phu_thu_thu_cung,
        cho_phep_thu_cung: roomType.cho_phep_thu_cung,
        so_thu_cung_toi_da: roomType.so_thu_cung_toi_da,
      },
    };
  }

  private async ensureRoomTypeInventoryAvailable(
    roomType: { id: number; ten_loai_phong: string; so_luong_phong: number },
    roomQuantity: number,
    checkIn: Date,
    checkOut: Date,
    excludeBookingId?: number,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    now: Date = new Date(),
  ) {
    const overlapping = await client.datPhong.findMany({
      where: {
        isDeleted: false,
        loai_phong_id: roomType.id,
        ...(excludeBookingId !== undefined
          ? { id: { not: excludeBookingId } }
          : {}),
        ...buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
        AND: [{ ngay_den: { lt: checkOut } }, { ngay_di: { gt: checkIn } }],
      },
      select: {
        ngay_den: true,
        ngay_di: true,
        so_luong_phong_dat: true,
      },
    });

    const peakOccupied = calculatePeakOccupiedRooms(
      overlapping,
      checkIn,
      checkOut,
    );
    const remaining = Math.max(0, roomType.so_luong_phong - peakOccupied);
    if (remaining < roomQuantity) {
      throw new BadRequestException(
        remaining === 0
          ? `Hạng phòng "${roomType.ten_loai_phong}" đã hết phòng trong khoảng thời gian này`
          : `Hạng phòng "${roomType.ten_loai_phong}" chỉ còn ${remaining} phòng trống trong khoảng thời gian này (bạn đang chọn ${roomQuantity} phòng)`,
      );
    }
  }

  private async findBookingForOwnerOrThrow(bookingId: number, userId: number) {
    const booking = await this.prisma.datPhong.findFirst({
      where: {
        id: bookingId,
        isDeleted: false,
      },
      include: bookingDetailInclude,
    });

    if (!booking) {
      throw new NotFoundException('Không tìm thấy booking');
    }

    if (booking.ma_nguoi_dat !== userId) {
      throw new BadRequestException('Bạn không có quyền thao tác booking này');
    }

    return booking;
  }

  private async findBookingForHostOrThrow(bookingId: number, hostId: number) {
    const booking = await this.prisma.datPhong.findFirst({
      where: {
        id: bookingId,
        isDeleted: false,
        Phong: {
          host_id: hostId,
        },
      },
      include: bookingDetailInclude,
    });

    if (!booking) {
      throw new NotFoundException('Không tìm thấy booking');
    }

    return booking;
  }

  private async findBookingForAdminOrThrow(bookingId: number) {
    const booking = await this.prisma.datPhong.findFirst({
      where: {
        id: bookingId,
        isDeleted: false,
      },
      include: bookingDetailInclude,
    });

    if (!booking) {
      throw new NotFoundException('Không tìm thấy booking');
    }

    return booking;
  }

  private async ensureNoOverlap(
    roomId: number,
    checkIn: Date,
    checkOut: Date,
    excludeBookingId?: number,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const now = new Date();
    const overlapBooking = await client.datPhong.findFirst({
      where: {
        isDeleted: false,
        ma_phong: roomId,
        ...(excludeBookingId !== undefined
          ? {
              id: {
                not: excludeBookingId,
              },
            }
          : {}),
        ...buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
        AND: [
          {
            ngay_den: {
              lt: checkOut,
            },
          },
          {
            ngay_di: {
              gt: checkIn,
            },
          },
        ],
      },
      select: {
        id: true,
      },
    });

    if (overlapBooking) {
      throw new BadRequestException(
        'Phòng đã được đặt trong khoảng thời gian này',
      );
    }
  }

  private async ensureBookingStatusEditable(bookingId: number) {
    const booking = await this.prisma.datPhong.findFirst({
      where: {
        id: bookingId,
        isDeleted: false,
      },
      select: {
        id: true,
        trang_thai: true,
      },
    });

    if (!booking) {
      throw new NotFoundException('Không tìm thấy booking');
    }

    if (booking.trang_thai !== 'pending') {
      throw new BadRequestException(
        'Chỉ booking đang chờ mới được phép cập nhật',
      );
    }
  }

  private assertBookingCanBeConfirmed(booking: {
    trang_thai: string | null;
    ThanhToan: Array<{ trang_thai: string }>;
  }) {
    if (booking.trang_thai !== 'pending') {
      throw new BadRequestException('Chỉ booking pending mới được duyệt');
    }

    if (!booking.ThanhToan.some((payment) => payment.trang_thai === 'PAID')) {
      throw new BadRequestException(
        'Đơn đặt phòng chưa hoàn tất thanh toán, không thể xác nhận',
      );
    }
  }

  private async confirmPendingBookingAtomic(bookingId: number) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const targetRef = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: {
          id: true,
          ma_phong: true,
          loai_phong_id: true,
          so_luong_phong_dat: true,
        },
      });
      if (!targetRef) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      await lockRoomForBooking(tx, targetRef.ma_phong);
      if (targetRef.loai_phong_id != null) {
        await lockRoomTypeForBooking(tx, targetRef.loai_phong_id);
      }

      const currentBooking = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        include: bookingDetailInclude,
      });
      if (!currentBooking) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      this.assertBookingCanBeConfirmed(currentBooking);

      if (currentBooking.ngay_di.getTime() <= now.getTime()) {
        throw new BadRequestException(
          'Không thể xác nhận đơn đặt phòng đã kết thúc',
        );
      }

      await this.findActiveRoomOrThrow(currentBooking.ma_phong, tx);

      if (currentBooking.loai_phong_id != null) {
        const roomType = await tx.loaiPhong.findFirst({
          where: {
            id: currentBooking.loai_phong_id,
            ma_phong: currentBooking.ma_phong,
            isDeleted: false,
            trang_thai: 'ACTIVE',
          },
          select: {
            id: true,
            ten_loai_phong: true,
            so_luong_phong: true,
          },
        });
        if (!roomType) {
          throw new BadRequestException(
            'Hạng phòng hiện không còn khả dụng, không thể xác nhận đơn đặt phòng',
          );
        }
        await this.ensureRoomTypeInventoryAvailable(
          roomType,
          currentBooking.so_luong_phong_dat ?? 1,
          currentBooking.ngay_den,
          currentBooking.ngay_di,
          bookingId,
          tx,
          now,
        );
      } else {
        await this.ensureNoOverlap(
          currentBooking.ma_phong,
          currentBooking.ngay_den,
          currentBooking.ngay_di,
          bookingId,
          tx,
        );
      }

      const updated = await tx.datPhong.updateMany({
        where: {
          id: bookingId,
          isDeleted: false,
          trang_thai: 'pending',
          ngay_di: { gt: now },
          ThanhToan: {
            some: {
              isDeleted: false,
              trang_thai: 'PAID',
            },
          },
        },
        data: {
          trang_thai: 'confirmed',
          updatedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException('Chỉ booking pending mới được duyệt');
      }

      return tx.datPhong.findFirstOrThrow({
        where: { id: bookingId },
        include: bookingDetailInclude,
      });
    });
  }

  private assertBookingCanBeCancelled(
    booking: {
      trang_thai: string | null;
      ngay_di: Date;
      ThanhToan?: Array<{ trang_thai: string }>;
    },
    now: Date = new Date(),
  ) {
    if (booking.trang_thai === 'cancelled') {
      throw new BadRequestException('Booking đã bị huỷ trước đó');
    }

    if (booking.trang_thai === 'expired') {
      throw new BadRequestException('Đơn đặt phòng đã hết hạn giữ chỗ');
    }

    if (booking.trang_thai === 'completed') {
      throw new BadRequestException(
        'Không thể hủy đơn đặt phòng đã hoàn thành',
      );
    }

    if (booking.trang_thai === 'no_show') {
      throw new BadRequestException('Đơn đặt phòng đã được ghi nhận không đến');
    }

    if (booking.trang_thai === 'checked_in') {
      throw new BadRequestException(
        'Không thể hủy đơn đặt phòng đang lưu trú (đã nhận phòng)',
      );
    }

    if (booking.ngay_di.getTime() <= now.getTime()) {
      throw new BadRequestException('Không thể hủy đơn đặt phòng đã kết thúc');
    }

    if (
      booking.trang_thai !== 'pending' &&
      booking.trang_thai !== 'confirmed'
    ) {
      throw new BadRequestException(
        'Trạng thái đơn đặt phòng hiện tại không hỗ trợ hủy',
      );
    }
  }

  async getRefundPreview(bookingId: number, userId: number) {
    const booking = await this.findBookingForOwnerOrThrow(bookingId, userId);
    const now = new Date();
    this.assertBookingCanBeCancelled(booking, now);

    const paidPayment = booking.ThanhToan.find(
      (payment) => payment.trang_thai === 'PAID',
    );
    const refundCalc = calculateCancellationRefund({
      checkIn: booking.ngay_den,
      paidAmount: paidPayment ? Number(paidPayment.so_tien) : 0,
      now,
    });

    if (!paidPayment) {
      return {
        message: 'Lấy thông tin dự kiến hủy đơn thành công',
        item: {
          booking_id: booking.id,
          trang_thai: booking.trang_thai,
          can_cancel: true,
          requires_refund: false,
          days_before_check_in: refundCalc.days_before_check_in,
          ty_le_hoan: 0,
          so_tien_goc: 0,
          so_tien_hoan: 0,
          policy_note:
            'Đơn chưa thanh toán, có thể hủy miễn phí và không phát sinh hoàn tiền',
        },
      };
    }

    return {
      message: 'Lấy thông tin dự kiến hoàn tiền thành công',
      item: {
        booking_id: booking.id,
        trang_thai: booking.trang_thai,
        can_cancel: true,
        requires_refund: true,
        ...refundCalc,
      },
    };
  }

  private async updateBookingStatus(
    bookingId: number,
    status: 'confirmed' | 'cancelled',
    actorUserId?: number,
    reason?: string,
  ) {
    const booking = await this.findBookingForAdminOrThrow(bookingId);

    if (status === 'confirmed') {
      this.assertBookingCanBeConfirmed(booking);
      return this.confirmPendingBookingAtomic(bookingId);
    }

    if (status === 'cancelled') {
      this.assertBookingCanBeCancelled(booking);
    }

    const cancelled = await this.cancelBookingAndExpirePendingPayments(
      bookingId,
      actorUserId,
      reason,
    );
    return cancelled.booking;
  }

  private async cancelBookingAndExpirePendingPayments(
    bookingId: number,
    actorUserId?: number,
    reason?: string,
    options?: { requiredHostId?: number; fullRefund?: boolean },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const targetRef = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: { id: true, ma_phong: true },
      });
      if (!targetRef) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      await lockRoomForBooking(tx, targetRef.ma_phong);

      const currentBooking = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: {
          id: true,
          ma_nguoi_dat: true,
          trang_thai: true,
          ngay_den: true,
          ngay_di: true,
          tong_tien: true,
          Phong: {
            select: { host_id: true },
          },
          ThanhToan: {
            where: { isDeleted: false },
            orderBy: { id: 'desc' },
            select: { id: true, trang_thai: true, so_tien: true },
          },
        },
      });
      if (!currentBooking) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      if (
        options?.requiredHostId !== undefined &&
        currentBooking.Phong?.host_id !== options.requiredHostId
      ) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      this.assertBookingCanBeCancelled(currentBooking, now);

      const wasPending = currentBooking.trang_thai === 'pending';
      const paidPayment = currentBooking.ThanhToan.find(
        (payment) => payment.trang_thai === 'PAID',
      );
      const normalizedReason = reason?.trim();

      const updated = await tx.datPhong.updateMany({
        where: {
          id: bookingId,
          isDeleted: false,
          trang_thai: { in: ['pending', 'confirmed'] },
          ngay_di: { gt: now },
        },
        data: {
          trang_thai: 'cancelled',
          ngay_huy: now,
          ly_do_huy: normalizedReason || null,
          nguoi_huy_id: actorUserId ?? null,
          updatedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException(
          'Không thể hủy đơn đặt phòng vì trạng thái đã thay đổi',
        );
      }

      await tx.thanhToan.updateMany({
        where: {
          dat_phong_id: bookingId,
          isDeleted: false,
          trang_thai: 'PENDING',
        },
        data: {
          trang_thai: 'CANCELLED',
          ghi_chu: 'Đơn đặt phòng đã bị hủy',
          updatedAt: now,
        },
      });

      if (wasPending && this.vouchersService) {
        await this.vouchersService.releaseReservedVoucherForBookingTx(
          tx,
          bookingId,
          normalizedReason || 'Đơn đặt phòng bị hủy trước khi thanh toán',
          now,
        );
      }

      let createdRefund: {
        id: number;
        dat_phong_id: number;
        thanh_toan_id: number | null;
        ma_nguoi_yeu_cau: number;
        so_tien_goc: unknown;
        ty_le_hoan: unknown;
        so_tien_hoan: unknown;
        trang_thai: string;
        ly_do: string | null;
        nguoi_xu_ly_id: number | null;
        processed_at: Date | null;
        createdAt?: Date;
      } | null = null;

      if (paidPayment) {
        const paidAmount = Number(
          paidPayment.so_tien ?? currentBooking.tong_tien ?? 0,
        );
        const guestPolicyRefund = calculateCancellationRefund({
          checkIn: currentBooking.ngay_den,
          paidAmount,
          now,
        });
        // Chủ nhà/Admin hủy thì khách không có lỗi nên luôn hoàn 100%.
        const refundCalc = options?.fullRefund
          ? {
              ...guestPolicyRefund,
              ty_le_hoan: 100,
              so_tien_hoan: guestPolicyRefund.so_tien_goc,
              policy_note:
                'Chủ nhà/Quản trị viên hủy đơn: hoàn 100% số tiền đã thanh toán',
            }
          : guestPolicyRefund;

        createdRefund = await tx.hoanTien.create({
          data: {
            dat_phong_id: bookingId,
            thanh_toan_id: paidPayment.id ?? null,
            ma_nguoi_yeu_cau: actorUserId ?? currentBooking.ma_nguoi_dat,
            so_tien_goc: refundCalc.so_tien_goc,
            ty_le_hoan: refundCalc.ty_le_hoan,
            so_tien_hoan: refundCalc.so_tien_hoan,
            // D7: Stayly chưa có cổng hoàn tiền tự động; khoản hoàn chờ khách liên hệ để chuyển tay.
            trang_thai: 'PENDING',
            ly_do: normalizedReason || refundCalc.policy_note,
            nguoi_xu_ly_id: null,
            processed_at: null,
          },
        });

        if (this.vouchersService) {
          await this.vouchersService.handleVoucherOnConfirmedBookingCancelTx(
            tx,
            {
              bookingId,
              refundRate: refundCalc.ty_le_hoan,
              reason: normalizedReason || refundCalc.policy_note,
              now,
            },
          );
        }
      }

      const refreshedBooking = await tx.datPhong.findFirstOrThrow({
        where: { id: bookingId },
        include: bookingDetailInclude,
      });

      return {
        booking: refreshedBooking,
        refund: this.normalizeRefundRecord(
          createdRefund ?? refreshedBooking.HoanTien,
        ),
      };
    });
  }

  private async checkInBookingAtomic(
    bookingId: number,
    requiredHostId?: number,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const targetRef = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: { id: true, ma_phong: true },
      });
      if (!targetRef) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      await lockRoomForBooking(tx, targetRef.ma_phong);

      const currentBooking = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: {
          id: true,
          trang_thai: true,
          ngay_den: true,
          ngay_di: true,
          Phong: {
            select: { host_id: true },
          },
          ThanhToan: {
            where: { isDeleted: false },
            select: { trang_thai: true },
          },
        },
      });
      if (!currentBooking) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      if (
        requiredHostId !== undefined &&
        currentBooking.Phong?.host_id !== requiredHostId
      ) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      if (currentBooking.trang_thai !== 'confirmed') {
        throw new BadRequestException(
          'Chỉ đơn đặt phòng đã xác nhận mới được phép nhận phòng',
        );
      }

      if (
        !currentBooking.ThanhToan.some(
          (payment) => payment.trang_thai === 'PAID',
        )
      ) {
        throw new BadRequestException(
          'Đơn đặt phòng chưa hoàn tất thanh toán, không thể nhận phòng',
        );
      }

      if (
        currentBooking.ngay_den &&
        getBangkokDate(now).getTime() <
          getBangkokDate(currentBooking.ngay_den).getTime()
      ) {
        throw new BadRequestException(
          'Chỉ có thể xác nhận nhận phòng kể từ ngày nhận phòng',
        );
      }

      if (
        currentBooking.ngay_di &&
        currentBooking.ngay_di.getTime() <= now.getTime()
      ) {
        throw new BadRequestException(
          'Đơn đặt phòng đã quá thời gian lưu trú, không thể nhận phòng',
        );
      }

      const updated = await tx.datPhong.updateMany({
        where: {
          id: bookingId,
          isDeleted: false,
          trang_thai: 'confirmed',
          ThanhToan: {
            some: {
              isDeleted: false,
              trang_thai: 'PAID',
            },
          },
        },
        data: {
          trang_thai: 'checked_in',
          check_in_thuc_te: now,
          updatedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException(
          'Không thể xác nhận nhận phòng vì trạng thái đơn đã thay đổi',
        );
      }

      return tx.datPhong.findFirstOrThrow({
        where: { id: bookingId },
        include: bookingDetailInclude,
      });
    });
  }

  private async checkOutBookingAtomic(
    bookingId: number,
    requiredHostId?: number,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const targetRef = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: { id: true, ma_phong: true },
      });
      if (!targetRef) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      await lockRoomForBooking(tx, targetRef.ma_phong);

      const currentBooking = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: {
          id: true,
          ma_nguoi_dat: true,
          tong_tien: true,
          trang_thai: true,
          ngay_di: true,
          Phong: {
            select: { host_id: true },
          },
          ThanhToan: {
            where: { isDeleted: false },
            select: { trang_thai: true, so_tien: true },
          },
        },
      });
      if (!currentBooking) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      if (
        requiredHostId !== undefined &&
        currentBooking.Phong?.host_id !== requiredHostId
      ) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      const isCheckedIn = currentBooking.trang_thai === 'checked_in';
      const isConfirmed = currentBooking.trang_thai === 'confirmed';

      if (!isCheckedIn && !isConfirmed) {
        throw new BadRequestException(
          'Chỉ đơn đặt phòng đang lưu trú hoặc đã quá giờ trả phòng mới được phép hoàn thành',
        );
      }

      if (isConfirmed) {
        const hasPaidPayment = (currentBooking.ThanhToan ?? []).some(
          (payment) => payment.trang_thai === 'PAID',
        );
        if (!hasPaidPayment) {
          throw new BadRequestException(
            'Đơn đặt phòng chưa hoàn tất thanh toán, không thể xác nhận hoàn thành',
          );
        }

        if (
          !currentBooking.ngay_di ||
          currentBooking.ngay_di.getTime() > now.getTime()
        ) {
          throw new BadRequestException(
            'Vui lòng xác nhận nhận phòng trước khi trả phòng (hoặc chờ sau giờ trả phòng để xác nhận hoàn thành)',
          );
        }
      }

      const updated = await tx.datPhong.updateMany({
        where: isCheckedIn
          ? {
              id: bookingId,
              isDeleted: false,
              trang_thai: 'checked_in',
            }
          : {
              id: bookingId,
              isDeleted: false,
              trang_thai: 'confirmed',
              ngay_di: { lte: now },
              ThanhToan: {
                some: {
                  isDeleted: false,
                  trang_thai: 'PAID',
                },
              },
            },
        data: {
          trang_thai: 'completed',
          check_out_thuc_te: now,
          updatedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException(
          'Không thể xác nhận trả phòng vì trạng thái đơn đã thay đổi',
        );
      }

      let vipUpgrade: VipUpgradeResult | null = null;
      if (this.vipService) {
        const paidPayments = (currentBooking.ThanhToan ?? []).filter(
          (payment) => payment.trang_thai === 'PAID',
        );
        const paidAmount =
          paidPayments.length > 0
            ? paidPayments.reduce((acc, p) => acc + Number(p.so_tien ?? 0), 0)
            : Number(currentBooking.tong_tien ?? 0);

        vipUpgrade = await this.vipService.recordCompletedBookingSpendTx(tx, {
          userId: currentBooking.ma_nguoi_dat,
          bookingId,
          paidAmount,
          now,
        });
      }

      const booking = await tx.datPhong.findFirstOrThrow({
        where: { id: bookingId },
        include: bookingDetailInclude,
      });

      return { booking, vipUpgrade };
    });
  }

  private async markNoShowBookingAtomic(
    bookingId: number,
    requiredHostId?: number,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const targetRef = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: { id: true, ma_phong: true },
      });
      if (!targetRef) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      await lockRoomForBooking(tx, targetRef.ma_phong);

      const currentBooking = await tx.datPhong.findFirst({
        where: { id: bookingId, isDeleted: false },
        select: {
          id: true,
          trang_thai: true,
          ngay_den: true,
          ngay_di: true,
          Phong: {
            select: { host_id: true },
          },
        },
      });
      if (!currentBooking) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      if (
        requiredHostId !== undefined &&
        currentBooking.Phong?.host_id !== requiredHostId
      ) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      if (currentBooking.trang_thai !== 'confirmed') {
        throw new BadRequestException(
          'Chỉ đơn đặt phòng đã xác nhận mới có thể đánh dấu khách không đến',
        );
      }

      if (currentBooking.ngay_den.getTime() > now.getTime()) {
        throw new BadRequestException(
          'Chưa đến thời điểm nhận phòng, không thể đánh dấu khách không đến',
        );
      }

      if (currentBooking.ngay_di) {
        const noShowDeadline = new Date(
          currentBooking.ngay_di.getTime() +
            BOOKING_AUTO_COMPLETE_GRACE_HOURS * 3_600_000,
        );
        if (now.getTime() > noShowDeadline.getTime()) {
          throw new BadRequestException(
            `Đã quá thời hạn đánh dấu khách không đến (${BOOKING_AUTO_COMPLETE_GRACE_HOURS} giờ sau giờ trả phòng)`,
          );
        }
      }

      const updated = await tx.datPhong.updateMany({
        where: {
          id: bookingId,
          isDeleted: false,
          trang_thai: 'confirmed',
          ngay_den: { lte: now },
        },
        data: {
          trang_thai: 'no_show',
          updatedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException(
          'Không thể đánh dấu không đến vì trạng thái đơn đã thay đổi',
        );
      }

      return tx.datPhong.findFirstOrThrow({
        where: { id: bookingId },
        include: bookingDetailInclude,
      });
    });
  }

  async findAllBookings(query: QueryBookingDto) {
    const { page, pageSize, skip, take, where } =
      buildQueryPrismaBooking(query);

    const queryOptions: Prisma.DatPhongFindManyArgs = {
      where,
      orderBy: {
        createdAt: 'desc',
      },
      include: bookingListInclude,
      skip,
      take,
    };

    const [items, totalItem] = await Promise.all([
      this.prisma.datPhong.findMany(queryOptions),
      this.prisma.datPhong.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách booking thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items: items.map((item) => this.serializeBooking(item)),
    };
  }

  async findOneBookings(id: number, userId: number) {
    const checkBooking = await this.prisma.datPhong.findFirst({
      where: {
        id,
        isDeleted: false,
      },
      include: bookingDetailInclude,
    });

    if (!checkBooking) {
      throw new NotFoundException('Không tìm thấy booking');
    }

    if (checkBooking.ma_nguoi_dat !== userId) {
      throw new BadRequestException('Bạn không có quyền xem booking này');
    }

    return {
      message: `Lấy chi tiết booking #${id} thành công`,
      item: this.serializeBooking(checkBooking),
    };
  }

  async getAdminBookingDetail(id: number) {
    const booking = await this.findBookingForAdminOrThrow(id);

    return {
      message: 'Lấy chi tiết booking thành công',
      item: this.serializeBooking(booking),
    };
  }

  async updateBookings(id: number, body: UpdateBookingDto, userId: number) {
    const bookingExist = await this.findBookingForOwnerOrThrow(id, userId);

    if (
      bookingExist.ThanhToan.some((payment) => payment.trang_thai === 'PAID')
    ) {
      throw new BadRequestException(
        'Không thể chỉnh sửa đơn đặt phòng đã thanh toán',
      );
    }

    await this.ensureBookingStatusEditable(id);

    if (bookingExist.ngay_di.getTime() <= Date.now()) {
      throw new BadRequestException(
        'Không thể chỉnh sửa đơn đặt phòng đã kết thúc',
      );
    }

    const nextRoomId = body.ma_phong ?? bookingExist.ma_phong;
    const isChangingRoom =
      body.ma_phong !== undefined && body.ma_phong !== bookingExist.ma_phong;
    const nextRoomTypeId = isChangingRoom
      ? (body.loai_phong_id ?? null)
      : (body.loai_phong_id ?? bookingExist.loai_phong_id ?? null);
    const nextRoomQuantity =
      body.so_luong_phong_dat ?? bookingExist.so_luong_phong_dat ?? 1;
    const nextCheckIn = body.ngay_den
      ? new Date(body.ngay_den)
      : bookingExist.ngay_den;
    const nextCheckOut = body.ngay_di
      ? new Date(body.ngay_di)
      : bookingExist.ngay_di;

    const stayUnits = assertMinimumOneNight(nextCheckIn, nextCheckOut);
    assertCheckInNotInPast(nextCheckIn);
    assertBookingStayWindow(nextCheckIn, nextCheckOut);

    const existingBreakdown = normalizeBookingBreakdown(bookingExist);
    const hasGuestFieldUpdate =
      body.so_luong_khach !== undefined ||
      body.so_nguoi_lon !== undefined ||
      body.so_tre_em !== undefined ||
      body.do_tuoi_tre_em !== undefined ||
      body.so_thu_cung !== undefined;

    const hasScheduleOrRoomChange =
      isChangingRoom ||
      (body.loai_phong_id !== undefined &&
        body.loai_phong_id !== bookingExist.loai_phong_id) ||
      (body.so_luong_phong_dat !== undefined &&
        body.so_luong_phong_dat !== (bookingExist.so_luong_phong_dat ?? 1)) ||
      (body.ngay_den !== undefined &&
        nextCheckIn.getTime() !== bookingExist.ngay_den.getTime()) ||
      (body.ngay_di !== undefined &&
        nextCheckOut.getTime() !== bookingExist.ngay_di.getTime());

    const hasContactFieldUpdate =
      body.ten_nguoi_dat !== undefined ||
      body.sdt_nguoi_dat !== undefined ||
      body.email_nguoi_dat !== undefined ||
      body.yeu_cau_dac_biet !== undefined;

    if (
      !hasGuestFieldUpdate &&
      !hasContactFieldUpdate &&
      body.ma_phong === undefined &&
      body.loai_phong_id === undefined &&
      body.so_luong_phong_dat === undefined &&
      body.ngay_den === undefined &&
      body.ngay_di === undefined
    ) {
      throw new BadRequestException('Không có dữ liệu cần cập nhật');
    }

    const isLegacyGuestOnlyUpdate =
      body.so_nguoi_lon === undefined &&
      body.so_tre_em === undefined &&
      body.do_tuoi_tre_em === undefined &&
      body.so_luong_khach !== undefined;

    const targetAdults = isLegacyGuestOnlyUpdate
      ? body.so_luong_khach
      : (body.so_nguoi_lon ?? existingBreakdown.so_nguoi_lon);
    const targetChildren = isLegacyGuestOnlyUpdate
      ? 0
      : (body.so_tre_em ?? existingBreakdown.so_tre_em);
    const targetChildAges = isLegacyGuestOnlyUpdate
      ? []
      : (body.do_tuoi_tre_em ??
        (targetChildren === 0 ? [] : existingBreakdown.do_tuoi_tre_em));
    const targetPets = body.so_thu_cung ?? existingBreakdown.so_thu_cung;

    const now = new Date();
    const updatedBooking = await this.prisma.$transaction(async (tx) => {
      await lockRoomsInOrder(tx, [bookingExist.ma_phong, nextRoomId]);
      await lockRoomTypesInOrder(tx, [
        bookingExist.loai_phong_id,
        nextRoomTypeId,
      ]);

      const currentBooking = await tx.datPhong.findFirst({
        where: {
          id,
          isDeleted: false,
        },
        include: bookingDetailInclude,
      });

      if (!currentBooking) {
        throw new NotFoundException('Không tìm thấy booking');
      }

      if (currentBooking.ma_nguoi_dat !== userId) {
        throw new BadRequestException(
          'Bạn không có quyền thao tác booking này',
        );
      }

      if (currentBooking.trang_thai !== 'pending') {
        throw new BadRequestException(
          'Chỉ booking đang chờ mới được phép cập nhật',
        );
      }

      if (currentBooking.ngay_di.getTime() <= now.getTime()) {
        throw new BadRequestException(
          'Không thể chỉnh sửa đơn đặt phòng đã kết thúc',
        );
      }

      if (
        currentBooking.ThanhToan.some(
          (payment) => payment.trang_thai === 'PAID',
        )
      ) {
        throw new BadRequestException(
          'Không thể chỉnh sửa đơn đặt phòng đã thanh toán',
        );
      }

      const holdCheck = resolveBookingHoldExpiry(
        currentBooking,
        MOCK_PAYMENT_EXPIRE_MINUTES,
        now,
      );
      if (
        currentBooking.het_han_giu_cho &&
        currentBooking.het_han_giu_cho.getTime() <= now.getTime() &&
        holdCheck.is_hold_expired
      ) {
        throw new BadRequestException(
          'Đơn đặt phòng đã hết hạn giữ chỗ, vui lòng đặt lại',
        );
      }

      if (currentBooking.ma_phong !== bookingExist.ma_phong) {
        throw new BadRequestException(
          'Thông tin đặt phòng vừa thay đổi, vui lòng thử lại',
        );
      }

      const nextRoom = await this.findActiveRoomOrThrow(nextRoomId, tx);

      if (nextRoom.host_id === userId) {
        throw new BadRequestException(
          'Bạn không thể tự đặt phòng do mình quản lý',
        );
      }

      const resolvedType = await this.resolveRoomTypeForBooking(
        tx,
        nextRoom,
        nextRoomTypeId,
        nextRoomQuantity,
        { skipLock: true },
      );

      const resolvedGuests = resolveAndValidateBookingGuests({
        adults: targetAdults,
        children: targetChildren,
        childAges: targetChildAges,
        pets: targetPets,
        roomQuantity: resolvedType.roomQuantity,
        room: resolvedType.pricingSource,
      });

      if (resolvedType.isHotel) {
        await this.ensureRoomTypeInventoryAvailable(
          resolvedType.roomType,
          resolvedType.roomQuantity,
          nextCheckIn,
          nextCheckOut,
          id,
          tx,
          now,
        );
        await assertNoOtherPendingHoldForRoomType(tx, {
          roomType: resolvedType.roomType,
          checkIn: nextCheckIn,
          checkOut: nextCheckOut,
          now,
          holdWindowMinutes: MOCK_PAYMENT_EXPIRE_MINUTES,
          excludeBookingId: id,
        });
      } else {
        await this.ensureNoOverlap(
          nextRoomId,
          nextCheckIn,
          nextCheckOut,
          id,
          tx,
        );
      }

      const updateData: Prisma.DatPhongUncheckedUpdateInput = {
        updatedAt: now,
      };

      if (body.ma_phong !== undefined) {
        updateData.ma_phong = body.ma_phong;
      }
      if (
        isChangingRoom ||
        body.loai_phong_id !== undefined ||
        body.so_luong_phong_dat !== undefined
      ) {
        updateData.loai_phong_id = resolvedType.roomType?.id ?? null;
        updateData.ten_loai_phong_snapshot =
          resolvedType.roomType?.ten_loai_phong ?? null;
        updateData.so_luong_phong_dat = resolvedType.roomQuantity;
      }
      if (body.ngay_den !== undefined) {
        updateData.ngay_den = nextCheckIn;
      }
      if (body.ngay_di !== undefined) {
        updateData.ngay_di = nextCheckOut;
      }

      if (hasGuestFieldUpdate) {
        updateData.so_luong_khach = resolvedGuests.so_luong_khach;
        updateData.so_nguoi_lon = resolvedGuests.so_nguoi_lon;
        updateData.so_tre_em = resolvedGuests.so_tre_em;
        updateData.so_thu_cung = resolvedGuests.so_thu_cung;

        await tx.treEmDatPhong.updateMany({
          where: { dat_phong_id: id, isDeleted: false },
          data: {
            isDeleted: true,
            deletedAt: now,
          },
        });

        if (resolvedGuests.do_tuoi_tre_em.length > 0) {
          await tx.treEmDatPhong.createMany({
            data: resolvedGuests.do_tuoi_tre_em.map((tuoi) => ({
              dat_phong_id: id,
              tuoi,
            })),
          });
        }
      }

      if (body.ten_nguoi_dat !== undefined) {
        updateData.ten_nguoi_dat = body.ten_nguoi_dat;
      }
      if (body.sdt_nguoi_dat !== undefined) {
        updateData.sdt_nguoi_dat = body.sdt_nguoi_dat;
      }
      if (body.email_nguoi_dat !== undefined) {
        updateData.email_nguoi_dat = body.email_nguoi_dat;
      }
      if (body.yeu_cau_dac_biet !== undefined) {
        updateData.yeu_cau_dac_biet = body.yeu_cau_dac_biet;
      }

      if (hasScheduleOrRoomChange || hasGuestFieldUpdate) {
        const pricing = calculateBookingPricingBreakdown({
          unitPrice: resolvedType.pricingSource.gia_tien,
          childSurchargePerNight: resolvedType.pricingSource.phu_thu_tre_em,
          petSurchargePerNight: resolvedType.pricingSource.phu_thu_thu_cung,
          stayUnits,
          roomQuantity: resolvedType.roomQuantity,
          childAges: resolvedGuests.do_tuoi_tre_em,
          pets: resolvedGuests.so_thu_cung,
        });

        const hasExistingDiscountContext =
          currentBooking.voucher_id != null ||
          Number(currentBooking.tien_giam_voucher ?? 0) > 0 ||
          currentBooking.hang_vip_id != null ||
          Number(currentBooking.tien_giam_vip ?? 0) > 0;

        const activeVipTier =
          hasExistingDiscountContext && this.vipService
            ? await this.vipService.getActiveVipDiscountForUser(userId, tx, now)
            : null;

        const discount =
          this.vouchersService &&
          (currentBooking.voucher_id != null ||
            Number(currentBooking.tien_giam_voucher ?? 0) > 0)
            ? await this.vouchersService.recalculateReservedVoucherForBookingTx(
                tx,
                {
                  bookingId: id,
                  userId,
                  room: {
                    id: nextRoom.id,
                    loai_hinh_id: nextRoom.loai_hinh_id,
                    vi_tri_Id: nextRoom.vi_tri_Id,
                  },
                  subtotal: pricing.tong_tien,
                  vipTier: activeVipTier,
                  now,
                },
              )
            : calculateBookingDiscountBreakdown({
                subtotal: pricing.tong_tien,
                vipTier: activeVipTier,
              });

        const previousTotal = Math.round(Number(currentBooking.tong_tien ?? 0));
        const previousRoomSubtotal = Math.round(
          Number(currentBooking.tien_phong ?? 0),
        );
        const previousChildSurcharge = Math.round(
          Number(currentBooking.phu_thu_tre_em ?? 0),
        );
        const previousPetSurcharge = Math.round(
          Number(currentBooking.phu_thu_thu_cung ?? 0),
        );
        const previousVipDiscount = Math.round(
          Number(currentBooking.tien_giam_vip ?? 0),
        );
        const previousVoucherDiscount = Math.round(
          Number(currentBooking.tien_giam_voucher ?? 0),
        );
        const totalChanged = discount.tong_tien !== previousTotal;
        const breakdownChanged =
          totalChanged ||
          pricing.tien_phong !== previousRoomSubtotal ||
          pricing.phu_thu_tre_em !== previousChildSurcharge ||
          pricing.phu_thu_thu_cung !== previousPetSurcharge ||
          discount.tien_giam_vip !== previousVipDiscount ||
          discount.tien_giam_voucher !== previousVoucherDiscount;

        if (hasScheduleOrRoomChange || breakdownChanged) {
          updateData.gia_don_vi = pricing.unitPrice;
          updateData.tien_phong = pricing.tien_phong;
          updateData.phu_thu_tre_em = pricing.phu_thu_tre_em;
          updateData.phu_thu_thu_cung = pricing.phu_thu_thu_cung;
          updateData.tam_tinh = discount.tam_tinh;
          updateData.hang_vip_id = discount.hang_vip_id;
          updateData.ten_hang_vip_snapshot = discount.ten_hang_vip_snapshot;
          updateData.ty_le_giam_vip = discount.ty_le_giam_vip;
          updateData.tien_giam_vip = discount.tien_giam_vip;
          updateData.voucher_id = discount.voucher_id;
          updateData.ma_voucher_snapshot = discount.ma_voucher_snapshot;
          updateData.tien_giam_voucher = discount.tien_giam_voucher;
          updateData.tong_giam_gia = discount.tong_giam_gia;
          updateData.tong_tien = discount.tong_tien;
        }

        if (hasScheduleOrRoomChange || totalChanged) {
          await tx.thanhToan.updateMany({
            where: {
              dat_phong_id: id,
              isDeleted: false,
              trang_thai: 'PENDING',
            },
            data: {
              trang_thai: 'CANCELLED',
              ghi_chu:
                'Phiên thanh toán đã bị hủy do đơn đặt phòng thay đổi thông tin tính giá hoặc lịch ở',
              updatedAt: now,
            },
          });
        }
      }

      return tx.datPhong.update({
        where: { id },
        data: updateData,
        include: bookingDetailInclude,
      });
    });

    await Promise.all([
      this.notifications.notifyUsers(
        [bookingExist.Phong.host_id, updatedBooking.Phong.host_id],
        {
          type: 'booking_updated',
          title: 'Booking đã được cập nhật',
          content: `Khách đã cập nhật booking #${updatedBooking.id} cho phòng ${updatedBooking.Phong.ten_phong}.`,
          path: `/app/host/bookings/${updatedBooking.id}`,
        },
      ),
      this.notifications.notifyAdmins({
        type: 'booking_updated',
        title: 'Booking đã được cập nhật',
        content: `Booking #${updatedBooking.id} cho phòng ${updatedBooking.Phong.ten_phong} vừa được khách điều chỉnh.`,
        path: `/app/admin/bookings/${updatedBooking.id}`,
      }),
    ]);

    return {
      message: 'Cập nhật đặt phòng thành công',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async deleteBookings(id: number, userId: number, reason?: string) {
    const booking = await this.findBookingForOwnerOrThrow(id, userId);

    this.assertBookingCanBeCancelled(booking);

    const { booking: deleteBooking, refund } =
      await this.cancelBookingAndExpirePendingPayments(id, userId, reason);
    const refundNote = this.formatRefundNote(refund);
    const refundSuffix = refundNote ? ` ${refundNote}` : '';

    await Promise.all([
      this.notifications.create({
        userId,
        type: 'booking_cancelled',
        title: 'Bạn đã hủy booking',
        content: `Booking #${deleteBooking.id} cho phòng ${deleteBooking.Phong.ten_phong} đã được hủy.${refundSuffix}`,
        path: `/app/bookings/${deleteBooking.id}`,
      }),
      this.notifications.create({
        userId: deleteBooking.Phong.host_id,
        type: 'booking_cancelled',
        title: 'Khách đã hủy booking',
        content: `Booking #${deleteBooking.id} cho phòng ${deleteBooking.Phong.ten_phong} đã bị hủy bởi khách.${refundSuffix}`,
        path: `/app/host/bookings/${deleteBooking.id}`,
      }),
      this.notifications.notifyAdmins({
        type: 'booking_cancelled',
        title: 'Booking đã bị hủy',
        content: `Khách đã hủy booking #${deleteBooking.id} cho phòng ${deleteBooking.Phong.ten_phong}.${refundSuffix}`,
        path: `/app/admin/bookings/${deleteBooking.id}`,
      }),
    ]);

    return {
      message: 'Huỷ booking thành công',
      item: this.serializeBooking(deleteBooking),
      ...(refund ? { refund } : {}),
    };
  }

  async confirmBookingByAdmin(id: number) {
    const updatedBooking = await this.updateBookingStatus(id, 'confirmed');

    await this.notifyBookingStatus(updatedBooking, 'confirmed', 'admin');

    return {
      message: 'Duyệt booking thành công',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async cancelBookingByAdmin(id: number, adminId?: number, reason?: string) {
    const booking = await this.findBookingForAdminOrThrow(id);
    this.assertBookingCanBeCancelled(booking);

    const { booking: updatedBooking, refund } =
      await this.cancelBookingAndExpirePendingPayments(id, adminId, reason, {
        fullRefund: true,
      });
    const refundNote = this.formatRefundNote(refund);

    await this.notifyBookingStatus(
      updatedBooking,
      'cancelled',
      'admin',
      refundNote,
    );

    return {
      message: 'Huỷ booking thành công',
      item: this.serializeBooking(updatedBooking),
      ...(refund ? { refund } : {}),
    };
  }

  async confirmBookingByHost(id: number, hostId: number) {
    const booking = await this.findBookingForHostOrThrow(id, hostId);

    this.assertBookingCanBeConfirmed(booking);

    const updatedBooking = await this.confirmPendingBookingAtomic(id);

    await this.notifyBookingStatus(updatedBooking, 'confirmed', 'host');

    return {
      message: 'Xác nhận booking thành công',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async cancelBookingByHost(id: number, hostId: number, reason?: string) {
    const booking = await this.findBookingForHostOrThrow(id, hostId);

    this.assertBookingCanBeCancelled(booking);

    const { booking: updatedBooking, refund } =
      await this.cancelBookingAndExpirePendingPayments(id, hostId, reason, {
        requiredHostId: hostId,
        fullRefund: true,
      });
    const refundNote = this.formatRefundNote(refund);

    await this.notifyBookingStatus(
      updatedBooking,
      'cancelled',
      'host',
      refundNote,
    );

    return {
      message: 'Huỷ booking thành công',
      item: this.serializeBooking(updatedBooking),
      ...(refund ? { refund } : {}),
    };
  }

  async checkInBookingByHost(id: number, hostId: number) {
    await this.findBookingForHostOrThrow(id, hostId);
    const updatedBooking = await this.checkInBookingAtomic(id, hostId);

    await this.notifyBookingStatus(updatedBooking, 'checked_in', 'host');

    return {
      message: 'Xác nhận khách nhận phòng thành công',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async checkOutBookingByHost(id: number, hostId: number) {
    await this.findBookingForHostOrThrow(id, hostId);
    const { booking: updatedBooking, vipUpgrade } =
      await this.checkOutBookingAtomic(id, hostId);

    await this.notifyBookingStatus(updatedBooking, 'completed', 'host');
    if (vipUpgrade && this.vipService) {
      await this.vipService.notifyVipUpgradeResult(vipUpgrade);
    }

    return {
      message: 'Xác nhận khách trả phòng thành công',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async markNoShowBookingByHost(id: number, hostId: number) {
    await this.findBookingForHostOrThrow(id, hostId);
    const updatedBooking = await this.markNoShowBookingAtomic(id, hostId);

    await this.notifyBookingStatus(updatedBooking, 'no_show', 'host');

    return {
      message: 'Đã ghi nhận khách không đến nhận phòng',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async checkInBookingByAdmin(id: number) {
    await this.findBookingForAdminOrThrow(id);
    const updatedBooking = await this.checkInBookingAtomic(id);

    await this.notifyBookingStatus(updatedBooking, 'checked_in', 'admin');

    return {
      message: 'Xác nhận khách nhận phòng thành công',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async checkOutBookingByAdmin(id: number) {
    await this.findBookingForAdminOrThrow(id);
    const { booking: updatedBooking, vipUpgrade } =
      await this.checkOutBookingAtomic(id);

    await this.notifyBookingStatus(updatedBooking, 'completed', 'admin');
    if (vipUpgrade && this.vipService) {
      await this.vipService.notifyVipUpgradeResult(vipUpgrade);
    }

    return {
      message: 'Xác nhận khách trả phòng thành công',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async markNoShowBookingByAdmin(id: number) {
    await this.findBookingForAdminOrThrow(id);
    const updatedBooking = await this.markNoShowBookingAtomic(id);

    await this.notifyBookingStatus(updatedBooking, 'no_show', 'admin');

    return {
      message: 'Đã ghi nhận khách không đến nhận phòng',
      item: this.serializeBooking(updatedBooking),
    };
  }

  async getMyBookings(userId: number, query: QueryBookingDto) {
    const { page, pageSize, skip, take, where } = buildQueryPrismaMyBooking(
      userId,
      query,
    );

    const [items, totalItem] = await Promise.all([
      this.prisma.datPhong.findMany({
        where,
        orderBy: {
          createdAt: 'desc',
        },
        include: bookingListInclude,
        skip,
        take,
      }),
      this.prisma.datPhong.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách booking của bạn thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items: items.map((item) => this.serializeBooking(item)),
    };
  }

  async getHostBooking(hostId: number, query: QueryBookingDto) {
    const { page, pageSize, skip, take, where } = buildQueryPrismaHostBooking(
      hostId,
      query,
    );

    const [items, totalItem] = await Promise.all([
      this.prisma.datPhong.findMany({
        where,
        orderBy: {
          createdAt: 'desc',
        },
        include: bookingListInclude,
        skip,
        take,
      }),
      this.prisma.datPhong.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách booking của host thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items: items.map((item) => this.serializeBooking(item)),
    };
  }

  async getHostAnalytics(hostId: number) {
    return this.getAnalytics(hostId, 'host');
  }

  async getAdminAnalytics() {
    return this.getAnalytics(undefined, 'admin');
  }

  private async getAnalytics(
    hostId: number | undefined,
    audience: 'admin' | 'host',
  ) {
    const bookings = await this.prisma.datPhong.findMany({
      where: {
        isDeleted: false,
        Phong: {
          isDeleted: false,
          ...(hostId !== undefined ? { host_id: hostId } : {}),
        },
      },
      select: {
        id: true,
        ma_phong: true,
        trang_thai: true,
        tam_tinh: true,
        tien_giam_vip: true,
        tien_giam_voucher: true,
        tong_giam_gia: true,
        Phong: {
          select: {
            id: true,
            ten_phong: true,
            hinh_anh: true,
            LoaiHinhKinhDoanh: {
              select: {
                id: true,
                ten_loai: true,
              },
            },
          },
        },
        ThanhToan: {
          where: {
            isDeleted: false,
          },
          select: {
            so_tien: true,
            trang_thai: true,
            paid_at: true,
            createdAt: true,
          },
        },
        HoanTien: {
          select: {
            so_tien_hoan: true,
            trang_thai: true,
            processed_at: true,
            createdAt: true,
            isDeleted: true,
          },
        },
      },
    });

    const today = getBangkokDate(new Date());
    const currentWeek = startOfWeek(today);
    const currentMonth = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1),
    );
    const revenueByDay = Array.from({ length: 7 }, (_, index) => {
      const date = addDays(today, index - 6);
      return { key: dateKey(date), label: dayLabel(date), amount: 0 };
    });
    const revenueByWeek = Array.from({ length: 8 }, (_, index) => {
      const date = addDays(currentWeek, (index - 7) * 7);
      return {
        key: dateKey(date),
        label: `Tuần ${String(date.getUTCDate()).padStart(2, '0')}/${String(
          date.getUTCMonth() + 1,
        ).padStart(2, '0')}`,
        amount: 0,
      };
    });
    const revenueByMonth = Array.from({ length: 6 }, (_, index) => {
      const date = addMonths(currentMonth, index - 5);
      return { key: dateKey(date), label: monthLabel(date), amount: 0 };
    });
    const revenueEvents: { amount: number; occurredAt: Date }[] = [];
    let grossRevenue = 0;
    let totalRefunded = 0;
    let grossBeforeDiscount = 0;
    let totalVipDiscount = 0;
    let totalVoucherDiscount = 0;
    let totalDiscount = 0;

    const statusBreakdown = Object.fromEntries(
      BOOKING_STATUSES.map((status) => [status, 0]),
    ) as Record<BookingStatus, number>;

    bookings.forEach((booking) => {
      if (booking.trang_thai in statusBreakdown) {
        statusBreakdown[booking.trang_thai as BookingStatus] += 1;
      }

      let hasPaid = false;
      let bookingPaidSum = 0;
      booking.ThanhToan.forEach((payment) => {
        if (payment.trang_thai !== 'PAID') {
          return;
        }

        hasPaid = true;
        const amount = Number(payment.so_tien ?? 0);
        bookingPaidSum += amount;
        grossRevenue += amount;
        revenueEvents.push({
          amount,
          occurredAt: payment.paid_at ?? payment.createdAt,
        });
      });

      if (hasPaid) {
        const vipDisc = Number(booking.tien_giam_vip ?? 0);
        const voucherDisc = Number(booking.tien_giam_voucher ?? 0);
        const totalDisc = Number(
          booking.tong_giam_gia ?? vipDisc + voucherDisc,
        );
        const rawTamTinh = Number(booking.tam_tinh ?? 0);
        grossBeforeDiscount +=
          rawTamTinh > 0 ? rawTamTinh : bookingPaidSum + totalDisc;
        totalVipDiscount += vipDisc;
        totalVoucherDiscount += voucherDisc;
        totalDiscount += totalDisc;
      }

      const refund = booking.HoanTien;
      // Khoản hoàn đang chờ liên hệ vẫn là tiền phải trả lại khách nên cũng trừ khỏi doanh thu.
      if (refund && !refund.isDeleted && refund.trang_thai !== 'REJECTED') {
        const refundAmount = Number(refund.so_tien_hoan ?? 0);
        if (refundAmount > 0) {
          totalRefunded += refundAmount;
          revenueEvents.push({
            amount: -refundAmount,
            occurredAt: refund.processed_at ?? refund.createdAt,
          });
        }
      }
    });

    revenueEvents.forEach((event) => {
      const eventDate = getBangkokDate(event.occurredAt);
      const dayPoint = revenueByDay.find(
        (item) => item.key === dateKey(eventDate),
      );
      const weekPoint = revenueByWeek.find(
        (item) => item.key === dateKey(startOfWeek(eventDate)),
      );
      const monthPoint = revenueByMonth.find(
        (item) =>
          item.key ===
          dateKey(
            new Date(
              Date.UTC(eventDate.getUTCFullYear(), eventDate.getUTCMonth(), 1),
            ),
          ),
      );

      if (dayPoint) {
        dayPoint.amount += event.amount;
      }

      if (weekPoint) {
        weekPoint.amount += event.amount;
      }

      if (monthPoint) {
        monthPoint.amount += event.amount;
      }
    });

    const activeBookings = bookings.filter((booking) =>
      ['confirmed', 'checked_in', 'completed'].includes(booking.trang_thai),
    );
    const roomStats = new Map<
      number,
      {
        id: number;
        label: string;
        image: string | null;
        bookings: number;
        revenue: number;
      }
    >();
    const businessTypeStats = new Map<
      number,
      { id: number; label: string; bookings: number }
    >();

    bookings.forEach((booking) => {
      const isActiveStatus = ['confirmed', 'checked_in', 'completed'].includes(
        booking.trang_thai,
      );
      const paidTotal = sum(
        booking.ThanhToan.filter(
          (payment) => payment.trang_thai === 'PAID',
        ).map((payment) => Number(payment.so_tien ?? 0)),
      );
      const completedRefund =
        booking.HoanTien &&
        !booking.HoanTien.isDeleted &&
        booking.HoanTien.trang_thai !== 'REJECTED'
          ? Number(booking.HoanTien.so_tien_hoan ?? 0)
          : 0;
      const netBookingRevenue = paidTotal - completedRefund;

      if (!isActiveStatus && paidTotal === 0 && completedRefund === 0) {
        return;
      }

      const room = booking.Phong;
      const businessType = room.LoaiHinhKinhDoanh;
      const roomStat = roomStats.get(room.id) ?? {
        id: room.id,
        label: room.ten_phong,
        image: room.hinh_anh,
        bookings: 0,
        revenue: 0,
      };
      if (isActiveStatus) {
        roomStat.bookings += 1;
      }
      roomStat.revenue += netBookingRevenue;
      roomStats.set(room.id, roomStat);

      if (isActiveStatus) {
        const businessTypeStat = businessTypeStats.get(businessType.id) ?? {
          id: businessType.id,
          label: businessType.ten_loai,
          bookings: 0,
        };
        businessTypeStat.bookings += 1;
        businessTypeStats.set(businessType.id, businessTypeStat);
      }
    });

    const netRevenue = grossRevenue - totalRefunded;
    const todayKey = dateKey(today);
    const currentWeekKey = dateKey(currentWeek);
    const currentMonthKey = dateKey(currentMonth);

    return {
      message: `Lấy dữ liệu phân tích dashboard ${audience} thành công`,
      item: {
        summary: {
          totalRevenue: netRevenue,
          netRevenue,
          grossRevenue,
          grossBeforeDiscount,
          totalVipDiscount,
          totalVoucherDiscount,
          totalDiscount,
          totalRefunded,
          revenueToday:
            revenueByDay.find((item) => item.key === todayKey)?.amount ?? 0,
          revenueThisWeek:
            revenueByWeek.find((item) => item.key === currentWeekKey)?.amount ??
            0,
          revenueThisMonth:
            revenueByMonth.find((item) => item.key === currentMonthKey)
              ?.amount ?? 0,
          totalBookings: bookings.length,
          activeBookings: activeBookings.length,
          paidBookings: new Set(
            bookings
              .filter((booking) =>
                booking.ThanhToan.some(
                  (payment) => payment.trang_thai === 'PAID',
                ),
              )
              .map((booking) => booking.id),
          ).size,
          statusBreakdown,
        },
        revenueByDay,
        revenueByWeek,
        revenueByMonth,
        bookingsByBusinessType: [...businessTypeStats.values()].sort(
          (first, second) => second.bookings - first.bookings,
        ),
        bookingsByRoom: [...roomStats.values()]
          .sort(
            (first, second) =>
              second.bookings - first.bookings ||
              second.revenue - first.revenue,
          )
          .slice(0, 5),
      },
    };
  }

  async getHostBookingCalendar(
    hostId: number,
    from?: string,
    to?: string,
    roomIdRaw?: string | number,
  ) {
    const startDate = from ? parseBangkokRangeStart(from) : null;
    const endInclusive = to ? parseBangkokRangeEnd(to) : null;

    if (
      !startDate ||
      !endInclusive ||
      Number.isNaN(startDate.getTime()) ||
      Number.isNaN(endInclusive.getTime()) ||
      startDate > endInclusive
    ) {
      throw new BadRequestException('Khoảng thời gian lịch không hợp lệ');
    }

    let parsedRoomId: number | undefined;
    if (
      roomIdRaw !== undefined &&
      roomIdRaw !== null &&
      String(roomIdRaw).trim() !== ''
    ) {
      const candidate = Number(roomIdRaw);
      if (!Number.isInteger(candidate) || candidate <= 0) {
        throw new BadRequestException('Mã phòng không hợp lệ');
      }
      const ownedRoom = await this.prisma.phong.findFirst({
        where: {
          id: candidate,
          host_id: hostId,
          isDeleted: false,
        },
        select: { id: true },
      });
      if (!ownedRoom) {
        throw new NotFoundException(
          'Không tìm thấy phòng thuộc quyền quản lý của bạn',
        );
      }
      parsedRoomId = candidate;
    }

    const now = new Date();
    const items = await this.prisma.datPhong.findMany({
      where: {
        isDeleted: false,
        ...(parsedRoomId !== undefined ? { ma_phong: parsedRoomId } : {}),
        Phong: { host_id: hostId },
        AND: [
          {
            OR: [
              { trang_thai: 'completed' },
              buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
            ],
          },
          { ngay_den: { lte: endInclusive } },
          { ngay_di: { gt: startDate } },
        ],
      },
      orderBy: { ngay_den: 'asc' },
      include: bookingListInclude,
    });

    return {
      message: 'Lấy lịch booking của host thành công',
      items: items.map((item) => this.serializeBooking(item)),
    };
  }

  async getHostBookingDetail(bookingId: number, hostId: number) {
    const booking = await this.findBookingForHostOrThrow(bookingId, hostId);

    return {
      message: 'Chi tiết booking của host',
      item: this.serializeBooking(booking),
    };
  }
}
