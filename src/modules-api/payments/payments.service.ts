import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import {
  MOCK_PAYMENT_EXPIRE_MINUTES,
  VIETQR_CALLBACK_PASSWORD,
  VIETQR_CALLBACK_TOKEN_SECRET,
  VIETQR_CALLBACK_USERNAME,
} from 'src/common/constant/app.constant';
import {
  assertCheckInNotInPast,
  assertBookingStayWindow,
  assertMinimumOneNight,
  assertNoOtherPendingHoldForRoomType,
  buildActiveBookingHoldWhere,
  buildActivePendingHoldWhere,
  calculateBookingPricingBreakdown,
  calculatePeakOccupiedRooms,
  calculateStayUnits,
  lockRoomForBooking,
  lockRoomTypeForBooking,
  normalizeBookingBreakdown,
  resolveAndValidateBookingGuests,
  resolveBookingHoldExpiry,
} from 'src/common/helpers/booking-query';
import { calculateBookingDiscountBreakdown } from 'src/common/helpers/vip-voucher/discount-pricing.helper';
import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { VipService } from '../vip/vip.service';
import {
  VouchersService,
  type ReservedVoucherCheckoutPlan,
} from '../vouchers/vouchers.service';
import type {
  CheckoutBookingDto,
  ConfirmMockPaymentDto,
  FailMockPaymentDto,
  RetryMockPaymentDto,
} from './dto/mock-payment.dto';
import type { VietQrTransactionSyncDto } from './dto/vietqr-transaction-sync.dto';
import {
  buildMockBankNote,
  buildMockBankTransferPayload,
  buildMockOrderId,
  buildMockTransId,
  computeMockPaymentExpiry,
  createVietQrCallbackToken,
  getMockPaymentMethodLabel,
  getVietQrConfigFromEnv,
  isValidVietQrBasicAuth,
  isValidVietQrCallbackToken,
  type MockPaymentMethod,
  normalizeMockPaymentMethod,
  parseVietQrBookingId,
} from './mock-payment.helper';

