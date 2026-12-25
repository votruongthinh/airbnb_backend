import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import {
  assertBookingStayWindow,
  assertMinimumOneNight,
  calculateBookingPricingBreakdown,
  resolveAndValidateBookingGuests,
} from 'src/common/helpers/booking-query';
import {
  calculateBookingDiscountBreakdown,
  type BookingDiscountBreakdown,
  type VipTierDiscountInput,
} from 'src/common/helpers/vip-voucher/discount-pricing.helper';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { VipService } from '../vip/vip.service';
import type {
  ClaimVoucherDto,
  CreateVoucherDto,
  GrantVoucherDto,
  PreviewCheckoutDiscountDto,
  QueryVoucherAdminDto,
  RevokeUserVoucherDto,
  UpdateVoucherDto,
} from './dto/voucher.dto';

type PrismaLike = Prisma.TransactionClient | PrismaService;

const addDays = (date: Date, days: number): Date =>
  new Date(date.getTime() + days * 24 * 60 * 60 * 1000);

const voucherDetailInclude = {
  HangVip: {
    select: {
      id: true,
      ma_hang: true,
      ten_hang: true,
      thu_tu_cap: true,
    },
  },
  Phong: {
    select: { id: true, ten_phong: true },
  },
  LoaiHinhKinhDoanh: {
    select: { id: true, ten_loai: true },
  },
  ViTri: {
    select: { id: true, ten_vi_tri: true, tinh_thanh: true },
  },
} as const;

type VoucherWithRelations = Prisma.VoucherGetPayload<{
  include: typeof voucherDetailInclude;
}>;

export interface ReservedVoucherCheckoutPlan {
  voucherId: number;
  maVoucher: string;
  existingUserVoucherId: number | null;
  personalExpiry: Date;
  discountBreakdown: BookingDiscountBreakdown;
}