const paymentSelect = {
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

type SelectedPayment = Prisma.ThanhToanGetPayload<{
  select: typeof paymentSelect;
}>;

const paymentBookingSelect = {
  id: true,
  ma_nguoi_dat: true,
  loai_phong_id: true,
  ten_loai_phong_snapshot: true,
  so_luong_phong_dat: true,
  ngay_den: true,
  ngay_di: true,
  so_luong_khach: true,
  so_nguoi_lon: true,
  so_tre_em: true,
  so_thu_cung: true,
  gia_don_vi: true,
  tien_phong: true,
  phu_thu_tre_em: true,
  phu_thu_thu_cung: true,
  tam_tinh: true,
  hang_vip_id: true,
  ten_hang_vip_snapshot: true,
  ty_le_giam_vip: true,
  tien_giam_vip: true,
  voucher_id: true,
  ma_voucher_snapshot: true,
  tien_giam_voucher: true,
  tong_giam_gia: true,
  tong_tien: true,
  trang_thai: true,
  het_han_giu_cho: true,
  ten_nguoi_dat: true,
  sdt_nguoi_dat: true,
  email_nguoi_dat: true,
  yeu_cau_dac_biet: true,
  createdAt: true,
  LoaiPhong: {
    select: {
      id: true,
      ten_loai_phong: true,
      so_luong_phong: true,
      gia_tien: true,
      trang_thai: true,
      isDeleted: true,
    },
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
  Phong: {
    select: {
      id: true,
      ten_phong: true,
      gia_tien: true,
      phu_thu_tre_em: true,
      phu_thu_thu_cung: true,
      host_id: true,
      trang_thai: true,
      isDeleted: true,
      cho_phep_thu_cung: true,
      so_thu_cung_toi_da: true,
      LoaiHinhKinhDoanh: {
        select: {
          id: true,
          ho_tro_loai_phong: true,
        },
      },
      NguoiDung: {
        select: {
          id: true,
          isDeleted: true,
          roleId: true,
        },
      },
    },
  },
  ThanhToan: {
    where: {
      isDeleted: false,
    },
    orderBy: {
      id: 'desc',
    },
    select: paymentSelect,
  },
} as const;

const lockedBookingSelect = {
  id: true,
  ma_phong: true,
  loai_phong_id: true,
  ten_loai_phong_snapshot: true,
  so_luong_phong_dat: true,
  ngay_den: true,
  ngay_di: true,
  gia_don_vi: true,
  tien_phong: true,
  phu_thu_tre_em: true,
  phu_thu_thu_cung: true,
  tam_tinh: true,
  hang_vip_id: true,
  ten_hang_vip_snapshot: true,
  ty_le_giam_vip: true,
  tien_giam_vip: true,
  voucher_id: true,
  ma_voucher_snapshot: true,
  tien_giam_voucher: true,
  tong_giam_gia: true,
  tong_tien: true,
  trang_thai: true,
  het_han_giu_cho: true,
  ten_nguoi_dat: true,
  sdt_nguoi_dat: true,
  email_nguoi_dat: true,
  yeu_cau_dac_biet: true,
  createdAt: true,
  LoaiPhong: {
    select: {
      id: true,
      ten_loai_phong: true,
      so_luong_phong: true,
      gia_tien: true,
      trang_thai: true,
      isDeleted: true,
    },
  },
  Phong: {
    select: {
      id: true,
      ten_phong: true,
      gia_tien: true,
      phu_thu_tre_em: true,
      phu_thu_thu_cung: true,
      host_id: true,
      trang_thai: true,
      isDeleted: true,
      LoaiHinhKinhDoanh: {
        select: {
          id: true,
          ho_tro_loai_phong: true,
        },
      },
      NguoiDung: {
        select: {
          id: true,
          isDeleted: true,
          roleId: true,
        },
      },
    },
  },
} as const;

type SelectedBookingWithPayments = Prisma.DatPhongGetPayload<{
  select: typeof paymentBookingSelect;
}>;

const calculateBookingNights = (checkIn: Date, checkOut: Date): number => {
  if (
    Number.isNaN(checkIn.getTime()) ||
    Number.isNaN(checkOut.getTime()) ||
    checkOut.getTime() <= checkIn.getTime()
  ) {
    throw new BadRequestException(
      'Ngày giờ trả phòng phải lớn hơn ngày giờ nhận phòng',
    );
  }
  return calculateStayUnits(checkIn, checkOut) ?? 1;
};

const calculateBookingTotalAmount = (
  giaTien: unknown,
  checkIn: Date,
  checkOut: Date,
  roomQuantity = 1,
): number => {
  const nights = calculateBookingNights(checkIn, checkOut);
  const safeRoomQty = Math.max(1, Math.floor(Number(roomQuantity) || 1));
  return Math.round(Number(giaTien)) * nights * safeRoomQty;
};

const resolveBookingSnapshotPricing = (params: {
  giaDonVi: unknown;
  tongTien: unknown;
  fallbackRoomPrice: unknown;
  checkIn: Date;
  checkOut: Date;
  roomQuantity?: number | null;
  tamTinh?: unknown;
}): { unitPrice: number; totalAmount: number; isFullyDiscounted: boolean } => {
  // tong_tien = 0 là snapshot hợp lệ khi có tạm tính > 0: đơn được VIP/voucher giảm toàn bộ.
  const isFullyDiscounted =
    params.tongTien !== null &&
    params.tongTien !== undefined &&
    Number(params.tongTien) === 0 &&
    Number(params.tamTinh ?? 0) > 0;
  const hasSnapshotUnit =
    params.giaDonVi !== null &&
    params.giaDonVi !== undefined &&
    Number(params.giaDonVi) > 0;
  const unitPrice = hasSnapshotUnit
    ? Number(params.giaDonVi)
    : Number(params.fallbackRoomPrice ?? 0);

  const hasSnapshotTotal =
    params.tongTien !== null &&
    params.tongTien !== undefined &&
    (Number(params.tongTien) > 0 || isFullyDiscounted);
  const totalAmount = hasSnapshotTotal
    ? Math.round(Number(params.tongTien))
    : calculateBookingTotalAmount(
        unitPrice,
        params.checkIn,
        params.checkOut,
        params.roomQuantity ?? 1,
      );

  return { unitPrice, totalAmount, isFullyDiscounted };
};

const resolveRelevantPayment = (
  payments: SelectedPayment[],
): SelectedPayment | null => {
  const paidPayment = payments.find((item) => item.trang_thai === 'PAID');
  if (paidPayment) {
    return paidPayment;
  }
  return payments[0] ?? null;
};

const VIETQR_TOKEN_TTL_SECONDS = 300;
const VIETQR_LATE_PAYMENT_NOTE = 'Nhận tiền sau hạn – cần hoàn thủ công';

// Cấu trúc phản hồi theo tài liệu VietQR Transaction Sync.
const buildVietQrError = (errorReason: string, toastMessage: string) => ({
  error: true,
  errorReason,
  toastMessage,
  object: null,
});

const buildVietQrSuccess = (
  toastMessage: string,
  paymentId: number | null,
) => ({
  error: false,
  errorReason: null,
  toastMessage,
  object: { reftransactionid: paymentId === null ? null : String(paymentId) },
});

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly vipService?: VipService,
    @Optional() private readonly vouchersService?: VouchersService,
  ) {}

  private serializePaymentForMethod<
    T extends { phuong_thuc?: string | null; so_tien?: unknown } | null,
  >(
    payment: T,
    bookingId: number,
  ): T extends null
    ? null
    : T & {
        noi_dung_chuyen_khoan?: string;
        qr_code_url?: string | null;
      } {
    if (!payment) {
      return payment as never;
    }

    const normalizedPayment = {
      ...payment,
      ...(payment.so_tien !== undefined
        ? { so_tien: Number(payment.so_tien) }
        : {}),
    };

    if (normalizedPayment.phuong_thuc !== 'MOCK_BANK') {
      return normalizedPayment as never;
    }

    const vietQr = buildMockBankTransferPayload({
      bookingId,
      amount: Math.round(Number(normalizedPayment.so_tien ?? 0)),
    });
    if (vietQr.missingConfig) {
      this.logger.warn(
        `Thiếu cấu hình VIETQR_BANK_ID, VIETQR_ACCOUNT_NO hoặc VIETQR_ACCOUNT_NAME nên không tạo qr_code_url cho booking #${bookingId}`,
      );
    }

    return {
      ...normalizedPayment,
      noi_dung_chuyen_khoan: vietQr.noi_dung_chuyen_khoan,
      qr_code_url: vietQr.qr_code_url,
    } as never;
  }

  private toBookingSummary(booking: SelectedBookingWithPayments) {
    const nights = calculateBookingNights(booking.ngay_den, booking.ngay_di);
    const breakdown = normalizeBookingBreakdown(booking);
    const holdExpiry = resolveBookingHoldExpiry(
      booking,
      MOCK_PAYMENT_EXPIRE_MINUTES,
    );

    return {
      id: booking.id,
      ma_phong: booking.Phong.id,
      ten_phong: booking.Phong.ten_phong,
      loai_phong_id: breakdown.loai_phong_id,
      ten_loai_phong_snapshot: breakdown.ten_loai_phong_snapshot,
      so_luong_phong_dat: breakdown.so_luong_phong_dat,
      ngay_den: booking.ngay_den,
      ngay_di: booking.ngay_di,
      so_luong_khach: breakdown.so_luong_khach,
      so_nguoi_lon: breakdown.so_nguoi_lon,
      so_tre_em: breakdown.so_tre_em,
      so_thu_cung: breakdown.so_thu_cung,
      do_tuoi_tre_em: breakdown.do_tuoi_tre_em,
      gia_don_vi: breakdown.gia_don_vi,
      tien_phong: breakdown.tien_phong,
      phu_thu_tre_em: breakdown.phu_thu_tre_em,
      phu_thu_thu_cung: breakdown.phu_thu_thu_cung,
      tam_tinh: breakdown.tam_tinh,
      hang_vip_id: breakdown.hang_vip_id,
      ten_hang_vip_snapshot: breakdown.ten_hang_vip_snapshot,
      ty_le_giam_vip: breakdown.ty_le_giam_vip,
      tien_giam_vip: breakdown.tien_giam_vip,
      voucher_id: breakdown.voucher_id,
      ma_voucher_snapshot: breakdown.ma_voucher_snapshot,
      tien_giam_voucher: breakdown.tien_giam_voucher,
      tong_giam_gia: breakdown.tong_giam_gia,
      trang_thai: booking.trang_thai,
      het_han_giu_cho: booking.het_han_giu_cho ?? holdExpiry.hold_expires_at,
      ten_nguoi_dat: booking.ten_nguoi_dat ?? null,
      sdt_nguoi_dat: booking.sdt_nguoi_dat ?? null,
      email_nguoi_dat: booking.email_nguoi_dat ?? null,
      yeu_cau_dac_biet: booking.yeu_cau_dac_biet ?? null,
      so_dem: nights,
      tong_tien: breakdown.tong_tien,
      hold_expires_at: holdExpiry.hold_expires_at,
      is_hold_expired: holdExpiry.is_hold_expired,
    };
  }

  private async findUserBookingOrThrow(
    bookingId: number,
    userId: number,
  ): Promise<SelectedBookingWithPayments> {
    const booking = await this.prisma.datPhong.findFirst({
      where: {
        id: bookingId,
        isDeleted: false,
        ma_nguoi_dat: userId,
      },
      select: paymentBookingSelect,
    });

    if (!booking) {
      throw new NotFoundException('Không tìm thấy đơn đặt phòng');
    }

    return booking;
  }

  private async expireOutdatedPendingPayments(
    bookingId: number,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
    now: Date = new Date(),
  ): Promise<void> {
    await client.thanhToan.updateMany({
      where: {
        dat_phong_id: bookingId,
        isDeleted: false,
        trang_thai: 'PENDING',
        expired_at: {
          lte: now,
        },
      },
      data: {
        trang_thai: 'CANCELLED',
        ghi_chu: 'Phiên thanh toán đã hết hạn',
        updatedAt: now,
      },
    });
  }

  private async prepareBookingForPayment(bookingId: number, userId: number) {
    await this.expireOutdatedPendingPayments(bookingId);
    const booking = await this.findUserBookingOrThrow(bookingId, userId);

    if (booking.trang_thai === 'cancelled') {
      throw new BadRequestException(
        'Đơn đặt phòng đã bị hủy, không thể thanh toán',
      );
    }

    if (booking.trang_thai === 'expired') {
      throw new BadRequestException(
        'Đơn đặt phòng đã hết hạn giữ chỗ, vui lòng đặt lại',
      );
    }

    if (booking.trang_thai === 'no_show') {
      throw new BadRequestException(
        'Đơn đặt phòng đã được ghi nhận không đến, không thể thanh toán',
      );
    }

    const host = booking.Phong.NguoiDung;
    if (
      booking.Phong.isDeleted ||
      booking.Phong.trang_thai !== 'approved' ||
      (host && (host.isDeleted || host.roleId !== 3))
    ) {
      throw new BadRequestException(
        'Phòng hiện không còn khả dụng để thanh toán',
      );
    }

    if (booking.ngay_di.getTime() <= Date.now()) {
      throw new BadRequestException(
        'Thời gian lưu trú của đơn đặt phòng đã qua, không thể thanh toán',
      );
    }

    const hasPaidRecord = booking.ThanhToan.some(
      (item) => item.trang_thai === 'PAID',
    );
    if (
      booking.trang_thai === 'confirmed' ||
      booking.trang_thai === 'checked_in' ||
      booking.trang_thai === 'completed' ||
      hasPaidRecord
    ) {
      throw new BadRequestException('Đơn đặt phòng này đã được thanh toán');
    }

    const { totalAmount: amount, isFullyDiscounted } =
      resolveBookingSnapshotPricing({
        giaDonVi: booking.gia_don_vi,
        tongTien: booking.tong_tien,
        tamTinh: booking.tam_tinh,
        fallbackRoomPrice:
          booking.LoaiPhong?.gia_tien ?? booking.Phong.gia_tien,
        checkIn: booking.ngay_den,
        checkOut: booking.ngay_di,
        roomQuantity: booking.so_luong_phong_dat,
      });

    if (amount <= 0 && !isFullyDiscounted) {
      throw new BadRequestException('Số tiền thanh toán không hợp lệ');
    }

    return { booking, amount };
  }

  private resolveTargetPendingPayment(
    payments: SelectedPayment[],
    paymentId?: number,
  ): SelectedPayment {
    const pendingPayments = payments.filter(
      (item) => item.trang_thai === 'PENDING',
    );

    const target = paymentId
      ? pendingPayments.find((item) => item.id === paymentId)
      : pendingPayments[0];

    if (!target) {
      throw new BadRequestException(
        'Không có phiên thanh toán đang chờ. Vui lòng tạo phiên mới.',
      );
    }

    if (target.expired_at && target.expired_at.getTime() <= Date.now()) {
      throw new BadRequestException(
        'Phiên thanh toán đã hết hạn. Vui lòng thử thanh toán lại.',
      );
    }

    return target;
  }

  private async sendPaymentSuccessNotifications(params: {
    bookingId: number;
    guestUserId: number;
    hostUserId: number;
    roomName: string;
    methodLabel: string;
  }): Promise<void> {
    await Promise.all([
      this.notifications.create({
        userId: params.guestUserId,
        type: 'payment_success',
        title: `Thanh toán ${params.methodLabel} thành công`,
        content: `Thanh toán cho đơn đặt phòng #${params.bookingId} (${params.roomName}) đã hoàn tất.`,
        path: `/app/bookings/${params.bookingId}`,
      }),
      this.notifications.create({
        userId: params.hostUserId,
        type: 'payment_success',
        title: 'Khách đã thanh toán đặt phòng',
        content: `Khách đã thanh toán ${params.methodLabel} cho đơn đặt phòng #${params.bookingId} (${params.roomName}).`,
        path: `/app/host/bookings/${params.bookingId}`,
      }),
      this.notifications.notifyAdmins({
        type: 'payment_success',
        title: `Đơn đặt phòng đã thanh toán ${params.methodLabel}`,
        content: `Đơn đặt phòng #${params.bookingId} (${params.roomName}) đã hoàn tất thanh toán (${params.methodLabel}).`,
        path: `/app/admin/bookings/${params.bookingId}`,
      }),
    ]);
  }

  private async assertExistingBookingInventoryTx(
    tx: Prisma.TransactionClient,
    params: {
      bookingId: number;
      roomId: number;
      roomTypeId?: number | null;
      roomQuantity?: number | null;
      checkIn: Date;
      checkOut: Date;
      now: Date;
      errorSuffix: string;
    },
  ): Promise<void> {
    if (params.roomTypeId != null) {
      await lockRoomTypeForBooking(tx, params.roomTypeId);
      const roomType = await tx.loaiPhong.findFirst({
        where: {
          id: params.roomTypeId,
          ma_phong: params.roomId,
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
          `Hạng phòng hiện không còn khả dụng, ${params.errorSuffix}`,
        );
      }

      const qty = Math.max(
        1,
        Math.floor(Number(params.roomQuantity ?? 1) || 1),
      );
      const overlapping = await tx.datPhong.findMany({
        where: {
          id: { not: params.bookingId },
          isDeleted: false,
          loai_phong_id: params.roomTypeId,
          ...buildActiveBookingHoldWhere(
            params.now,
            MOCK_PAYMENT_EXPIRE_MINUTES,
          ),
          AND: [
            { ngay_den: { lt: params.checkOut } },
            { ngay_di: { gt: params.checkIn } },
          ],
        },
        select: {
          ngay_den: true,
          ngay_di: true,
          so_luong_phong_dat: true,
        },
      });
      const peakOccupied = calculatePeakOccupiedRooms(
        overlapping,
        params.checkIn,
        params.checkOut,
      );
      const remaining = Math.max(0, roomType.so_luong_phong - peakOccupied);
      if (remaining < qty) {
        throw new BadRequestException(
          `Hạng phòng "${roomType.ten_loai_phong}" không đủ phòng trống trong khoảng thời gian này, ${params.errorSuffix}`,
        );
      }
      return;
    }

    const overlapBooking = await tx.datPhong.findFirst({
      where: {
        id: { not: params.bookingId },
        isDeleted: false,
        ma_phong: params.roomId,
        ...buildActiveBookingHoldWhere(params.now, MOCK_PAYMENT_EXPIRE_MINUTES),
        AND: [
          { ngay_den: { lt: params.checkOut } },
          { ngay_di: { gt: params.checkIn } },
        ],
      },
      select: { id: true },
    });

    if (overlapBooking) {
      throw new BadRequestException(
        `Phòng đã được đặt trong khoảng thời gian này, ${params.errorSuffix}`,
      );
    }
  }

  async checkoutBooking(body: CheckoutBookingDto, userId: number) {
    const {
      ma_phong,
      loai_phong_id,
      so_luong_phong_dat,
      ngay_den,
      ngay_di,
      so_luong_khach,
      so_nguoi_lon,
      so_tre_em,
      do_tuoi_tre_em,
      so_thu_cung,
      ten_nguoi_dat,
      sdt_nguoi_dat,
      email_nguoi_dat,
      yeu_cau_dac_biet,
    } = body;
    const checkIn = new Date(ngay_den);
    const checkOut = new Date(ngay_di);

    const stayUnits = assertMinimumOneNight(checkIn, checkOut);
    assertCheckInNotInPast(checkIn);
    assertBookingStayWindow(checkIn, checkOut);
    const method = normalizeMockPaymentMethod(body.paymentMethod, 'SIMULATED');
    const methodLabel = getMockPaymentMethodLabel(method);
    const now = new Date();
    const expiredAt = computeMockPaymentExpiry(
      now,
      MOCK_PAYMENT_EXPIRE_MINUTES,
    );

    const created = await this.prisma.$transaction(async (tx) => {
      await lockRoomForBooking(tx, ma_phong);

      // M3: mạng chậm khiến khách bấm lại khi đơn trước đã tạo → trả lại chính đơn đang giữ chỗ
      // thay vì để khách tự bị chặn. Chỉ khớp đúng khách + đúng lựa chọn, nên không lộ đơn của người khác.
      const ownHold = await tx.datPhong.findFirst({
        where: {
          isDeleted: false,
          ma_phong,
          ma_nguoi_dat: userId,
          loai_phong_id: loai_phong_id ?? null,
          so_luong_phong_dat: so_luong_phong_dat ?? 1,
          ngay_den: checkIn,
          ngay_di: checkOut,
          ...buildActivePendingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
        },
        select: paymentBookingSelect,
      });
      if (ownHold) {
        return { existingHold: ownHold };
      }

      const room = await tx.phong.findFirst({
        where: {
          id: ma_phong,
          isDeleted: false,
          trang_thai: 'approved',
          NguoiDung: {
            isDeleted: false,
            roleId: 3,
          },
        },
        select: {
          id: true,
          khach: true,
          cho_phep_thu_cung: true,
          so_thu_cung_toi_da: true,
          gia_tien: true,
          phu_thu_tre_em: true,
          phu_thu_thu_cung: true,
          ten_phong: true,
          host_id: true,
          loai_hinh_id: true,
          vi_tri_Id: true,
          LoaiHinhKinhDoanh: {
            select: {
              id: true,
              ho_tro_loai_phong: true,
            },
          },
        },
      });

      if (!room) {
        throw new BadRequestException(
          'Không tìm thấy phòng hoặc phòng chưa được duyệt',
        );
      }

      if (room.host_id === userId) {
        throw new BadRequestException(
          'Bạn không thể tự đặt phòng do mình quản lý',
        );
      }

      const isHotel = Boolean(room.LoaiHinhKinhDoanh?.ho_tro_loai_phong);
      let selectedRoomType: {
        id: number;
        ten_loai_phong: string;
        so_khach_toi_da: number;
        so_luong_phong: number;
        gia_tien: unknown;
        phu_thu_tre_em: unknown;
        phu_thu_thu_cung: unknown;
        cho_phep_thu_cung: boolean;
        so_thu_cung_toi_da: number;
      } | null = null;
      let roomQuantity = 1;

      if (isHotel) {
        if (loai_phong_id == null) {
          throw new BadRequestException(
            'Vui lòng chọn hạng phòng trước khi đặt chỗ nghỉ này',
          );
        }
        roomQuantity = so_luong_phong_dat ?? 1;
        if (
          !Number.isInteger(roomQuantity) ||
          roomQuantity < 1 ||
          roomQuantity > 50
        ) {
          throw new BadRequestException(
            'Số lượng phòng đặt phải là số nguyên từ 1 đến 50',
          );
        }
        await lockRoomTypeForBooking(tx, loai_phong_id);
        const foundType = await tx.loaiPhong.findFirst({
          where: {
            id: loai_phong_id,
            ma_phong,
            isDeleted: false,
            trang_thai: 'ACTIVE',
          },
        });
        if (!foundType) {
          throw new BadRequestException(
            'Hạng phòng không tồn tại hoặc hiện đã tạm ngưng bán',
          );
        }
        if (roomQuantity > foundType.so_luong_phong) {
          throw new BadRequestException(
            `Hạng phòng "${foundType.ten_loai_phong}" chỉ có tối đa ${foundType.so_luong_phong} phòng`,
          );
        }
        selectedRoomType = foundType;
      } else {
        if (loai_phong_id != null) {
          throw new BadRequestException(
            'Loại hình chỗ nghỉ này không hỗ trợ đặt theo hạng phòng',
          );
        }
        if (so_luong_phong_dat != null && so_luong_phong_dat !== 1) {
          throw new BadRequestException(
            'Loại hình chỗ nghỉ này chỉ hỗ trợ đặt 1 đơn vị mỗi lần',
          );
        }
      }

      const pricingSource = selectedRoomType
        ? {
            khach: selectedRoomType.so_khach_toi_da,
            cho_phep_thu_cung: selectedRoomType.cho_phep_thu_cung,
            so_thu_cung_toi_da: selectedRoomType.so_thu_cung_toi_da,
            gia_tien: selectedRoomType.gia_tien,
            phu_thu_tre_em: selectedRoomType.phu_thu_tre_em,
            phu_thu_thu_cung: selectedRoomType.phu_thu_thu_cung,
          }
        : {
            khach: room.khach,
            cho_phep_thu_cung: room.cho_phep_thu_cung,
            so_thu_cung_toi_da: room.so_thu_cung_toi_da,
            gia_tien: room.gia_tien,
            phu_thu_tre_em: room.phu_thu_tre_em,
            phu_thu_thu_cung: room.phu_thu_thu_cung,
          };

      const guests = resolveAndValidateBookingGuests({
        adults: so_nguoi_lon,
        children: so_tre_em,
        childAges: do_tuoi_tre_em,
        pets: so_thu_cung,
        legacyGuestCount: so_luong_khach,
        roomQuantity,
        room: pricingSource,
      });

      if (selectedRoomType) {
        const overlapping = await tx.datPhong.findMany({
          where: {
            isDeleted: false,
            loai_phong_id: selectedRoomType.id,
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
        const remaining = Math.max(
          0,
          selectedRoomType.so_luong_phong - peakOccupied,
        );
        if (remaining < roomQuantity) {
          throw new BadRequestException(
            remaining === 0
              ? `Hạng phòng "${selectedRoomType.ten_loai_phong}" đã hết phòng trong khoảng thời gian này`
              : `Hạng phòng "${selectedRoomType.ten_loai_phong}" chỉ còn ${remaining} phòng trống trong khoảng thời gian này (bạn đang chọn ${roomQuantity} phòng)`,
          );
        }
        await assertNoOtherPendingHoldForRoomType(tx, {
          roomType: selectedRoomType,
          checkIn,
          checkOut,
          now,
          holdWindowMinutes: MOCK_PAYMENT_EXPIRE_MINUTES,
        });
      } else {
        const overlapBooking = await tx.datPhong.findFirst({
          where: {
            isDeleted: false,
            ma_phong,
            ...buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
            AND: [{ ngay_den: { lt: checkOut } }, { ngay_di: { gt: checkIn } }],
          },
          select: { id: true },
        });

        if (overlapBooking) {
          throw new BadRequestException(
            'Phòng đã được đặt trong khoảng thời gian này',
          );
        }
      }

      const pricing = calculateBookingPricingBreakdown({
        unitPrice: pricingSource.gia_tien,
        childSurchargePerNight: pricingSource.phu_thu_tre_em,
        petSurchargePerNight: pricingSource.phu_thu_thu_cung,
        stayUnits,
        roomQuantity,
        childAges: guests.do_tuoi_tre_em,
        pets: guests.so_thu_cung,
      });

      const activeVipTier = this.vipService
        ? await this.vipService.getActiveVipDiscountForUser(userId, tx, now)
        : null;

      let reservedVoucherPlan: ReservedVoucherCheckoutPlan | null = null;
      const hasVoucherRequest =
        Boolean(body.voucher_code) || Boolean(body.voucher_khach_hang_id);

      if (hasVoucherRequest) {
        if (!this.vouchersService) {
          throw new BadRequestException(
            'Hệ thống mã giảm giá hiện chưa sẵn sàng',
          );
        }
        reservedVoucherPlan =
          await this.vouchersService.reserveVoucherForCheckoutTx(tx, {
            userId,
            room: {
              id: room.id,
              loai_hinh_id: room.loai_hinh_id,
              vi_tri_Id: room.vi_tri_Id,
            },
            subtotal: pricing.tong_tien,
            vipTier: activeVipTier,
            voucherCode: body.voucher_code,
            voucherKhachHangId: body.voucher_khach_hang_id,
            now,
          });
      }

      const discount =
        reservedVoucherPlan?.discountBreakdown ??
        calculateBookingDiscountBreakdown({
          subtotal: pricing.tong_tien,
          vipTier: activeVipTier,
        });

      let contactName = ten_nguoi_dat?.trim() || null;
      let contactPhone = sdt_nguoi_dat?.trim() || null;
      let contactEmail = email_nguoi_dat?.trim() || null;
      if (
        (!contactName || !contactPhone || !contactEmail) &&
        typeof (tx as { nguoiDung?: { findFirst?: unknown } }).nguoiDung
          ?.findFirst === 'function'
      ) {
        const guestUser = await tx.nguoiDung.findFirst({
          where: { id: userId, isDeleted: false },
          select: { name: true, phone: true, email: true },
        });
        if (guestUser) {
          contactName = contactName ?? (guestUser.name?.trim() || null);
          contactPhone = contactPhone ?? (guestUser.phone?.trim() || null);
          contactEmail = contactEmail ?? (guestUser.email?.trim() || null);
        }
      }

      const booking = await tx.datPhong.create({
        data: {
          ma_phong,
          loai_phong_id: selectedRoomType?.id ?? null,
          ten_loai_phong_snapshot: selectedRoomType?.ten_loai_phong ?? null,
          so_luong_phong_dat: roomQuantity,
          ngay_den: checkIn,
          ngay_di: checkOut,
          so_luong_khach: guests.so_luong_khach,
          so_nguoi_lon: guests.so_nguoi_lon,
          so_tre_em: guests.so_tre_em,
          so_thu_cung: guests.so_thu_cung,
          gia_don_vi: pricing.unitPrice,
          tien_phong: pricing.tien_phong,
          phu_thu_tre_em: pricing.phu_thu_tre_em,
          phu_thu_thu_cung: pricing.phu_thu_thu_cung,
          tam_tinh: discount.tam_tinh,
          hang_vip_id: discount.hang_vip_id,
          ten_hang_vip_snapshot: discount.ten_hang_vip_snapshot,
          ty_le_giam_vip: discount.ty_le_giam_vip,
          tien_giam_vip: discount.tien_giam_vip,
          voucher_id: discount.voucher_id,
          ma_voucher_snapshot: discount.ma_voucher_snapshot,
          tien_giam_voucher: discount.tien_giam_voucher,
          tong_giam_gia: discount.tong_giam_gia,
          tong_tien: discount.tong_tien,
          het_han_giu_cho: expiredAt,
          ten_nguoi_dat: contactName,
          sdt_nguoi_dat: contactPhone,
          email_nguoi_dat: contactEmail,
          yeu_cau_dac_biet: yeu_cau_dac_biet ?? null,
          ma_nguoi_dat: userId,
          trang_thai: 'pending',
          ...(guests.do_tuoi_tre_em.length > 0
            ? {
                TreEmDatPhong: {
                  create: guests.do_tuoi_tre_em.map((tuoi) => ({ tuoi })),
                },
              }
            : {}),
        },
        select: paymentBookingSelect,
      });

      if (reservedVoucherPlan && this.vouchersService) {
        await this.vouchersService.attachReservedVoucherToBookingTx(tx, {
          plan: reservedVoucherPlan,
          bookingId: booking.id,
          userId,
          now,
        });
      }

      const payment = await tx.thanhToan.create({
        data: {
          dat_phong_id: booking.id,
          ma_nguoi_dung: userId,
          so_tien: discount.tong_tien,
          phuong_thuc: method,
          order_id: buildMockOrderId(booking.id),
          trang_thai: 'PENDING',
          ghi_chu:
            method === 'MOCK_BANK'
              ? buildMockBankNote(booking.id)
              : `Phiên ${methodLabel} đang chờ xác nhận`,
          expired_at: expiredAt,
        },
        select: paymentSelect,
      });

      return {
        booking: {
          ...booking,
          ThanhToan: [payment],
        },
        payment,
        roomName: room.ten_phong,
        roomHostId: room.host_id,
      };
    });

    const existing = created.existingHold;
    if (existing) {
      return {
        message: 'Bạn đã có đơn giữ chỗ cho lựa chọn này, tiếp tục thanh toán',
        item: {
          booking: this.toBookingSummary(existing),
          payment: this.serializePaymentForMethod(
            resolveRelevantPayment(existing.ThanhToan),
            existing.id,
          ),
        },
      };
    }

    // Đơn được giảm giá toàn bộ: không có tiền để chuyển, xác nhận ngay bằng luồng confirm sẵn có.
    if (Number(created.payment.so_tien) === 0) {
      return this.confirmMockPayment(
        created.booking.id,
        { paymentId: created.payment.id },
        userId,
      );
    }

    await Promise.all([
      this.notifications.create({
        userId,
        type: 'booking_created',
        title: `Đã tạo đơn đặt phòng, chờ ${methodLabel}`,
        content: `Đơn đặt phòng #${created.booking.id} cho phòng ${created.roomName} đã được tạo. Vui lòng xác nhận thanh toán để hoàn tất.`,
        path: `/app/bookings/${created.booking.id}/payment`,
      }),
      this.notifications.create({
        userId: created.roomHostId,
        type: 'booking_created',
        title: 'Bạn có đơn đặt phòng mới',
        content: `Có đơn đặt phòng #${created.booking.id} mới cho phòng ${created.roomName}, đang chờ khách xác nhận thanh toán.`,
        path: `/app/host/bookings/${created.booking.id}`,
      }),
      this.notifications.notifyAdmins({
        type: 'booking_created',
        title: 'Có đơn đặt phòng mới',
        content: `Đơn đặt phòng #${created.booking.id} mới được tạo cho phòng ${created.roomName}.`,
        path: `/app/admin/bookings/${created.booking.id}`,
      }),
    ]);

    return {
      message: 'Đã tạo đơn đặt phòng và phiên thanh toán',
      item: {
        booking: this.toBookingSummary(created.booking),
        payment: this.serializePaymentForMethod(
          created.payment,
          created.booking.id,
        ),
      },
    };
  }

  async getBookingPayment(bookingId: number, userId: number) {
    await this.expireOutdatedPendingPayments(bookingId);
    const booking = await this.findUserBookingOrThrow(bookingId, userId);

    return {
      message: 'Lấy thông tin thanh toán thành công',
      item: {
        booking: this.toBookingSummary(booking),
        payment: this.serializePaymentForMethod(
          resolveRelevantPayment(booking.ThanhToan),
          booking.id,
        ),
      },
    };
  }

  async confirmMockPayment(
    bookingId: number,
    dto: ConfirmMockPaymentDto,
    userId: number,
  ) {
    await this.expireOutdatedPendingPayments(bookingId);
    const booking = await this.findUserBookingOrThrow(bookingId, userId);

    const hasPaidBeforeTx = booking.ThanhToan.some(
      (item) => item.trang_thai === 'PAID',
    );
    const isAlreadyConfirmedBeforeTx =
      booking.trang_thai === 'confirmed' && hasPaidBeforeTx;

    let target: SelectedPayment | null = null;
    let finalMethod: MockPaymentMethod = 'SIMULATED';
    let methodLabel = getMockPaymentMethodLabel(finalMethod);

    if (!isAlreadyConfirmedBeforeTx) {
      if (booking.trang_thai === 'expired') {
        throw new BadRequestException(
          'Đơn đặt phòng đã hết hạn giữ chỗ, vui lòng đặt lại',
        );
      }
      if (booking.trang_thai !== 'pending') {
        throw new BadRequestException(
          'Đơn đặt phòng không còn ở trạng thái chờ thanh toán',
        );
      }

      const host = booking.Phong.NguoiDung;
      if (
        booking.Phong.isDeleted ||
        booking.Phong.trang_thai !== 'approved' ||
        (host && (host.isDeleted || host.roleId !== 3))
      ) {
        throw new BadRequestException(
          'Phòng hiện không còn khả dụng để thanh toán',
        );
      }

      if (booking.ngay_di.getTime() <= Date.now()) {
        throw new BadRequestException(
          'Thời gian lưu trú của đơn đặt phòng đã qua, không thể thanh toán',
        );
      }

      const { totalAmount: amount, isFullyDiscounted } =
        resolveBookingSnapshotPricing({
          giaDonVi: booking.gia_don_vi,
          tongTien: booking.tong_tien,
          tamTinh: booking.tam_tinh,
          fallbackRoomPrice:
            booking.LoaiPhong?.gia_tien ?? booking.Phong.gia_tien,
          checkIn: booking.ngay_den,
          checkOut: booking.ngay_di,
          roomQuantity: booking.so_luong_phong_dat,
        });

      if (amount <= 0 && !isFullyDiscounted) {
        throw new BadRequestException('Số tiền thanh toán không hợp lệ');
      }

      target = this.resolveTargetPendingPayment(
        booking.ThanhToan,
        dto.paymentId,
      );

      if (Math.round(Number(target.so_tien)) !== amount) {
        throw new BadRequestException(
          'Số tiền giao dịch không khớp giá phòng hiện tại. Vui lòng tạo phiên thanh toán mới.',
        );
      }

      finalMethod = dto.paymentMethod
        ? normalizeMockPaymentMethod(dto.paymentMethod, target.phuong_thuc)
        : target.phuong_thuc;
      methodLabel = getMockPaymentMethodLabel(finalMethod);
    }

    const paidAt = new Date();
    const transId = target ? buildMockTransId(target.id) : '';

    const txResult = await this.prisma.$transaction((tx) =>
      this.confirmPendingPaymentTx(tx, {
        bookingId,
        userId,
        booking,
        target,
        finalMethod,
        methodLabel,
        transId,
        paidAt,
      }),
    );

    if (!txResult.alreadyConfirmed) {
      await this.sendPaymentSuccessNotifications({
        bookingId: txResult.bookingId,
        guestUserId: txResult.guestUserId,
        hostUserId: txResult.hostUserId,
        roomName: txResult.roomName,
        methodLabel,
      });
    }

    const refreshed = await this.findUserBookingOrThrow(bookingId, userId);
    return {
      message: txResult.alreadyConfirmed
        ? 'Đơn đặt phòng đã được xác nhận thanh toán trước đó'
        : 'Xác nhận thanh toán thành công',
      item: {
        booking: this.toBookingSummary(refreshed),
        payment: this.serializePaymentForMethod(
          resolveRelevantPayment(refreshed.ThanhToan),
          refreshed.id,
        ),
        alreadyConfirmed: txResult.alreadyConfirmed,
      },
    };
  }

  /**
   * API Get Token cho VietQR: kiểm tra Basic Auth rồi cấp Bearer token 300 giây.
   */
  generateVietQrToken(authorization: string | undefined) {
    if (
      !VIETQR_CALLBACK_TOKEN_SECRET ||
      !isValidVietQrBasicAuth(
        authorization,
        VIETQR_CALLBACK_USERNAME,
        VIETQR_CALLBACK_PASSWORD,
      )
    ) {
      throw new UnauthorizedException(
        buildVietQrError(
          'INVALID_AUTH_HEADER',
          'Thông tin xác thực VietQR không hợp lệ',
        ),
      );
    }

    return {
      access_token: createVietQrCallbackToken(
        VIETQR_CALLBACK_TOKEN_SECRET,
        Date.now() + VIETQR_TOKEN_TTL_SECONDS * 1000,
      ),
      token_type: 'Bearer',
      expires_in: VIETQR_TOKEN_TTL_SECONDS,
    };
  }

  /**
   * API Transaction Sync: VietQR báo tiền vào tài khoản; nội dung khớp `STAYLY DP{id}`
   * và đúng số tiền thì tự xác nhận Payment và Booking bằng chính luồng xác nhận hiện có.
   */
  async handleVietQrTransactionSync(
    authorization: string | undefined,
    dto: VietQrTransactionSyncDto,
  ) {
    const token = authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length).trim()
      : '';
    if (
      !isValidVietQrCallbackToken(
        token,
        VIETQR_CALLBACK_TOKEN_SECRET,
        Date.now(),
      )
    ) {
      throw new UnauthorizedException(
        buildVietQrError(
          'INVALID_TOKEN',
          'Token VietQR không hợp lệ hoặc đã hết hạn',
        ),
      );
    }

    const transId =
      dto.transactionid?.trim() || dto.referencenumber?.trim() || '';
    // Log mọi giao dịch đến (mã + số tiền) để đối soát/hoàn tiền thủ công khi bị từ chối.
    this.logger.log(
      `VietQR: nhận giao dịch ${transId || '(không có mã)'}, số tiền ${dto.amount}`,
    );
    if (dto.transType !== 'C') {
      throw this.buildVietQrRejection('Chỉ xử lý giao dịch ghi có', transId);
    }
    const accountNo = getVietQrConfigFromEnv().accountNo;
    if (!accountNo || dto.bankaccount.trim() !== accountNo) {
      throw this.buildVietQrRejection(
        'Tài khoản nhận không khớp cấu hình',
        transId,
      );
    }
    if (!transId) {
      throw this.buildVietQrRejection('Thiếu mã giao dịch ngân hàng', transId);
    }
    const bookingId = parseVietQrBookingId(dto.content);
    if (bookingId === null) {
      throw this.buildVietQrRejection(
        'Nội dung chuyển khoản không chứa mã đơn STAYLY DP{id}',
        transId,
      );
    }

    const processed = await this.prisma.thanhToan.findFirst({
      where: { trans_id: transId },
      select: { id: true },
    });
    if (processed) {
      return buildVietQrSuccess(
        'Giao dịch đã được ghi nhận trước đó',
        processed.id,
      );
    }

    const booking = await this.prisma.datPhong.findFirst({
      where: { id: bookingId, isDeleted: false },
      select: paymentBookingSelect,
    });
    if (!booking) {
      throw this.buildVietQrRejection(
        `Không tìm thấy đơn đặt phòng #${bookingId}`,
        transId,
      );
    }

    const paidPayment = booking.ThanhToan.find(
      (item) => item.trang_thai === 'PAID',
    );
    if (paidPayment) {
      this.logger.warn(
        `VietQR: tiền về cho đơn #${bookingId} đã thanh toán trước đó (giao dịch ${transId}) – cần đối soát`,
      );
      return buildVietQrSuccess(
        'Đơn đặt phòng đã được thanh toán trước đó',
        paidPayment.id,
      );
    }

    const paidAt = new Date();
    const gatewayData = {
      bankaccount: dto.bankaccount,
      amount: dto.amount,
      transType: dto.transType,
      content: dto.content,
      transactionid: dto.transactionid ?? null,
      transactiontime: dto.transactiontime ?? null,
      referencenumber: dto.referencenumber ?? null,
      orderId: dto.orderId ?? null,
      receivedAt: paidAt.toISOString(),
    } satisfies Prisma.InputJsonObject;

    const target = booking.ThanhToan.find(
      (item) => item.trang_thai === 'PENDING',
    );
    if (
      booking.trang_thai !== 'pending' ||
      !target ||
      (target.expired_at && target.expired_at.getTime() <= paidAt.getTime())
    ) {
      return this.recordLateVietQrPayment(bookingId, transId, gatewayData);
    }

    if (Math.round(Number(target.so_tien)) !== dto.amount) {
      throw this.buildVietQrRejection(
        `Số tiền ${dto.amount} không khớp phiên thanh toán #${target.id} của đơn #${bookingId}`,
        transId,
      );
    }

    const methodLabel = getMockPaymentMethodLabel('MOCK_BANK');
    try {
      const txResult = await this.prisma.$transaction((tx) =>
        this.confirmPendingPaymentTx(tx, {
          bookingId,
          userId: booking.ma_nguoi_dat,
          booking,
          target,
          finalMethod: 'MOCK_BANK',
          methodLabel,
          transId,
          paidAt,
          gatewayData,
        }),
      );

      if (!txResult.alreadyConfirmed) {
        await this.sendPaymentSuccessNotifications({
          bookingId: txResult.bookingId,
          guestUserId: txResult.guestUserId,
          hostUserId: txResult.hostUserId,
          roomName: txResult.roomName,
          methodLabel,
        });
      }

      return buildVietQrSuccess(
        'Xác nhận thanh toán thành công',
        txResult.paidPaymentId,
      );
    } catch (error) {
      // Transaction từ chối (hết hạn giữ chỗ, cron vừa hủy, phòng hết...) nhưng tiền đã về.
      if (!(error instanceof BadRequestException)) {
        throw error;
      }
      this.logger.warn(
        `VietQR: không xác nhận được đơn #${bookingId} (${error.message})`,
      );
      return this.recordLateVietQrPayment(bookingId, transId, gatewayData);
    }
  }

  private buildVietQrRejection(reason: string, transId: string) {
    this.logger.warn(
      `VietQR: bỏ qua giao dịch ${transId || '(không có mã)'}: ${reason}`,
    );
    return new BadRequestException(
      buildVietQrError('TRANSACTION_FAILED', reason),
    );
  }

  /**
   * Tiền về khi đơn không còn chờ thanh toán: không xác nhận đơn, chỉ lưu dữ liệu cổng
   * vào ThanhToan mới nhất để hoàn tiền thủ công; trả thành công để VietQR không gửi lại.
   * shortcut: nếu phiên vẫn PENDING, cron hết hạn sẽ ghi đè ghi_chu (du_lieu_cong vẫn còn); cần cột riêng nếu muốn giữ cờ.
   */
  private async recordLateVietQrPayment(
    bookingId: number,
    transId: string,
    gatewayData: Prisma.InputJsonObject,
  ) {
    const payments = await this.prisma.thanhToan.findMany({
      where: { dat_phong_id: bookingId, isDeleted: false },
      orderBy: { id: 'desc' },
      select: { id: true, trang_thai: true },
    });
    const paidPayment = payments.find((item) => item.trang_thai === 'PAID');
    if (paidPayment) {
      this.logger.warn(
        `VietQR: tiền về cho đơn #${bookingId} đã thanh toán trước đó (giao dịch ${transId}) – cần đối soát`,
      );
      return buildVietQrSuccess(
        'Đơn đặt phòng đã được thanh toán trước đó',
        paidPayment.id,
      );
    }

    const latestPayment = payments[0];
    this.logger.warn(
      `VietQR: nhận tiền sau hạn cho đơn #${bookingId} (giao dịch ${transId}) – cần hoàn thủ công`,
    );
    if (latestPayment) {
      await this.prisma.thanhToan.updateMany({
        where: {
          id: latestPayment.id,
          isDeleted: false,
          trang_thai: { not: 'PAID' },
        },
        data: {
          du_lieu_cong: gatewayData,
          ghi_chu: VIETQR_LATE_PAYMENT_NOTE,
          updatedAt: new Date(),
        },
      });
    }

    return buildVietQrSuccess(
      'Đã ghi nhận giao dịch; đơn không còn chờ thanh toán',
      latestPayment?.id ?? null,
    );
  }

  /**
   * Lõi xác nhận thanh toán trong transaction: khóa Phong, kiểm tra lại toàn bộ điều kiện
   * (trạng thái, giữ chỗ, chủ nhà, ngày, số tiền, tồn kho) rồi cập nhật có điều kiện.
   */
  private async confirmPendingPaymentTx(
    tx: Prisma.TransactionClient,
    params: {
      bookingId: number;
      userId: number;
      booking: SelectedBookingWithPayments;
      target: SelectedPayment | null;
      finalMethod: MockPaymentMethod;
      methodLabel: string;
      transId: string | null;
      paidAt: Date;
      gatewayData?: Prisma.InputJsonObject;
    },
  ) {
    const {
      bookingId,
      userId,
      booking,
      target,
      finalMethod,
      methodLabel,
      transId,
      paidAt,
      gatewayData,
    } = params;

    await lockRoomForBooking(tx, booking.Phong.id);

    const currentBooking = await tx.datPhong.findFirst({
      where: {
        id: bookingId,
        ma_nguoi_dat: userId,
        isDeleted: false,
      },
      select: lockedBookingSelect,
    });

    const existingPaid = await tx.thanhToan.findFirst({
      where: {
        dat_phong_id: bookingId,
        isDeleted: false,
        trang_thai: 'PAID',
      },
      select: { id: true },
    });

    const lockedRoom = currentBooking?.Phong ?? booking.Phong;

    if (currentBooking?.trang_thai === 'confirmed' && existingPaid) {
      return {
        alreadyConfirmed: true as const,
        paidPaymentId: existingPaid.id,
        bookingId,
        guestUserId: booking.ma_nguoi_dat,
        hostUserId: lockedRoom.host_id,
        roomName: lockedRoom.ten_phong,
      };
    }

    if (currentBooking?.trang_thai === 'expired') {
      throw new BadRequestException(
        'Đơn đặt phòng đã hết hạn giữ chỗ, vui lòng đặt lại',
      );
    }

    if (!currentBooking || currentBooking.trang_thai !== 'pending') {
      throw new BadRequestException(
        'Đơn đặt phòng không còn ở trạng thái chờ thanh toán',
      );
    }

    if (existingPaid) {
      throw new BadRequestException('Đơn đặt phòng này đã được thanh toán');
    }

    const holdCutoff = new Date(
      paidAt.getTime() - MOCK_PAYMENT_EXPIRE_MINUTES * 60_000,
    );
    const isBookingHoldExpired = currentBooking.het_han_giu_cho
      ? currentBooking.het_han_giu_cho.getTime() <= paidAt.getTime()
      : Boolean(
          currentBooking.createdAt &&
          currentBooking.createdAt.getTime() <= holdCutoff.getTime(),
        );
    if (isBookingHoldExpired) {
      throw new BadRequestException(
        'Đơn đặt phòng đã hết hạn giữ chỗ, vui lòng đặt lại',
      );
    }

    if (!target) {
      throw new BadRequestException(
        'Không có phiên thanh toán đang chờ. Vui lòng tạo phiên mới.',
      );
    }

    const targetRoomId = currentBooking.ma_phong ?? booking.Phong.id;
    if (targetRoomId !== booking.Phong.id) {
      throw new BadRequestException(
        'Thông tin đặt phòng vừa thay đổi, vui lòng thử lại',
      );
    }

    const lockedHost = lockedRoom.NguoiDung;
    if (
      lockedRoom.isDeleted ||
      lockedRoom.trang_thai !== 'approved' ||
      (lockedHost && (lockedHost.isDeleted || lockedHost.roleId !== 3))
    ) {
      throw new BadRequestException(
        'Phòng hiện không còn khả dụng để thanh toán',
      );
    }

    const targetCheckIn = currentBooking.ngay_den ?? booking.ngay_den;
    const targetCheckOut = currentBooking.ngay_di ?? booking.ngay_di;
    if (targetCheckOut.getTime() <= paidAt.getTime()) {
      throw new BadRequestException(
        'Thời gian lưu trú của đơn đặt phòng đã qua, không thể xác nhận thanh toán',
      );
    }

    const { unitPrice: lockedUnitPrice, totalAmount: lockedAmount } =
      resolveBookingSnapshotPricing({
        giaDonVi: currentBooking.gia_don_vi ?? booking.gia_don_vi,
        tongTien: currentBooking.tong_tien ?? booking.tong_tien,
        tamTinh: currentBooking.tam_tinh ?? booking.tam_tinh,
        fallbackRoomPrice:
          currentBooking.LoaiPhong?.gia_tien ?? lockedRoom.gia_tien,
        checkIn: targetCheckIn,
        checkOut: targetCheckOut,
        roomQuantity:
          currentBooking.so_luong_phong_dat ?? booking.so_luong_phong_dat,
      });

    if (Math.round(Number(target.so_tien)) !== lockedAmount) {
      throw new BadRequestException(
        'Số tiền giao dịch không khớp giá phòng hiện tại. Vui lòng tạo phiên thanh toán mới.',
      );
    }

    await this.assertExistingBookingInventoryTx(tx, {
      bookingId,
      roomId: targetRoomId,
      roomTypeId: currentBooking.loai_phong_id ?? booking.loai_phong_id,
      roomQuantity:
        currentBooking.so_luong_phong_dat ?? booking.so_luong_phong_dat,
      checkIn: targetCheckIn,
      checkOut: targetCheckOut,
      now: paidAt,
      errorSuffix: 'không thể xác nhận thanh toán',
    });

    const updated = await tx.thanhToan.updateMany({
      where: {
        id: target.id,
        dat_phong_id: bookingId,
        isDeleted: false,
        trang_thai: 'PENDING',
        OR: [{ expired_at: null }, { expired_at: { gt: paidAt } }],
      },
      data: {
        trang_thai: 'PAID',
        phuong_thuc: finalMethod,
        trans_id: transId,
        ghi_chu: `Xác nhận ${methodLabel} thành công`,
        paid_at: paidAt,
        updatedAt: paidAt,
        ...(gatewayData ? { du_lieu_cong: gatewayData } : {}),
      },
    });

    if (updated.count !== 1) {
      throw new BadRequestException(
        'Phiên thanh toán đã hết hạn hoặc đã được xử lý trước đó',
      );
    }

    const updatedBooking = await tx.datPhong.updateMany({
      where: {
        id: bookingId,
        isDeleted: false,
        trang_thai: 'pending',
      },
      data: {
        trang_thai: 'confirmed',
        ...(currentBooking.gia_don_vi == null ||
        Number(currentBooking.gia_don_vi) <= 0
          ? { gia_don_vi: lockedUnitPrice }
          : {}),
        ...(currentBooking.tien_phong == null ||
        Number(currentBooking.tien_phong) <= 0
          ? { tien_phong: lockedAmount }
          : {}),
        ...(currentBooking.tong_tien == null ||
        Number(currentBooking.tong_tien) <= 0
          ? { tong_tien: lockedAmount }
          : {}),
        updatedAt: paidAt,
      },
    });

    if (updatedBooking.count !== 1) {
      throw new BadRequestException(
        'Đơn đặt phòng không còn ở trạng thái chờ thanh toán',
      );
    }

    if (this.vouchersService) {
      await this.vouchersService.markVoucherUsedOnPaymentTx(
        tx,
        bookingId,
        paidAt,
      );
    }

    await tx.thanhToan.updateMany({
      where: {
        dat_phong_id: bookingId,
        id: { not: target.id },
        isDeleted: false,
        trang_thai: 'PENDING',
      },
      data: {
        trang_thai: 'CANCELLED',
        ghi_chu: 'Đơn đặt phòng đã thanh toán ở giao dịch khác',
        updatedAt: paidAt,
      },
    });

    return {
      alreadyConfirmed: false as const,
      paidPaymentId: target.id,
      bookingId,
      guestUserId: booking.ma_nguoi_dat,
      hostUserId: lockedRoom.host_id,
      roomName: lockedRoom.ten_phong,
    };
  }

  private async lockPendingBookingForPaymentMutation(
    tx: Prisma.TransactionClient,
    params: {
      bookingId: number;
      userId: number;
      initialRoomId: number;
      cancelledMessage: string;
    },
  ) {
    await lockRoomForBooking(tx, params.initialRoomId);

    const currentBooking = await tx.datPhong.findFirst({
      where: {
        id: params.bookingId,
        ma_nguoi_dat: params.userId,
        isDeleted: false,
      },
      select: lockedBookingSelect,
    });

    if (!currentBooking || currentBooking.trang_thai === 'cancelled') {
      throw new BadRequestException(params.cancelledMessage);
    }

    if (currentBooking.trang_thai === 'expired') {
      throw new BadRequestException(
        'Đơn đặt phòng đã hết hạn giữ chỗ, vui lòng đặt lại',
      );
    }

    if (
      currentBooking.trang_thai === 'confirmed' ||
      currentBooking.trang_thai === 'checked_in' ||
      currentBooking.trang_thai === 'completed'
    ) {
      throw new BadRequestException('Đơn đặt phòng này đã được thanh toán');
    }

    if (currentBooking.trang_thai === 'no_show') {
      throw new BadRequestException(
        'Đơn đặt phòng đã được ghi nhận không đến, không thể thao tác',
      );
    }

    const targetRoomId = currentBooking.ma_phong ?? params.initialRoomId;
    if (targetRoomId !== params.initialRoomId) {
      throw new BadRequestException(
        'Thông tin đặt phòng vừa thay đổi, vui lòng thử lại',
      );
    }

    const existingPaid = await tx.thanhToan.findFirst({
      where: {
        dat_phong_id: params.bookingId,
        isDeleted: false,
        trang_thai: 'PAID',
      },
      select: { id: true },
    });

    if (existingPaid) {
      throw new BadRequestException('Đơn đặt phòng này đã được thanh toán');
    }

    return currentBooking;
  }

  async failMockPayment(
    bookingId: number,
    dto: FailMockPaymentDto,
    userId: number,
  ) {
    const { booking } = await this.prepareBookingForPayment(bookingId, userId);
    const target = this.resolveTargetPendingPayment(
      booking.ThanhToan,
      dto.paymentId,
    );

    const now = new Date();
    const reason =
      dto.reason?.trim() || 'Giao dịch thanh toán không thành công';

    await this.prisma.$transaction(async (tx) => {
      await this.lockPendingBookingForPaymentMutation(tx, {
        bookingId,
        userId,
        initialRoomId: booking.Phong.id,
        cancelledMessage: 'Đơn đặt phòng đã bị hủy',
      });

      const updated = await tx.thanhToan.updateMany({
        where: {
          id: target.id,
          dat_phong_id: bookingId,
          isDeleted: false,
          trang_thai: 'PENDING',
          OR: [{ expired_at: null }, { expired_at: { gt: now } }],
        },
        data: {
          trang_thai: 'FAILED',
          ghi_chu: reason,
          updatedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException(
          'Không thể cập nhật thất bại vì phiên thanh toán đã thay đổi trạng thái',
        );
      }
    });

    const refreshed = await this.findUserBookingOrThrow(bookingId, userId);
    return {
      message: 'Đã ghi nhận giao dịch thanh toán thất bại',
      item: {
        booking: this.toBookingSummary(refreshed),
        payment: this.serializePaymentForMethod(
          resolveRelevantPayment(refreshed.ThanhToan),
          refreshed.id,
        ),
      },
    };
  }

  async retryMockPayment(
    bookingId: number,
    dto: RetryMockPaymentDto,
    userId: number,
  ) {
    const { booking } = await this.prepareBookingForPayment(bookingId, userId);

    const now = new Date();
    assertCheckInNotInPast(booking.ngay_den, now);

    const fallbackMethod = booking.ThanhToan[0]?.phuong_thuc ?? 'SIMULATED';
    const method = dto.paymentMethod
      ? normalizeMockPaymentMethod(dto.paymentMethod, fallbackMethod)
      : normalizeMockPaymentMethod(fallbackMethod, 'SIMULATED');
    const methodLabel = getMockPaymentMethodLabel(method);

    const defaultExpiredAt = computeMockPaymentExpiry(
      now,
      MOCK_PAYMENT_EXPIRE_MINUTES,
    );
    const holdCutoff = new Date(
      now.getTime() - MOCK_PAYMENT_EXPIRE_MINUTES * 60_000,
    );

    const retryResult = await this.prisma.$transaction(async (tx) => {
      await lockRoomForBooking(tx, booking.Phong.id);

      const currentBooking = await tx.datPhong.findFirst({
        where: {
          id: bookingId,
          ma_nguoi_dat: userId,
          isDeleted: false,
        },
        select: lockedBookingSelect,
      });

      if (!currentBooking || currentBooking.trang_thai === 'cancelled') {
        throw new BadRequestException(
          'Đơn đặt phòng đã bị hủy, không thể tạo phiên thanh toán mới',
        );
      }

      if (currentBooking?.trang_thai === 'expired') {
        throw new BadRequestException(
          'Đơn đặt phòng đã hết hạn giữ chỗ, vui lòng đặt lại',
        );
      }

      if (
        currentBooking.trang_thai === 'confirmed' ||
        currentBooking.trang_thai === 'checked_in' ||
        currentBooking.trang_thai === 'completed'
      ) {
        throw new BadRequestException('Đơn đặt phòng này đã được thanh toán');
      }

      if (currentBooking.trang_thai === 'no_show') {
        throw new BadRequestException(
          'Đơn đặt phòng đã được ghi nhận không đến, không thể tạo phiên thanh toán mới',
        );
      }

      const existingPaid = await tx.thanhToan.findFirst({
        where: {
          dat_phong_id: bookingId,
          isDeleted: false,
          trang_thai: 'PAID',
        },
        select: { id: true },
      });

      if (existingPaid) {
        throw new BadRequestException('Đơn đặt phòng này đã được thanh toán');
      }

      const isHoldTimedOut = currentBooking.het_han_giu_cho
        ? currentBooking.het_han_giu_cho.getTime() <= now.getTime()
        : Boolean(
            currentBooking.createdAt &&
            currentBooking.createdAt.getTime() <= holdCutoff.getTime(),
          );

      if (isHoldTimedOut) {
        await tx.datPhong.updateMany({
          where: {
            id: bookingId,
            ma_nguoi_dat: userId,
            isDeleted: false,
            trang_thai: 'pending',
          },
          data: {
            trang_thai: 'expired',
            updatedAt: now,
          },
        });

        await tx.thanhToan.updateMany({
          where: {
            dat_phong_id: bookingId,
            isDeleted: false,
            trang_thai: 'PENDING',
          },
          data: {
            trang_thai: 'CANCELLED',
            ghi_chu: 'Phiên thanh toán đã hết hạn giữ chỗ',
            updatedAt: now,
          },
        });

        if (this.vouchersService) {
          await this.vouchersService.releaseReservedVoucherForBookingTx(
            tx,
            bookingId,
            'Đơn đặt phòng đã hết hạn giữ chỗ',
            now,
          );
        }

        return { expired: true as const };
      }

      const targetRoomId = currentBooking.ma_phong ?? booking.Phong.id;
      if (targetRoomId !== booking.Phong.id) {
        throw new BadRequestException(
          'Thông tin đặt phòng vừa thay đổi, vui lòng thử lại',
        );
      }

      const lockedRoom = currentBooking.Phong ?? booking.Phong;
      const lockedHost = lockedRoom.NguoiDung;
      if (
        lockedRoom.isDeleted ||
        lockedRoom.trang_thai !== 'approved' ||
        (lockedHost && (lockedHost.isDeleted || lockedHost.roleId !== 3))
      ) {
        throw new BadRequestException(
          'Phòng hiện không còn khả dụng để thanh toán',
        );
      }

      const targetCheckIn = currentBooking.ngay_den ?? booking.ngay_den;
      const targetCheckOut = currentBooking.ngay_di ?? booking.ngay_di;
      assertCheckInNotInPast(targetCheckIn, now);

      const {
        unitPrice,
        totalAmount: lockedAmount,
        isFullyDiscounted,
      } = resolveBookingSnapshotPricing({
        giaDonVi: currentBooking.gia_don_vi ?? booking.gia_don_vi,
        tongTien: currentBooking.tong_tien ?? booking.tong_tien,
        tamTinh: currentBooking.tam_tinh ?? booking.tam_tinh,
        fallbackRoomPrice:
          currentBooking.LoaiPhong?.gia_tien ?? lockedRoom.gia_tien,
        checkIn: targetCheckIn,
        checkOut: targetCheckOut,
        roomQuantity:
          currentBooking.so_luong_phong_dat ?? booking.so_luong_phong_dat,
      });
      if (lockedAmount <= 0 && !isFullyDiscounted) {
        throw new BadRequestException('Số tiền thanh toán không hợp lệ');
      }

      await this.assertExistingBookingInventoryTx(tx, {
        bookingId,
        roomId: targetRoomId,
        roomTypeId: currentBooking.loai_phong_id ?? booking.loai_phong_id,
        roomQuantity:
          currentBooking.so_luong_phong_dat ?? booking.so_luong_phong_dat,
        checkIn: targetCheckIn,
        checkOut: targetCheckOut,
        now,
        errorSuffix: 'không thể tạo phiên thanh toán mới',
      });

      const bookingHoldDeadline = currentBooking.het_han_giu_cho
        ? currentBooking.het_han_giu_cho
        : currentBooking.createdAt
          ? computeMockPaymentExpiry(
              currentBooking.createdAt,
              MOCK_PAYMENT_EXPIRE_MINUTES,
            )
          : defaultExpiredAt;
      const expiredAt =
        bookingHoldDeadline.getTime() < defaultExpiredAt.getTime()
          ? bookingHoldDeadline
          : defaultExpiredAt;

      const needsPriceBackfill =
        currentBooking.gia_don_vi == null ||
        Number(currentBooking.gia_don_vi) <= 0 ||
        currentBooking.tong_tien == null ||
        (Number(currentBooking.tong_tien) <= 0 && !isFullyDiscounted);
      const needsHoldBackfill = currentBooking.het_han_giu_cho == null;

      if (needsPriceBackfill || needsHoldBackfill) {
        await tx.datPhong.update({
          where: { id: bookingId },
          data: {
            ...(needsPriceBackfill
              ? {
                  gia_don_vi: unitPrice,
                  ...(currentBooking.tien_phong == null ||
                  Number(currentBooking.tien_phong) <= 0
                    ? { tien_phong: lockedAmount }
                    : {}),
                  tong_tien: lockedAmount,
                }
              : {}),
            ...(needsHoldBackfill ? { het_han_giu_cho: expiredAt } : {}),
            updatedAt: now,
          },
        });
      }

      await tx.thanhToan.updateMany({
        where: {
          dat_phong_id: bookingId,
          isDeleted: false,
          trang_thai: 'PENDING',
        },
        data: {
          trang_thai: 'CANCELLED',
          ghi_chu: 'Đã thay thế bằng phiên thanh toán mới',
          updatedAt: now,
        },
      });

      await tx.thanhToan.create({
        data: {
          dat_phong_id: bookingId,
          ma_nguoi_dung: userId,
          so_tien: lockedAmount,
          phuong_thuc: method,
          order_id: buildMockOrderId(bookingId),
          trang_thai: 'PENDING',
          ghi_chu:
            method === 'MOCK_BANK'
              ? buildMockBankNote(bookingId)
              : `Phiên ${methodLabel} mới đang chờ xác nhận`,
          expired_at: expiredAt,
        },
      });

      return { expired: false as const };
    });

    if (retryResult.expired) {
      throw new BadRequestException(
        'Đã hết thời gian giữ chỗ, vui lòng đặt lại',
      );
    }

    const refreshed = await this.findUserBookingOrThrow(bookingId, userId);
    return {
      message: 'Đã tạo phiên thanh toán mới',
      item: {
        booking: this.toBookingSummary(refreshed),
        payment: this.serializePaymentForMethod(
          resolveRelevantPayment(refreshed.ThanhToan),
          refreshed.id,
        ),
      },
    };
  }

  async cancelBookingPayment(bookingId: number, userId: number) {
    const booking = await this.findUserBookingOrThrow(bookingId, userId);

    if (booking.trang_thai === 'cancelled') {
      throw new BadRequestException('Đơn đặt phòng đã bị hủy');
    }

    if (booking.trang_thai === 'expired') {
      throw new BadRequestException('Đơn đặt phòng đã hết hạn giữ chỗ');
    }

    if (booking.trang_thai === 'no_show') {
      throw new BadRequestException(
        'Đơn đặt phòng đã được ghi nhận không đến, không thể hủy giao dịch',
      );
    }

    const paidPayment = booking.ThanhToan.find(
      (item) => item.trang_thai === 'PAID',
    );
    if (
      booking.trang_thai === 'confirmed' ||
      booking.trang_thai === 'checked_in' ||
      booking.trang_thai === 'completed' ||
      paidPayment
    ) {
      throw new BadRequestException(
        'Đơn đặt phòng đã được thanh toán, không thể hủy giao dịch',
      );
    }

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await this.lockPendingBookingForPaymentMutation(tx, {
        bookingId,
        userId,
        initialRoomId: booking.Phong.id,
        cancelledMessage: 'Đơn đặt phòng đã bị hủy',
      });

      await this.expireOutdatedPendingPayments(booking.id, tx, now);

      await tx.thanhToan.updateMany({
        where: {
          dat_phong_id: booking.id,
          isDeleted: false,
          trang_thai: 'PENDING',
          OR: [{ expired_at: null }, { expired_at: { gt: now } }],
        },
        data: {
          trang_thai: 'CANCELLED',
          ghi_chu: 'Người dùng đã hủy phiên thanh toán',
          updatedAt: now,
        },
      });
    });

    const refreshed = await this.findUserBookingOrThrow(bookingId, userId);
    return {
      message: 'Đã hủy phiên thanh toán hiện tại',
      item: {
        booking: this.toBookingSummary(refreshed),
        payment: this.serializePaymentForMethod(
          resolveRelevantPayment(refreshed.ThanhToan),
          refreshed.id,
        ),
      },
    };
  }

  async findAllPaymentsAdmin(query: {
    page?: string;
    pageSize?: string;
    trang_thai?: string;
    search?: string;
  }) {
    const rawPage = Number(query.page);
    const rawPageSize = Number(query.pageSize);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const pageSize =
      Number.isInteger(rawPageSize) && rawPageSize > 0
        ? Math.min(50, rawPageSize)
        : 10;
    const status = query.trang_thai?.trim().toUpperCase();
    const allowedStatuses = ['PENDING', 'PAID', 'FAILED', 'CANCELLED'] as const;
    const validStatus = (allowedStatuses as readonly string[]).includes(
      status ?? '',
    )
      ? (status as (typeof allowedStatuses)[number])
      : undefined;
    const search = query.search?.trim();
    const numericId = search && /^\d+$/.test(search) ? Number(search) : null;

    const where: Prisma.ThanhToanWhereInput = {
      isDeleted: false,
      ...(validStatus ? { trang_thai: validStatus } : {}),
      ...(search
        ? {
            OR: [
              { order_id: { contains: search } },
              { trans_id: { contains: search } },
              { ghi_chu: { contains: search } },
              { NguoiDung: { name: { contains: search } } },
              { NguoiDung: { email: { contains: search } } },
              { DatPhong: { Phong: { ten_phong: { contains: search } } } },
              ...(numericId !== null
                ? [{ id: numericId }, { dat_phong_id: numericId }]
                : []),
            ],
          }
        : {}),
    };

    const [items, totalItem] = await Promise.all([
      this.prisma.thanhToan.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          ...paymentSelect,
          NguoiDung: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              avatar: true,
            },
          },
          DatPhong: {
            select: {
              id: true,
              ma_phong: true,
              loai_phong_id: true,
              ten_loai_phong_snapshot: true,
              so_luong_phong_dat: true,
              ngay_den: true,
              ngay_di: true,
              tong_tien: true,
              trang_thai: true,
              Phong: {
                select: {
                  id: true,
                  ten_phong: true,
                  host_id: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.thanhToan.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách thanh toán quản trị thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items: items.map((item) => ({
        ...item,
        so_tien: Number(item.so_tien ?? 0),
        ...(item.DatPhong
          ? {
              DatPhong: {
                ...item.DatPhong,
                tong_tien:
                  item.DatPhong.tong_tien != null
                    ? Number(item.DatPhong.tong_tien)
                    : null,
              },
            }
          : {}),
      })),
    };
  }
}