@Injectable()
export class VouchersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly vipService: VipService,
    private readonly notifications: NotificationsService,
  ) {}

  serializeVoucher<
    T extends {
      gia_tri_giam?: unknown;
      giam_toi_da?: unknown;
      don_toi_thieu?: unknown;
    },
  >(voucher: T) {
    return {
      ...voucher,
      gia_tri_giam: Number(voucher.gia_tri_giam ?? 0),
      giam_toi_da:
        voucher.giam_toi_da !== null && voucher.giam_toi_da !== undefined
          ? Number(voucher.giam_toi_da)
          : null,
      don_toi_thieu: Number(voucher.don_toi_thieu ?? 0),
    };
  }

  private serializeUserVoucher<
    T extends {
      so_tien_giam_thuc_te?: unknown;
      Voucher?: {
        gia_tri_giam?: unknown;
        giam_toi_da?: unknown;
        don_toi_thieu?: unknown;
      } | null;
    },
  >(uv: T) {
    return {
      ...uv,
      so_tien_giam_thuc_te: Number(uv.so_tien_giam_thuc_te ?? 0),
      ...(uv.Voucher ? { Voucher: this.serializeVoucher(uv.Voucher) } : {}),
    };
  }

  private computePersonalExpiry(
    voucher: { ngay_ket_thuc: Date; so_ngay_hieu_luc_sau_nhan: number | null },
    now: Date,
  ): Date {
    if (
      voucher.so_ngay_hieu_luc_sau_nhan &&
      voucher.so_ngay_hieu_luc_sau_nhan > 0
    ) {
      return new Date(
        Math.min(
          voucher.ngay_ket_thuc.getTime(),
          addDays(now, voucher.so_ngay_hieu_luc_sau_nhan).getTime(),
        ),
      );
    }
    return voucher.ngay_ket_thuc;
  }

  /** Kiểm tra điều kiện hợp lệ của Voucher đối với phòng, tạm tính, hạng VIP và giới hạn lượt dùng. */
  private assertVoucherEligibility(params: {
    voucher: VoucherWithRelations;
    room: { id: number; loai_hinh_id: number; vi_tri_Id: number };
    subtotal: number;
    vipTier: VipTierDiscountInput | null;
    usedOrReservedByUser: number;
    hasPersonalWalletRow: boolean;
    now: Date;
  }) {
    const {
      voucher,
      room,
      subtotal,
      vipTier,
      usedOrReservedByUser,
      hasPersonalWalletRow,
      now,
    } = params;

    if (voucher.isDeleted || voucher.trang_thai !== 'ACTIVE') {
      throw new BadRequestException('Mã giảm giá không còn hiệu lực');
    }

    if (voucher.ngay_bat_dau.getTime() > now.getTime()) {
      throw new BadRequestException('Mã giảm giá chưa đến thời gian áp dụng');
    }

    if (voucher.ngay_ket_thuc.getTime() <= now.getTime()) {
      throw new BadRequestException('Mã giảm giá đã hết hạn sử dụng');
    }

    if (
      voucher.so_luong_phat_hanh !== null &&
      voucher.so_luong_da_dung >= voucher.so_luong_phat_hanh
    ) {
      throw new BadRequestException('Mã giảm giá đã hết lượt sử dụng');
    }

    if (usedOrReservedByUser >= voucher.gioi_han_moi_khach) {
      throw new BadRequestException(
        'Bạn đã sử dụng hết số lượt cho phép của mã giảm giá này',
      );
    }

    const minOrder = Number(voucher.don_toi_thieu ?? 0);
    if (subtotal < minOrder) {
      throw new BadRequestException(
        `Đơn đặt phòng cần đạt tối thiểu ${Math.round(minOrder).toLocaleString('vi-VN')} VNĐ để áp dụng mã này`,
      );
    }

    if (
      voucher.doi_tuong_ap_dung === 'SPECIFIC_USERS' &&
      !hasPersonalWalletRow
    ) {
      throw new BadRequestException(
        'Mã giảm giá này chỉ dành riêng cho tài khoản được cấp phát',
      );
    }

    if (voucher.doi_tuong_ap_dung === 'VIP_ONLY') {
      if (!vipTier) {
        throw new BadRequestException(
          'Mã giảm giá này chỉ dành cho thành viên VIP đang hoạt động',
        );
      }
      const requiredTier = voucher.HangVip;
      if (requiredTier && vipTier.thu_tu_cap < requiredTier.thu_tu_cap) {
        throw new BadRequestException(
          `Mã giảm giá này chỉ áp dụng từ hạng ${requiredTier.ten_hang} trở lên`,
        );
      }
    }

    if (
      voucher.pham_vi_ap_dung === 'ROOM' &&
      voucher.ma_phong &&
      voucher.ma_phong !== room.id
    ) {
      throw new BadRequestException(
        'Mã giảm giá không áp dụng cho chỗ nghỉ này',
      );
    }

    if (
      voucher.pham_vi_ap_dung === 'BUSINESS_TYPE' &&
      voucher.loai_hinh_id &&
      voucher.loai_hinh_id !== room.loai_hinh_id
    ) {
      throw new BadRequestException(
        `Mã giảm giá chỉ áp dụng cho loại hình ${voucher.LoaiHinhKinhDoanh?.ten_loai ?? 'quy định'}`,
      );
    }

    if (
      voucher.pham_vi_ap_dung === 'LOCATION' &&
      voucher.vi_tri_id &&
      voucher.vi_tri_id !== room.vi_tri_Id
    ) {
      throw new BadRequestException(
        `Mã giảm giá chỉ áp dụng tại khu vực ${voucher.ViTri?.tinh_thanh ?? voucher.ViTri?.ten_vi_tri ?? 'quy định'}`,
      );
    }
  }

  /**
   * Khóa và giữ chỗ Voucher nguyên tử trong cùng transaction checkout (gọi sau khi khóa dòng `Phong`).
   * Thứ tự khóa cố định: `Phong` -> `Voucher` -> `VoucherKhachHang` (chống deadlock).
   */
  async reserveVoucherForCheckoutTx(
    tx: PrismaLike,
    params: {
      userId: number;
      room: { id: number; loai_hinh_id: number; vi_tri_Id: number };
      subtotal: number;
      vipTier: VipTierDiscountInput | null;
      voucherCode?: string;
      voucherKhachHangId?: number;
      now?: Date;
    },
  ): Promise<ReservedVoucherCheckoutPlan> {
    const now = params.now ?? new Date();
    const normalizedCode =
      params.voucherCode?.trim().toUpperCase() || undefined;

    let walletRow: {
      id: number;
      voucher_id: number;
      ma_nguoi_dung: number;
      trang_thai: string;
      ngay_het_han: Date;
    } | null = null;
    let targetVoucherId: number | null = null;

    if (params.voucherKhachHangId) {
      const foundWallet = await tx.voucherKhachHang.findFirst({
        where: {
          id: params.voucherKhachHangId,
          ma_nguoi_dung: params.userId,
        },
        select: {
          id: true,
          voucher_id: true,
          ma_nguoi_dung: true,
          trang_thai: true,
          ngay_het_han: true,
        },
      });
      if (!foundWallet) {
        throw new BadRequestException(
          'Không tìm thấy voucher trong ví của bạn',
        );
      }
      if (foundWallet.trang_thai !== 'AVAILABLE') {
        throw new BadRequestException(
          'Voucher này đã được sử dụng, đang giữ chỗ hoặc không còn khả dụng',
        );
      }
      if (foundWallet.ngay_het_han.getTime() <= now.getTime()) {
        throw new BadRequestException('Voucher trong ví của bạn đã hết hạn');
      }
      walletRow = foundWallet;
      targetVoucherId = foundWallet.voucher_id;
    } else if (normalizedCode) {
      const foundVoucher = await tx.voucher.findFirst({
        where: { ma_voucher: normalizedCode, isDeleted: false },
        select: { id: true },
      });
      if (!foundVoucher) {
        throw new BadRequestException(
          `Không tìm thấy mã giảm giá "${normalizedCode}"`,
        );
      }
      targetVoucherId = foundVoucher.id;
    } else {
      throw new BadRequestException('Thiếu thông tin mã giảm giá');
    }

    // Khóa hàng `Voucher` bằng FOR UPDATE chống race condition
    const rawRunner = tx as {
      $queryRaw?: (
        strings: TemplateStringsArray,
        ...values: unknown[]
      ) => Promise<unknown>;
      $executeRaw?: (
        strings: TemplateStringsArray,
        ...values: unknown[]
      ) => Promise<number>;
    };
    if (typeof rawRunner.$queryRaw === 'function') {
      await rawRunner.$queryRaw`SELECT id FROM Voucher WHERE id = ${targetVoucherId} AND isDeleted = 0 FOR UPDATE`;
    }

    const voucher = await tx.voucher.findFirst({
      where: { id: targetVoucherId, isDeleted: false },
      include: voucherDetailInclude,
    });
    if (!voucher) {
      throw new BadRequestException('Không tìm thấy mã giảm giá');
    }

    if (!walletRow) {
      const existingWallet = await tx.voucherKhachHang.findFirst({
        where: {
          voucher_id: voucher.id,
          ma_nguoi_dung: params.userId,
          trang_thai: 'AVAILABLE',
          ngay_het_han: { gt: now },
        },
        orderBy: { ngay_het_han: 'asc' },
        select: {
          id: true,
          voucher_id: true,
          ma_nguoi_dung: true,
          trang_thai: true,
          ngay_het_han: true,
        },
      });
      walletRow = existingWallet;
    }

    if (
      !walletRow &&
      (voucher.kieu_phan_phoi === 'PRIVATE' ||
        voucher.doi_tuong_ap_dung === 'SPECIFIC_USERS')
    ) {
      throw new BadRequestException(
        'Mã giảm giá này chỉ dành riêng cho khách hàng đã được cấp vào ví',
      );
    }

    const usedOrReservedByUser = await tx.voucherKhachHang.count({
      where: {
        voucher_id: voucher.id,
        ma_nguoi_dung: params.userId,
        trang_thai: { in: ['RESERVED', 'USED'] },
      },
    });

    this.assertVoucherEligibility({
      voucher,
      room: params.room,
      subtotal: params.subtotal,
      vipTier: params.vipTier,
      usedOrReservedByUser,
      hasPersonalWalletRow: walletRow !== null,
      now,
    });

    const discountBreakdown = calculateBookingDiscountBreakdown({
      subtotal: params.subtotal,
      vipTier: params.vipTier,
      voucher: {
        id: voucher.id,
        ma_voucher: voucher.ma_voucher,
        loai_giam_gia: voucher.loai_giam_gia,
        gia_tri_giam: voucher.gia_tri_giam,
        giam_toi_da: voucher.giam_toi_da,
        cho_phep_dung_chung_vip: voucher.cho_phep_dung_chung_vip,
      },
    });

    if (discountBreakdown.voucher_overridden_by_vip) {
      throw new BadRequestException(
        'Ưu đãi hạng VIP hiện tại của bạn đang giảm nhiều hơn mã giảm giá này (mã không áp dụng đồng thời với VIP)',
      );
    }

    if (discountBreakdown.tien_giam_voucher <= 0) {
      throw new BadRequestException(
        'Mã giảm giá không tạo ra khoản giảm cho đơn đặt phòng này',
      );
    }

    // Tăng bộ đếm `so_luong_da_dung` nguyên tử kèm điều kiện chống vượt quỹ
    if (typeof rawRunner.$executeRaw === 'function') {
      const affected = await rawRunner.$executeRaw`
        UPDATE Voucher
        SET so_luong_da_dung = so_luong_da_dung + 1, updatedAt = ${now}
        WHERE id = ${voucher.id}
          AND isDeleted = 0
          AND trang_thai = 'ACTIVE'
          AND (so_luong_phat_hanh IS NULL OR so_luong_da_dung < so_luong_phat_hanh)
      `;
      if (Number(affected) !== 1) {
        throw new BadRequestException('Mã giảm giá đã hết lượt sử dụng');
      }
    } else {
      await tx.voucher.update({
        where: { id: voucher.id },
        data: {
          so_luong_da_dung: { increment: 1 },
          updatedAt: now,
        },
      });
    }

    return {
      voucherId: voucher.id,
      maVoucher: voucher.ma_voucher,
      existingUserVoucherId: walletRow?.id ?? null,
      personalExpiry:
        walletRow?.ngay_het_han ?? this.computePersonalExpiry(voucher, now),
      discountBreakdown,
    };
  }

  /** Gắn bản ghi `VoucherKhachHang` sang `RESERVED` cho `bookingId` ngay sau khi tạo `DatPhong`. */
  async attachReservedVoucherToBookingTx(
    tx: PrismaLike,
    params: {
      plan: ReservedVoucherCheckoutPlan;
      bookingId: number;
      userId: number;
      now?: Date;
    },
  ): Promise<void> {
    const now = params.now ?? new Date();
    const { plan, bookingId, userId } = params;

    if (plan.existingUserVoucherId) {
      const updated = await tx.voucherKhachHang.updateMany({
        where: {
          id: plan.existingUserVoucherId,
          ma_nguoi_dung: userId,
          trang_thai: 'AVAILABLE',
        },
        data: {
          trang_thai: 'RESERVED',
          dat_phong_id: bookingId,
          so_tien_giam_thuc_te: plan.discountBreakdown.tien_giam_voucher,
          ly_do_hoan_huy: null,
          updatedAt: now,
        },
      });
      if (updated.count !== 1) {
        throw new BadRequestException(
          'Voucher vừa được sử dụng ở giao dịch khác, vui lòng thử lại',
        );
      }
      return;
    }

    await tx.voucherKhachHang.create({
      data: {
        voucher_id: plan.voucherId,
        ma_nguoi_dung: userId,
        nguon_nhan: 'CLAIM',
        ma_dot_cap: `CHECKOUT_${bookingId}`,
        trang_thai: 'RESERVED',
        ngay_nhan: now,
        ngay_het_han: plan.personalExpiry,
        dat_phong_id: bookingId,
        so_tien_giam_thuc_te: plan.discountBreakdown.tien_giam_voucher,
      },
    });
  }

  /** Chốt trạng thái `RESERVED -> USED` khi đơn đặt phòng xác nhận thanh toán `PAID`. */
  async markVoucherUsedOnPaymentTx(
    tx: PrismaLike,
    bookingId: number,
    paidAt: Date = new Date(),
  ): Promise<void> {
    if (
      !tx?.voucherKhachHang ||
      typeof tx.voucherKhachHang.updateMany !== 'function'
    ) {
      return;
    }
    await tx.voucherKhachHang.updateMany({
      where: {
        dat_phong_id: bookingId,
        trang_thai: 'RESERVED',
      },
      data: {
        trang_thai: 'USED',
        ngay_su_dung: paidAt,
        updatedAt: paidAt,
      },
    });
  }

  private async decrementVoucherUsageTx(
    tx: PrismaLike,
    voucherId: number,
    now: Date,
  ): Promise<void> {
    const rawRunner = tx as {
      $executeRaw?: (
        strings: TemplateStringsArray,
        ...values: unknown[]
      ) => Promise<number>;
    };
    if (typeof rawRunner.$executeRaw === 'function') {
      await rawRunner.$executeRaw`
        UPDATE Voucher
        SET so_luong_da_dung = GREATEST(0, so_luong_da_dung - 1), updatedAt = ${now}
        WHERE id = ${voucherId}
      `;
    } else {
      await tx.voucher.updateMany({
        where: { id: voucherId, so_luong_da_dung: { gt: 0 } },
        data: {
          so_luong_da_dung: { decrement: 1 },
          updatedAt: now,
        },
      });
    }
  }

  /** Nhả Voucher đang `RESERVED` về ví (`AVAILABLE`/`EXPIRED`) khi đơn `pending` hết hạn hoặc bị hủy. */
  async releaseReservedVoucherForBookingTx(
    tx: PrismaLike,
    bookingId: number,
    reason: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    if (
      !tx?.voucherKhachHang ||
      typeof tx.voucherKhachHang.findFirst !== 'function'
    ) {
      return false;
    }
    const reserved = await tx.voucherKhachHang.findFirst({
      where: {
        dat_phong_id: bookingId,
        trang_thai: 'RESERVED',
      },
      select: {
        id: true,
        voucher_id: true,
        ngay_het_han: true,
      },
    });

    if (!reserved) {
      return false;
    }

    const nextStatus =
      reserved.ngay_het_han.getTime() > now.getTime() ? 'AVAILABLE' : 'EXPIRED';

    const updated = await tx.voucherKhachHang.updateMany({
      where: {
        id: reserved.id,
        trang_thai: 'RESERVED',
      },
      data: {
        trang_thai: nextStatus,
        dat_phong_id: null,
        so_tien_giam_thuc_te: 0,
        ly_do_hoan_huy: reason,
        updatedAt: now,
      },
    });

    if (updated.count === 1) {
      await this.decrementVoucherUsageTx(tx, reserved.voucher_id, now);
      return true;
    }

    return false;
  }

  /**
   * Tính lại chiết khấu VIP & Voucher đang giữ (`RESERVED`) khi khách chỉnh sửa đơn `pending`
   * (đổi ngày, đổi số phòng, đổi số khách hoặc đổi phòng). Nếu voucher không còn thỏa điều kiện
   * (ví dụ tạm tính giảm xuống dưới `don_toi_thieu` hoặc lệch phạm vi phòng), tự động nhả voucher về ví.
   */
  async recalculateReservedVoucherForBookingTx(
    tx: PrismaLike,
    params: {
      bookingId: number;
      userId: number;
      room: { id: number; loai_hinh_id: number; vi_tri_Id: number };
      subtotal: number;
      vipTier: VipTierDiscountInput | null;
      now?: Date;
    },
  ): Promise<BookingDiscountBreakdown> {
    const now = params.now ?? new Date();
    if (
      !tx?.voucherKhachHang ||
      typeof tx.voucherKhachHang.findFirst !== 'function'
    ) {
      return calculateBookingDiscountBreakdown({
        subtotal: params.subtotal,
        vipTier: params.vipTier,
      });
    }

    const reserved = await tx.voucherKhachHang.findFirst({
      where: {
        dat_phong_id: params.bookingId,
        trang_thai: 'RESERVED',
      },
      include: {
        Voucher: {
          include: voucherDetailInclude,
        },
      },
    });

    if (!reserved || !reserved.Voucher) {
      return calculateBookingDiscountBreakdown({
        subtotal: params.subtotal,
        vipTier: params.vipTier,
      });
    }

    const voucher = reserved.Voucher as VoucherWithRelations;
    const isPersonalExpired = reserved.ngay_het_han.getTime() <= now.getTime();
    const isVoucherActive =
      !voucher.isDeleted &&
      voucher.trang_thai === 'ACTIVE' &&
      voucher.ngay_bat_dau.getTime() <= now.getTime() &&
      voucher.ngay_ket_thuc.getTime() > now.getTime();
    const meetsMinOrder = params.subtotal >= Number(voucher.don_toi_thieu ?? 0);
    const meetsVipRequirement =
      voucher.doi_tuong_ap_dung !== 'VIP_ONLY' ||
      (params.vipTier !== null &&
        (!voucher.HangVip ||
          params.vipTier.thu_tu_cap >= voucher.HangVip.thu_tu_cap));
    const meetsScope =
      (voucher.pham_vi_ap_dung !== 'ROOM' ||
        !voucher.ma_phong ||
        voucher.ma_phong === params.room.id) &&
      (voucher.pham_vi_ap_dung !== 'BUSINESS_TYPE' ||
        !voucher.loai_hinh_id ||
        voucher.loai_hinh_id === params.room.loai_hinh_id) &&
      (voucher.pham_vi_ap_dung !== 'LOCATION' ||
        !voucher.vi_tri_id ||
        voucher.vi_tri_id === params.room.vi_tri_Id);

    if (
      !isPersonalExpired &&
      isVoucherActive &&
      meetsMinOrder &&
      meetsVipRequirement &&
      meetsScope
    ) {
      const recalculated = calculateBookingDiscountBreakdown({
        subtotal: params.subtotal,
        vipTier: params.vipTier,
        voucher: {
          id: voucher.id,
          ma_voucher: voucher.ma_voucher,
          loai_giam_gia: voucher.loai_giam_gia,
          gia_tri_giam: voucher.gia_tri_giam,
          giam_toi_da: voucher.giam_toi_da,
          cho_phep_dung_chung_vip: voucher.cho_phep_dung_chung_vip,
        },
      });
      if (
        !recalculated.voucher_overridden_by_vip &&
        recalculated.tien_giam_voucher > 0
      ) {
        await tx.voucherKhachHang.update({
          where: { id: reserved.id },
          data: {
            so_tien_giam_thuc_te: recalculated.tien_giam_voucher,
            updatedAt: now,
          },
        });
        return recalculated;
      }
    }

    await this.releaseReservedVoucherForBookingTx(
      tx,
      params.bookingId,
      'Đơn đặt phòng thay đổi không còn đáp ứng điều kiện voucher',
      now,
    );

    return calculateBookingDiscountBreakdown({
      subtotal: params.subtotal,
      vipTier: params.vipTier,
    });
  }

  /** Batch nhả Voucher cho danh sách booking vừa bị cron chuyển sang `expired`. */
  async releaseReservedVouchersForBookingsTx(
    tx: PrismaLike,
    bookingIds: number[],
    reason: string,
    now: Date = new Date(),
  ): Promise<number> {
    let releasedCount = 0;
    for (const bookingId of bookingIds) {
      const released = await this.releaseReservedVoucherForBookingTx(
        tx,
        bookingId,
        reason,
        now,
      );
      if (released) {
        releasedCount += 1;
      }
    }
    return releasedCount;
  }

  /**
   * Hoàn lại Voucher khi hủy đơn đã thanh toán (`confirmed`) theo quy tắc đã duyệt:
   * - Nếu `refundRate > 0` (hủy trước >= 3 ngày) và voucher vẫn còn hạn -> hoàn về `AVAILABLE`, trừ `so_luong_da_dung`.
   * - Nếu hủy sát ngày (< 3 ngày, hoàn 0%) -> không hoàn Voucher.
   */
  async handleVoucherOnConfirmedBookingCancelTx(
    tx: PrismaLike,
    params: {
      bookingId: number;
      refundRate: number;
      reason?: string;
      now?: Date;
    },
  ): Promise<boolean> {
    if (params.refundRate <= 0) {
      return false;
    }
    if (
      !tx?.voucherKhachHang ||
      typeof tx.voucherKhachHang.findFirst !== 'function'
    ) {
      return false;
    }
    const now = params.now ?? new Date();
    const used = await tx.voucherKhachHang.findFirst({
      where: {
        dat_phong_id: params.bookingId,
        trang_thai: 'USED',
      },
      select: {
        id: true,
        voucher_id: true,
        ngay_het_han: true,
      },
    });

    if (!used || used.ngay_het_han.getTime() <= now.getTime()) {
      return false;
    }

    const updated = await tx.voucherKhachHang.updateMany({
      where: {
        id: used.id,
        trang_thai: 'USED',
      },
      data: {
        trang_thai: 'AVAILABLE',
        dat_phong_id: null,
        ngay_su_dung: null,
        so_tien_giam_thuc_te: 0,
        ly_do_hoan_huy:
          params.reason ?? 'Hoàn voucher do hủy đơn sớm trước hạn',
        updatedAt: now,
      },
    });

    if (updated.count === 1) {
      await this.decrementVoucherUsageTx(tx, used.voucher_id, now);
      return true;
    }
    return false;
  }

  // =========================================================================
  // GUEST APIs (@Roles(2))
  // =========================================================================

  async listPublicVouchers(userId: number) {
    const now = new Date();
    const [vipTier, vouchers, myWallet] = await Promise.all([
      this.vipService.getActiveVipDiscountForUser(userId, this.prisma, now),
      this.prisma.voucher.findMany({
        where: {
          isDeleted: false,
          trang_thai: 'ACTIVE',
          kieu_phan_phoi: { in: ['PUBLIC', 'CAMPAIGN'] },
          doi_tuong_ap_dung: { in: ['ALL_USERS', 'VIP_ONLY'] },
          ngay_bat_dau: { lte: now },
          ngay_ket_thuc: { gt: now },
        },
        orderBy: [{ ngay_ket_thuc: 'asc' }, { id: 'desc' }],
        include: voucherDetailInclude,
      }),
      this.prisma.voucherKhachHang.findMany({
        where: { ma_nguoi_dung: userId },
        select: {
          id: true,
          voucher_id: true,
          trang_thai: true,
          ngay_het_han: true,
        },
      }),
    ]);

    const items = vouchers.map((voucher) => {
      const userEntries = myWallet.filter((w) => w.voucher_id === voucher.id);
      const activeWallet = userEntries.find(
        (w) =>
          w.trang_thai === 'AVAILABLE' &&
          w.ngay_het_han.getTime() > now.getTime(),
      );
      const usedOrReserved = userEntries.filter(
        (w) => w.trang_thai === 'USED' || w.trang_thai === 'RESERVED',
      ).length;
      const conLuotHeThong =
        voucher.so_luong_phat_hanh === null ||
        voucher.so_luong_da_dung < voucher.so_luong_phat_hanh;
      const duDieuKienVip =
        voucher.doi_tuong_ap_dung !== 'VIP_ONLY' ||
        (vipTier !== null &&
          (!voucher.HangVip ||
            vipTier.thu_tu_cap >= voucher.HangVip.thu_tu_cap));

      return {
        ...this.serializeVoucher(voucher),
        da_luu: Boolean(activeWallet),
        voucher_khach_hang_id: activeWallet?.id ?? null,
        so_luot_user_da_dung: usedOrReserved,
        con_luot_user: usedOrReserved < voucher.gioi_han_moi_khach,
        con_luot_he_thong: conLuotHeThong,
        du_dieu_kien_vip: duDieuKienVip,
        co_the_luu:
          !activeWallet &&
          conLuotHeThong &&
          usedOrReserved < voucher.gioi_han_moi_khach &&
          duDieuKienVip,
      };
    });

    return {
      message: 'Lấy danh sách mã giảm giá thành công',
      items,
    };
  }

  async claimVoucher(userId: number, dto: ClaimVoucherDto) {
    if (!dto.voucher_id && !dto.ma_voucher) {
      throw new BadRequestException('Vui lòng cung cấp mã hoặc ID voucher');
    }

    const now = new Date();
    const voucher = await this.prisma.voucher.findFirst({
      where: {
        isDeleted: false,
        ...(dto.voucher_id
          ? { id: dto.voucher_id }
          : { ma_voucher: dto.ma_voucher }),
      },
      include: voucherDetailInclude,
    });

    if (!voucher) {
      throw new BadRequestException('Không tìm thấy mã giảm giá');
    }

    if (voucher.trang_thai !== 'ACTIVE') {
      throw new BadRequestException('Mã giảm giá hiện không hoạt động');
    }
    if (voucher.ngay_bat_dau.getTime() > now.getTime()) {
      throw new BadRequestException('Mã giảm giá chưa mở phát hành');
    }
    if (voucher.ngay_ket_thuc.getTime() <= now.getTime()) {
      throw new BadRequestException('Mã giảm giá đã hết hạn');
    }
    if (
      voucher.kieu_phan_phoi === 'PRIVATE' ||
      voucher.doi_tuong_ap_dung === 'SPECIFIC_USERS'
    ) {
      throw new BadRequestException(
        'Mã giảm giá này chỉ được cấp phát trực tiếp bởi quản trị viên',
      );
    }
    if (
      voucher.so_luong_phat_hanh !== null &&
      voucher.so_luong_da_dung >= voucher.so_luong_phat_hanh
    ) {
      throw new BadRequestException('Mã giảm giá đã hết lượt phát hành');
    }

    if (voucher.doi_tuong_ap_dung === 'VIP_ONLY') {
      const vipTier = await this.vipService.getActiveVipDiscountForUser(
        userId,
        this.prisma,
        now,
      );
      if (
        !vipTier ||
        (voucher.HangVip && vipTier.thu_tu_cap < voucher.HangVip.thu_tu_cap)
      ) {
        throw new BadRequestException(
          `Mã này yêu cầu từ hạng ${voucher.HangVip?.ten_hang ?? 'VIP'} trở lên`,
        );
      }
    }

    const existingRows = await this.prisma.voucherKhachHang.findMany({
      where: {
        voucher_id: voucher.id,
        ma_nguoi_dung: userId,
      },
      select: { id: true, trang_thai: true, ngay_het_han: true },
    });

    const activeRow = existingRows.find(
      (r) =>
        r.trang_thai === 'AVAILABLE' &&
        r.ngay_het_han.getTime() > now.getTime(),
    );
    if (activeRow) {
      throw new BadRequestException('Bạn đã lưu mã giảm giá này trong ví rồi');
    }

    const usedOrReserved = existingRows.filter(
      (r) => r.trang_thai === 'USED' || r.trang_thai === 'RESERVED',
    ).length;
    if (usedOrReserved >= voucher.gioi_han_moi_khach) {
      throw new BadRequestException(
        'Bạn đã sử dụng hết số lượt tối đa của mã giảm giá này',
      );
    }

    const personalExpiry = this.computePersonalExpiry(voucher, now);
    const created = await this.prisma.voucherKhachHang
      .create({
        data: {
          voucher_id: voucher.id,
          ma_nguoi_dung: userId,
          nguon_nhan: 'CLAIM',
          ma_dot_cap: `CLAIM_${existingRows.length + 1}`,
          trang_thai: 'AVAILABLE',
          ngay_nhan: now,
          ngay_het_han: personalExpiry,
        },
        include: {
          Voucher: { include: voucherDetailInclude },
        },
      })
      .catch((error: unknown) => {
        // Bấm "Lưu" 2 lần cùng lúc: cả hai tính ra cùng ma_dot_cap → khóa unique chặn lần sau.
        if ((error as { code?: unknown }).code === 'P2002') {
          throw new BadRequestException(
            'Bạn đã lưu mã giảm giá này trong ví rồi',
          );
        }
        throw error;
      });

    return {
      message: 'Lưu mã giảm giá vào ví thành công',
      item: this.serializeUserVoucher(created),
    };
  }

  async getMyVoucherWallet(userId: number, statusFilter?: string) {
    const now = new Date();
    await this.prisma.voucherKhachHang.updateMany({
      where: {
        ma_nguoi_dung: userId,
        trang_thai: 'AVAILABLE',
        ngay_het_han: { lte: now },
      },
      data: { trang_thai: 'EXPIRED', updatedAt: now },
    });

    const normalizedStatus = statusFilter?.trim().toUpperCase();
    const allowed = [
      'AVAILABLE',
      'RESERVED',
      'USED',
      'EXPIRED',
      'REVOKED',
    ] as const;
    const validStatus = (allowed as readonly string[]).includes(
      normalizedStatus ?? '',
    )
      ? (normalizedStatus as (typeof allowed)[number])
      : undefined;

    const items = await this.prisma.voucherKhachHang.findMany({
      where: {
        ma_nguoi_dung: userId,
        ...(validStatus ? { trang_thai: validStatus } : {}),
      },
      orderBy: [{ trang_thai: 'asc' }, { ngay_het_han: 'asc' }, { id: 'desc' }],
      include: {
        Voucher: { include: voucherDetailInclude },
      },
    });

    return {
      message: 'Lấy ví voucher của bạn thành công',
      items: items.map((item) => this.serializeUserVoucher(item)),
    };
  }

  /** API preview giá (Bước 4 Flutter): luôn trả breakdown tiền phòng + phụ thu + VIP + Voucher + lỗi voucher (nếu có). */
  async previewBookingDiscount(
    dto: PreviewCheckoutDiscountDto,
    userId: number,
  ) {
    const checkIn = new Date(dto.ngay_den);
    const checkOut = new Date(dto.ngay_di);
    const stayUnits = assertMinimumOneNight(checkIn, checkOut);
    assertBookingStayWindow(checkIn, checkOut);

    const room = await this.prisma.phong.findFirst({
      where: {
        id: dto.ma_phong,
        isDeleted: false,
        trang_thai: 'approved',
      },
      select: {
        id: true,
        khach: true,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: true,
        gia_tien: true,
        phu_thu_tre_em: true,
        phu_thu_thu_cung: true,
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
      if (dto.loai_phong_id == null) {
        throw new BadRequestException(
          'Vui lòng chọn hạng phòng trước khi tính tạm tính',
        );
      }
      roomQuantity = dto.so_luong_phong_dat ?? 1;
      const foundType = await this.prisma.loaiPhong.findFirst({
        where: {
          id: dto.loai_phong_id,
          ma_phong: room.id,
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
    } else if (dto.loai_phong_id != null) {
      throw new BadRequestException(
        'Loại hình chỗ nghỉ này không hỗ trợ đặt theo hạng phòng',
      );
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
      adults: dto.so_nguoi_lon,
      children: dto.so_tre_em,
      childAges: dto.do_tuoi_tre_em,
      pets: dto.so_thu_cung,
      legacyGuestCount: dto.so_luong_khach,
      roomQuantity,
      room: pricingSource,
    });

    const basePricing = calculateBookingPricingBreakdown({
      unitPrice: pricingSource.gia_tien,
      childSurchargePerNight: pricingSource.phu_thu_tre_em,
      petSurchargePerNight: pricingSource.phu_thu_thu_cung,
      stayUnits,
      roomQuantity,
      childAges: guests.do_tuoi_tre_em,
      pets: guests.so_thu_cung,
    });

    const now = new Date();
    const vipTier = await this.vipService.getActiveVipDiscountForUser(
      userId,
      this.prisma,
      now,
    );

    let appliedVoucher: VoucherWithRelations | null = null;
    let appliedUserVoucherId: number | null = null;
    let voucherError: string | null = null;

    const hasVoucherInput =
      Boolean(dto.voucher_khach_hang_id) ||
      Boolean(dto.voucher_code && dto.voucher_code.trim().length > 0);

    if (hasVoucherInput) {
      try {
        let walletRow: {
          id: number;
          voucher_id: number;
          trang_thai: string;
          ngay_het_han: Date;
        } | null = null;
        let voucher: VoucherWithRelations | null = null;

        if (dto.voucher_khach_hang_id) {
          walletRow = await this.prisma.voucherKhachHang.findFirst({
            where: {
              id: dto.voucher_khach_hang_id,
              ma_nguoi_dung: userId,
            },
            select: {
              id: true,
              voucher_id: true,
              trang_thai: true,
              ngay_het_han: true,
            },
          });
          if (!walletRow) {
            throw new BadRequestException(
              'Không tìm thấy voucher trong ví của bạn',
            );
          }
          if (walletRow.trang_thai !== 'AVAILABLE') {
            throw new BadRequestException('Voucher này không còn khả dụng');
          }
          if (walletRow.ngay_het_han.getTime() <= now.getTime()) {
            throw new BadRequestException('Voucher trong ví đã hết hạn');
          }
          voucher = await this.prisma.voucher.findFirst({
            where: { id: walletRow.voucher_id, isDeleted: false },
            include: voucherDetailInclude,
          });
        } else if (dto.voucher_code) {
          voucher = await this.prisma.voucher.findFirst({
            where: { ma_voucher: dto.voucher_code, isDeleted: false },
            include: voucherDetailInclude,
          });
          if (!voucher) {
            throw new BadRequestException(
              `Không tìm thấy mã giảm giá "${dto.voucher_code}"`,
            );
          }
          walletRow = await this.prisma.voucherKhachHang.findFirst({
            where: {
              voucher_id: voucher.id,
              ma_nguoi_dung: userId,
              trang_thai: 'AVAILABLE',
              ngay_het_han: { gt: now },
            },
            orderBy: { ngay_het_han: 'asc' },
            select: {
              id: true,
              voucher_id: true,
              trang_thai: true,
              ngay_het_han: true,
            },
          });
        }

        if (!voucher) {
          throw new BadRequestException('Không tìm thấy mã giảm giá');
        }

        const usedOrReservedByUser = await this.prisma.voucherKhachHang.count({
          where: {
            voucher_id: voucher.id,
            ma_nguoi_dung: userId,
            trang_thai: { in: ['RESERVED', 'USED'] },
          },
        });

        this.assertVoucherEligibility({
          voucher,
          room,
          subtotal: basePricing.tong_tien,
          vipTier,
          usedOrReservedByUser,
          hasPersonalWalletRow: walletRow !== null,
          now,
        });

        appliedVoucher = voucher;
        appliedUserVoucherId = walletRow?.id ?? null;
      } catch (error) {
        voucherError =
          error instanceof BadRequestException
            ? error.message
            : 'Không thể áp dụng mã giảm giá này';
      }
    }

    const discount = calculateBookingDiscountBreakdown({
      subtotal: basePricing.tong_tien,
      vipTier,
      voucher: appliedVoucher
        ? {
            id: appliedVoucher.id,
            ma_voucher: appliedVoucher.ma_voucher,
            loai_giam_gia: appliedVoucher.loai_giam_gia,
            gia_tri_giam: appliedVoucher.gia_tri_giam,
            giam_toi_da: appliedVoucher.giam_toi_da,
            cho_phep_dung_chung_vip: appliedVoucher.cho_phep_dung_chung_vip,
          }
        : null,
    });

    if (discount.voucher_overridden_by_vip && !voucherError) {
      voucherError =
        'Ưu đãi hạng VIP hiện tại giảm nhiều hơn mã này (mã không dùng chung với VIP)';
    }

    return {
      message: 'Tính tạm tính ưu đãi VIP & Voucher thành công',
      item: {
        loai_phong_id: selectedRoomType?.id ?? null,
        ten_loai_phong_snapshot: selectedRoomType?.ten_loai_phong ?? null,
        so_luong_phong_dat: roomQuantity,
        so_dem: basePricing.stayUnits,
        gia_don_vi: basePricing.unitPrice,
        tien_phong: basePricing.tien_phong,
        phu_thu_tre_em: basePricing.phu_thu_tre_em,
        phu_thu_thu_cung: basePricing.phu_thu_thu_cung,
        ...discount,
        voucher_khach_hang_id: discount.voucher_id
          ? appliedUserVoucherId
          : null,
        voucher_applied: discount.voucher_id !== null,
        voucher_error: voucherError,
        vip_tier: vipTier
          ? {
              id: vipTier.id,
              ma_hang: vipTier.ma_hang,
              ten_hang: vipTier.ten_hang,
              thu_tu_cap: vipTier.thu_tu_cap,
              ty_le_giam_gia: Number(vipTier.ty_le_giam_gia ?? 0),
              giam_toi_da_moi_don:
                vipTier.giam_toi_da_moi_don != null
                  ? Number(vipTier.giam_toi_da_moi_don)
                  : null,
            }
          : null,
      },
    };
  }

  /** Cron tự động chuyển trạng thái `EXPIRED` cho Voucher và `VoucherKhachHang` quá hạn. */
  async expireOutdatedVouchers(now: Date = new Date()): Promise<{
    expiredVouchers: number;
    expiredWalletRows: number;
  }> {
    const [vouchersRes, walletRes] = await this.prisma.$transaction([
      this.prisma.voucher.updateMany({
        where: {
          isDeleted: false,
          trang_thai: 'ACTIVE',
          ngay_ket_thuc: { lte: now },
        },
        data: { trang_thai: 'EXPIRED', updatedAt: now },
      }),
      this.prisma.voucherKhachHang.updateMany({
        where: {
          trang_thai: 'AVAILABLE',
          ngay_het_han: { lte: now },
        },
        data: { trang_thai: 'EXPIRED', updatedAt: now },
      }),
    ]);

    return {
      expiredVouchers: vouchersRes.count,
      expiredWalletRows: walletRes.count,
    };
  }

  // =========================================================================
  // ADMIN APIs (@Roles(1))
  // =========================================================================

  async findAllVouchersAdmin(query: QueryVoucherAdminDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();

    const where: Prisma.VoucherWhereInput = {
      isDeleted: false,
      ...(query.trang_thai ? { trang_thai: query.trang_thai } : {}),
      ...(query.kieu_phan_phoi ? { kieu_phan_phoi: query.kieu_phan_phoi } : {}),
      ...(search
        ? {
            OR: [
              { ma_voucher: { contains: search } },
              { ten_voucher: { contains: search } },
            ],
          }
        : {}),
    };

    const [items, totalItem] = await Promise.all([
      this.prisma.voucher.findMany({
        where,
        orderBy: { id: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          ...voucherDetailInclude,
          _count: { select: { VoucherKhachHang: true } },
        },
      }),
      this.prisma.voucher.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách voucher quản trị thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items: items.map((item) => ({
        ...this.serializeVoucher(item),
        so_luot_trong_vi: item._count.VoucherKhachHang,
      })),
    };
  }

  private validateVoucherRuleConsistency(params: {
    loai_giam_gia: 'PERCENT' | 'FIXED_AMOUNT';
    gia_tri_giam: number;
    ngay_bat_dau: Date;
    ngay_ket_thuc: Date;
    pham_vi_ap_dung: 'ALL' | 'ROOM' | 'BUSINESS_TYPE' | 'LOCATION';
    ma_phong?: number | null;
    loai_hinh_id?: number | null;
    vi_tri_id?: number | null;
  }) {
    if (params.loai_giam_gia === 'PERCENT' && params.gia_tri_giam > 100) {
      throw new BadRequestException(
        'Giá trị giảm theo phần trăm không được vượt quá 100%',
      );
    }
    if (
      Number.isNaN(params.ngay_bat_dau.getTime()) ||
      Number.isNaN(params.ngay_ket_thuc.getTime()) ||
      params.ngay_ket_thuc.getTime() <= params.ngay_bat_dau.getTime()
    ) {
      throw new BadRequestException('Ngày kết thúc phải lớn hơn ngày bắt đầu');
    }
    if (params.pham_vi_ap_dung === 'ROOM' && !params.ma_phong) {
      throw new BadRequestException('Vui lòng chọn phòng áp dụng');
    }
    if (params.pham_vi_ap_dung === 'BUSINESS_TYPE' && !params.loai_hinh_id) {
      throw new BadRequestException(
        'Vui lòng chọn loại hình kinh doanh áp dụng',
      );
    }
    if (params.pham_vi_ap_dung === 'LOCATION' && !params.vi_tri_id) {
      throw new BadRequestException('Vui lòng chọn vị trí áp dụng');
    }
  }

  async createVoucherAdmin(dto: CreateVoucherDto, adminId: number) {
    const start = new Date(dto.ngay_bat_dau);
    const end = new Date(dto.ngay_ket_thuc);
    const scope = dto.pham_vi_ap_dung ?? 'ALL';

    this.validateVoucherRuleConsistency({
      loai_giam_gia: dto.loai_giam_gia,
      gia_tri_giam: dto.gia_tri_giam,
      ngay_bat_dau: start,
      ngay_ket_thuc: end,
      pham_vi_ap_dung: scope,
      ma_phong: dto.ma_phong,
      loai_hinh_id: dto.loai_hinh_id,
      vi_tri_id: dto.vi_tri_id,
    });

    const dup = await this.prisma.voucher.findFirst({
      where: { ma_voucher: dto.ma_voucher },
      select: { id: true },
    });
    if (dup) {
      throw new BadRequestException(
        `Mã voucher "${dto.ma_voucher}" đã tồn tại`,
      );
    }

    const created = await this.prisma.voucher.create({
      data: {
        ma_voucher: dto.ma_voucher,
        ten_voucher: dto.ten_voucher,
        mo_ta: dto.mo_ta ?? null,
        loai_giam_gia: dto.loai_giam_gia,
        gia_tri_giam: dto.gia_tri_giam,
        giam_toi_da:
          dto.loai_giam_gia === 'PERCENT' ? (dto.giam_toi_da ?? null) : null,
        don_toi_thieu: dto.don_toi_thieu ?? 0,
        so_luong_phat_hanh: dto.so_luong_phat_hanh ?? null,
        gioi_han_moi_khach: dto.gioi_han_moi_khach ?? 1,
        kieu_phan_phoi: dto.kieu_phan_phoi ?? 'PUBLIC',
        doi_tuong_ap_dung: dto.doi_tuong_ap_dung ?? 'ALL_USERS',
        hang_vip_toi_thieu_id: dto.hang_vip_toi_thieu_id ?? null,
        pham_vi_ap_dung: scope,
        ma_phong: scope === 'ROOM' ? (dto.ma_phong ?? null) : null,
        loai_hinh_id:
          scope === 'BUSINESS_TYPE' ? (dto.loai_hinh_id ?? null) : null,
        vi_tri_id: scope === 'LOCATION' ? (dto.vi_tri_id ?? null) : null,
        cho_phep_dung_chung_vip: dto.cho_phep_dung_chung_vip ?? true,
        ngay_bat_dau: start,
        ngay_ket_thuc: end,
        so_ngay_hieu_luc_sau_nhan: dto.so_ngay_hieu_luc_sau_nhan ?? null,
        trang_thai: dto.trang_thai ?? 'ACTIVE',
        nguoi_tao_id: adminId,
      },
      include: voucherDetailInclude,
    });

    return {
      message: 'Tạo mã giảm giá thành công',
      item: this.serializeVoucher(created),
    };
  }

  async updateVoucherAdmin(id: number, dto: UpdateVoucherDto) {
    const existing = await this.prisma.voucher.findFirst({
      where: { id, isDeleted: false },
      include: { _count: { select: { VoucherKhachHang: true } } },
    });
    if (!existing) {
      throw new BadRequestException('Không tìm thấy mã giảm giá');
    }

    const isLocked =
      existing.so_luong_da_dung > 0 || existing._count.VoucherKhachHang > 0;

    if (isLocked) {
      const touchesImmutableFinancialRule =
        (dto.loai_giam_gia !== undefined &&
          dto.loai_giam_gia !== existing.loai_giam_gia) ||
        (dto.gia_tri_giam !== undefined &&
          dto.gia_tri_giam !== Number(existing.gia_tri_giam)) ||
        (dto.giam_toi_da !== undefined &&
          dto.giam_toi_da !==
            (existing.giam_toi_da !== null
              ? Number(existing.giam_toi_da)
              : null)) ||
        (dto.don_toi_thieu !== undefined &&
          dto.don_toi_thieu !== Number(existing.don_toi_thieu)) ||
        (dto.pham_vi_ap_dung !== undefined &&
          dto.pham_vi_ap_dung !== existing.pham_vi_ap_dung);

      if (touchesImmutableFinancialRule) {
        throw new BadRequestException(
          'Voucher đã có người nhận hoặc sử dụng nên không thể sửa mức giảm, đơn tối thiểu hoặc phạm vi. Vui lòng tạm ngừng mã cũ và tạo mã mới.',
        );
      }

      if (
        dto.so_luong_phat_hanh !== undefined &&
        dto.so_luong_phat_hanh !== null &&
        dto.so_luong_phat_hanh < existing.so_luong_da_dung
      ) {
        throw new BadRequestException(
          `Số lượng phát hành không được nhỏ hơn số lượt đã dùng (${existing.so_luong_da_dung})`,
        );
      }
    }

    const nextType = dto.loai_giam_gia ?? existing.loai_giam_gia;
    const nextValue = dto.gia_tri_giam ?? Number(existing.gia_tri_giam);
    const nextStart = dto.ngay_bat_dau
      ? new Date(dto.ngay_bat_dau)
      : existing.ngay_bat_dau;
    const nextEnd = dto.ngay_ket_thuc
      ? new Date(dto.ngay_ket_thuc)
      : existing.ngay_ket_thuc;
    const nextScope = dto.pham_vi_ap_dung ?? existing.pham_vi_ap_dung;
    const nextRoomId =
      dto.ma_phong !== undefined ? dto.ma_phong : existing.ma_phong;
    const nextBTypeId =
      dto.loai_hinh_id !== undefined ? dto.loai_hinh_id : existing.loai_hinh_id;
    const nextLocId =
      dto.vi_tri_id !== undefined ? dto.vi_tri_id : existing.vi_tri_id;

    this.validateVoucherRuleConsistency({
      loai_giam_gia: nextType,
      gia_tri_giam: nextValue,
      ngay_bat_dau: nextStart,
      ngay_ket_thuc: nextEnd,
      pham_vi_ap_dung: nextScope,
      ma_phong: nextRoomId,
      loai_hinh_id: nextBTypeId,
      vi_tri_id: nextLocId,
    });

    const updated = await this.prisma.voucher.update({
      where: { id },
      data: {
        ...(dto.ten_voucher !== undefined
          ? { ten_voucher: dto.ten_voucher }
          : {}),
        ...(dto.mo_ta !== undefined ? { mo_ta: dto.mo_ta } : {}),
        ...(dto.loai_giam_gia !== undefined
          ? { loai_giam_gia: dto.loai_giam_gia }
          : {}),
        ...(dto.gia_tri_giam !== undefined
          ? { gia_tri_giam: dto.gia_tri_giam }
          : {}),
        ...(dto.giam_toi_da !== undefined
          ? { giam_toi_da: dto.giam_toi_da }
          : {}),
        ...(dto.don_toi_thieu !== undefined
          ? { don_toi_thieu: dto.don_toi_thieu }
          : {}),
        ...(dto.so_luong_phat_hanh !== undefined
          ? { so_luong_phat_hanh: dto.so_luong_phat_hanh }
          : {}),
        ...(dto.gioi_han_moi_khach !== undefined
          ? { gioi_han_moi_khach: dto.gioi_han_moi_khach }
          : {}),
        ...(dto.kieu_phan_phoi !== undefined
          ? { kieu_phan_phoi: dto.kieu_phan_phoi }
          : {}),
        ...(dto.doi_tuong_ap_dung !== undefined
          ? { doi_tuong_ap_dung: dto.doi_tuong_ap_dung }
          : {}),
        ...(dto.hang_vip_toi_thieu_id !== undefined
          ? { hang_vip_toi_thieu_id: dto.hang_vip_toi_thieu_id }
          : {}),
        ...(dto.pham_vi_ap_dung !== undefined
          ? {
              pham_vi_ap_dung: nextScope,
              ma_phong: nextScope === 'ROOM' ? nextRoomId : null,
              loai_hinh_id: nextScope === 'BUSINESS_TYPE' ? nextBTypeId : null,
              vi_tri_id: nextScope === 'LOCATION' ? nextLocId : null,
            }
          : {}),
        ...(dto.cho_phep_dung_chung_vip !== undefined
          ? { cho_phep_dung_chung_vip: dto.cho_phep_dung_chung_vip }
          : {}),
        ...(dto.ngay_bat_dau !== undefined ? { ngay_bat_dau: nextStart } : {}),
        ...(dto.ngay_ket_thuc !== undefined ? { ngay_ket_thuc: nextEnd } : {}),
        ...(dto.so_ngay_hieu_luc_sau_nhan !== undefined
          ? { so_ngay_hieu_luc_sau_nhan: dto.so_ngay_hieu_luc_sau_nhan }
          : {}),
        ...(dto.trang_thai !== undefined ? { trang_thai: dto.trang_thai } : {}),
        updatedAt: new Date(),
      },
      include: voucherDetailInclude,
    });

    return {
      message: 'Cập nhật mã giảm giá thành công',
      item: this.serializeVoucher(updated),
    };
  }

  async deleteVoucherAdmin(id: number, adminId: number) {
    const existing = await this.prisma.voucher.findFirst({
      where: { id, isDeleted: false },
      select: { id: true },
    });
    if (!existing) {
      throw new BadRequestException('Không tìm thấy mã giảm giá');
    }

    await this.prisma.voucher.update({
      where: { id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: adminId,
        trang_thai: 'PAUSED',
      },
    });

    return { message: 'Xóa mã giảm giá thành công' };
  }

  async grantVoucherAdmin(
    voucherId: number,
    dto: GrantVoucherDto,
    adminId: number,
  ) {
    const voucher = await this.prisma.voucher.findFirst({
      where: { id: voucherId, isDeleted: false },
    });
    if (!voucher) {
      throw new BadRequestException('Không tìm thấy mã giảm giá');
    }

    const now = new Date();
    if (voucher.ngay_ket_thuc.getTime() <= now.getTime()) {
      throw new BadRequestException(
        'Mã giảm giá đã hết hạn, không thể cấp phát',
      );
    }

    const userIds = Array.from(
      new Set([
        ...(dto.ma_nguoi_dung ? [dto.ma_nguoi_dung] : []),
        ...(dto.user_ids ?? []),
      ]),
    );
    if (userIds.length === 0) {
      throw new BadRequestException('Vui lòng chọn ít nhất một khách hàng');
    }

    const validUsers = await this.prisma.nguoiDung.findMany({
      where: { id: { in: userIds }, isDeleted: false },
      select: { id: true, name: true },
    });
    if (validUsers.length === 0) {
      throw new BadRequestException('Không tìm thấy khách hàng hợp lệ');
    }

    const personalExpiry = this.computePersonalExpiry(voucher, now);
    const createdItems: ReturnType<typeof this.serializeUserVoucher>[] = [];

    for (const user of validUsers) {
      const created = await this.prisma.voucherKhachHang.create({
        data: {
          voucher_id: voucher.id,
          ma_nguoi_dung: user.id,
          nguon_nhan: 'ADMIN_GRANT',
          ma_dot_cap: `ADMIN_${adminId}_${Date.now()}_${user.id}`,
          trang_thai: 'AVAILABLE',
          ngay_nhan: now,
          ngay_het_han: personalExpiry,
          nguoi_cap_id: adminId,
          ly_do_hoan_huy: dto.ly_do ?? null,
        },
        include: { Voucher: true },
      });
      createdItems.push(this.serializeUserVoucher(created));

      await this.notifications
        .create({
          userId: user.id,
          type: 'voucher_granted',
          title: `Bạn nhận được mã giảm giá ${voucher.ma_voucher}`,
          content: `${voucher.ten_voucher}. Hãy kiểm tra trong ví voucher của bạn và sử dụng trước khi hết hạn.`,
          path: '/home/vouchers',
        })
        .catch(() => undefined);
    }

    return {
      message: `Đã cấp phát voucher cho ${createdItems.length} khách hàng`,
      items: createdItems,
    };
  }

  async getVoucherUsagesAdmin(voucherId: number) {
    const items = await this.prisma.voucherKhachHang.findMany({
      where: { voucher_id: voucherId },
      orderBy: { createdAt: 'desc' },
      include: {
        NguoiDung_VoucherKhachHang_ma_nguoi_dungToNguoiDung: {
          select: { id: true, name: true, email: true, phone: true },
        },
        DatPhong: {
          select: {
            id: true,
            trang_thai: true,
            tam_tinh: true,
            tien_giam_voucher: true,
            tong_tien: true,
            createdAt: true,
          },
        },
      },
    });

    return {
      message: 'Lấy lịch sử phát hành & sử dụng voucher thành công',
      items: items.map((item) => {
        const {
          NguoiDung_VoucherKhachHang_ma_nguoi_dungToNguoiDung,
          DatPhong,
          ...rest
        } = item;
        return {
          ...this.serializeUserVoucher(rest),
          NguoiDung: NguoiDung_VoucherKhachHang_ma_nguoi_dungToNguoiDung,
          DatPhong: DatPhong
            ? {
                ...DatPhong,
                tam_tinh: Number(DatPhong.tam_tinh ?? 0),
                tien_giam_voucher: Number(DatPhong.tien_giam_voucher ?? 0),
                tong_tien:
                  DatPhong.tong_tien != null
                    ? Number(DatPhong.tong_tien)
                    : null,
              }
            : null,
        };
      }),
    };
  }

  async revokeUserVoucherAdmin(
    userVoucherId: number,
    dto: RevokeUserVoucherDto,
    adminId: number,
  ) {
    const existing = await this.prisma.voucherKhachHang.findFirst({
      where: { id: userVoucherId },
    });
    if (!existing) {
      throw new BadRequestException('Không tìm thấy voucher của khách hàng');
    }
    if (existing.trang_thai !== 'AVAILABLE') {
      throw new BadRequestException(
        'Chỉ có thể thu hồi voucher đang ở trạng thái khả dụng (chưa sử dụng)',
      );
    }

    const updated = await this.prisma.voucherKhachHang.update({
      where: { id: userVoucherId },
      data: {
        trang_thai: 'REVOKED',
        nguoi_cap_id: adminId,
        ly_do_hoan_huy: dto.ly_do,
        updatedAt: new Date(),
      },
    });

    return {
      message: 'Thu hồi voucher thành công',
      item: this.serializeUserVoucher(updated),
    };
  }
}
