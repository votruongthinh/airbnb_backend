import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import type { VipTierDiscountInput } from 'src/common/helpers/vip-voucher/discount-pricing.helper';
import { NotificationsService } from '../notifications/notifications.service';
import type {
  AdjustMemberVipDto,
  CreateHangVipDto,
  QueryVipMembersDto,
  UpdateHangVipDto,
} from './dto/vip.dto';

type PrismaLike = Prisma.TransactionClient | PrismaService;

const addMonths = (date: Date, months: number): Date => {
  const next = new Date(date);
  next.setMonth(next.getMonth() + months);
  return next;
};

const addDays = (date: Date, days: number): Date =>
  new Date(date.getTime() + days * 24 * 60 * 60 * 1000);

export interface VipUpgradeResult {
  upgraded: boolean;
  userId: number;
  previousTierName?: string;
  newTierName?: string;
  grantedVoucherCodes: string[];
}

@Injectable()
export class VipService {
  private readonly logger = new Logger(VipService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  serializeTier<
    T extends {
      chi_tieu_toi_thieu?: unknown;
      chi_tieu_duy_tri?: unknown;
      ty_le_giam_gia?: unknown;
      giam_toi_da_moi_don?: unknown;
      quyen_loi_mo_ta?: string | null;
    },
  >(tier: T) {
    const benefits = (tier.quyen_loi_mo_ta ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    return {
      ...tier,
      chi_tieu_toi_thieu: Number(tier.chi_tieu_toi_thieu ?? 0),
      chi_tieu_duy_tri: Number(tier.chi_tieu_duy_tri ?? 0),
      ty_le_giam_gia: Number(tier.ty_le_giam_gia ?? 0),
      giam_toi_da_moi_don:
        tier.giam_toi_da_moi_don !== null &&
        tier.giam_toi_da_moi_don !== undefined
          ? Number(tier.giam_toi_da_moi_don)
          : null,
      quyen_loi_list: benefits,
    };
  }

  private serializeMember<
    T extends {
      tong_chi_tieu_xet_hang?: unknown;
      tong_chi_tieu_tich_luy?: unknown;
      HangVip?: {
        chi_tieu_toi_thieu?: unknown;
        chi_tieu_duy_tri?: unknown;
        ty_le_giam_gia?: unknown;
        giam_toi_da_moi_don?: unknown;
        quyen_loi_mo_ta?: string | null;
      } | null;
    },
  >(member: T) {
    return {
      ...member,
      tong_chi_tieu_xet_hang: Number(member.tong_chi_tieu_xet_hang ?? 0),
      tong_chi_tieu_tich_luy: Number(member.tong_chi_tieu_tich_luy ?? 0),
      ...(member.HangVip
        ? { HangVip: this.serializeTier(member.HangVip) }
        : {}),
    };
  }

  private serializeHistory<
    T extends {
      chi_tieu_tai_thoi_diem?: unknown;
    },
  >(item: T) {
    return {
      ...item,
      chi_tieu_tai_thoi_diem: Number(item.chi_tieu_tai_thoi_diem ?? 0),
    };
  }

  async listActiveTiers() {
    const items = await this.prisma.hangVip.findMany({
      where: { isDeleted: false, trang_thai: 'ACTIVE' },
      orderBy: { thu_tu_cap: 'asc' },
    });

    return {
      message: 'Lấy danh sách cấp VIP thành công',
      items: items.map((item) => this.serializeTier(item)),
    };
  }

  /** Đảm bảo mỗi khách hàng đều có 1 hồ sơ `ThanhVienVip` (mặc định bắt đầu ở hạng thấp nhất — Đồng). */
  async ensureMemberProfile(
    userId: number,
    client: PrismaLike = this.prisma,
    now: Date = new Date(),
  ) {
    if (
      !client?.thanhVienVip ||
      typeof client.thanhVienVip.findUnique !== 'function'
    ) {
      return null;
    }

    const existing = await client.thanhVienVip.findUnique({
      where: { ma_nguoi_dung: userId },
      include: { HangVip: true },
    });
    if (existing) {
      return existing;
    }

    const baseTier = await client.hangVip.findFirst({
      where: { isDeleted: false, trang_thai: 'ACTIVE' },
      orderBy: { thu_tu_cap: 'asc' },
    });

    if (!baseTier) {
      return null;
    }

    const created = await client.thanhVienVip.create({
      data: {
        ma_nguoi_dung: userId,
        hang_vip_id: baseTier.id,
        tong_chi_tieu_xet_hang: 0,
        tong_chi_tieu_tich_luy: 0,
        tong_don_hoan_thanh: 0,
        ngay_dat_hang: now,
        ngay_het_han:
          baseTier.thoi_han_thang && baseTier.thoi_han_thang > 0
            ? addMonths(now, baseTier.thoi_han_thang)
            : null,
        trang_thai: 'ACTIVE',
        ghi_chu: 'Khởi tạo hạng thành viên mặc định',
      },
      include: { HangVip: true },
    });

    await client.lichSuHangVip.create({
      data: {
        ma_nguoi_dung: userId,
        hang_vip_cu_id: null,
        hang_vip_moi_id: baseTier.id,
        loai_thay_doi: 'INIT',
        trang_thai_cu: null,
        trang_thai_moi: 'ACTIVE',
        chi_tieu_tai_thoi_diem: 0,
        so_don_tai_thoi_diem: 0,
        ly_do: `Khởi tạo hạng thành viên ${baseTier.ten_hang}`,
      },
    });

    return created;
  }

  /** Lấy cấp VIP hiệu lực để áp giảm giá lúc đặt phòng (`ACTIVE` và chưa quá `ngay_het_han`). */
  async getActiveVipDiscountForUser(
    userId: number,
    client: PrismaLike = this.prisma,
    now: Date = new Date(),
  ): Promise<VipTierDiscountInput | null> {
    const member = await this.ensureMemberProfile(userId, client, now);
    if (!member || member.trang_thai !== 'ACTIVE') {
      return null;
    }
    if (member.ngay_het_han && member.ngay_het_han.getTime() <= now.getTime()) {
      return null;
    }
    const tier = member.HangVip;
    if (!tier || tier.isDeleted || tier.trang_thai !== 'ACTIVE') {
      return null;
    }

    return {
      id: tier.id,
      ma_hang: tier.ma_hang,
      ten_hang: tier.ten_hang,
      thu_tu_cap: tier.thu_tu_cap,
      ty_le_giam_gia: tier.ty_le_giam_gia,
      giam_toi_da_moi_don: tier.giam_toi_da_moi_don,
    };
  }

  async getMyVipStatus(userId: number) {
    const now = new Date();
    const member = await this.ensureMemberProfile(userId, this.prisma, now);
    const [allTiers, recentHistory] = await Promise.all([
      this.prisma.hangVip.findMany({
        where: { isDeleted: false, trang_thai: 'ACTIVE' },
        orderBy: { thu_tu_cap: 'asc' },
      }),
      this.prisma.lichSuHangVip.findMany({
        where: { ma_nguoi_dung: userId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        include: {
          HangVip_LichSuHangVip_hang_vip_cu_idToHangVip: {
            select: { id: true, ma_hang: true, ten_hang: true, thu_tu_cap: true },
          },
          HangVip_LichSuHangVip_hang_vip_moi_idToHangVip: {
            select: { id: true, ma_hang: true, ten_hang: true, thu_tu_cap: true },
          },
        },
      }),
    ]);

    const serializedTiers = allTiers.map((tier) => this.serializeTier(tier));
    if (!member) {
      return {
        message: 'Chưa có cấu hình hạng VIP trong hệ thống',
        item: {
          member: null,
          next_tier: null,
          progress: null,
          all_tiers: serializedTiers,
          recent_history: [],
        },
      };
    }

    const serializedMember = this.serializeMember(member);
    const currentOrder = member.HangVip.thu_tu_cap;
    const nextTier =
      serializedTiers.find((tier) => tier.thu_tu_cap > currentOrder) ?? null;

    const currentSpend = serializedMember.tong_chi_tieu_xet_hang;
    const currentOrders = member.tong_don_hoan_thanh;

    const progress = nextTier
      ? {
          current_spend: currentSpend,
          target_spend: nextTier.chi_tieu_toi_thieu,
          missing_spend: Math.max(0, nextTier.chi_tieu_toi_thieu - currentSpend),
          spend_percent:
            nextTier.chi_tieu_toi_thieu > 0
              ? Math.min(
                  100,
                  Math.round((currentSpend / nextTier.chi_tieu_toi_thieu) * 100),
                )
              : 100,
          current_orders: currentOrders,
          target_orders: nextTier.so_don_toi_thieu,
          missing_orders: Math.max(0, nextTier.so_don_toi_thieu - currentOrders),
          orders_percent:
            nextTier.so_don_toi_thieu > 0
              ? Math.min(
                  100,
                  Math.round((currentOrders / nextTier.so_don_toi_thieu) * 100),
                )
              : 100,
        }
      : {
          current_spend: currentSpend,
          target_spend: serializedMember.HangVip?.chi_tieu_toi_thieu ?? 0,
          missing_spend: 0,
          spend_percent: 100,
          current_orders: currentOrders,
          target_orders: serializedMember.HangVip?.so_don_toi_thieu ?? 0,
          missing_orders: 0,
          orders_percent: 100,
        };

    return {
      message: 'Lấy thông tin hạng thành viên VIP thành công',
      item: {
        member: serializedMember,
        next_tier: nextTier,
        progress,
        all_tiers: serializedTiers,
        recent_history: recentHistory.map((item) => this.serializeHistory(item)),
      },
    };
  }

  async getMyVipHistory(userId: number, page = 1, pageSize = 20) {
    const safePage = Math.max(1, page);
    const safeSize = Math.min(50, Math.max(1, pageSize));
    const where = { ma_nguoi_dung: userId };

    const [items, totalItem] = await Promise.all([
      this.prisma.lichSuHangVip.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (safePage - 1) * safeSize,
        take: safeSize,
        include: {
          HangVip_LichSuHangVip_hang_vip_cu_idToHangVip: {
            select: { id: true, ma_hang: true, ten_hang: true, thu_tu_cap: true },
          },
          HangVip_LichSuHangVip_hang_vip_moi_idToHangVip: {
            select: { id: true, ma_hang: true, ten_hang: true, thu_tu_cap: true },
          },
        },
      }),
      this.prisma.lichSuHangVip.count({ where }),
    ]);

    return {
      message: 'Lấy lịch sử hạng VIP thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / safeSize),
      page: safePage,
      pageSize: safeSize,
      items: items.map((item) => this.serializeHistory(item)),
    };
  }

  /** Cấp tự động các Voucher `AUTO_VIP` gắn với hạng vừa đạt (chống trùng theo `ma_dot_cap`). */
  private async grantAutoVipVouchersTx(
    tx: PrismaLike,
    userId: number,
    newTier: { id: number; ma_hang: string },
    now: Date,
  ): Promise<string[]> {
    const autoVouchers = await tx.voucher.findMany({
      where: {
        isDeleted: false,
        trang_thai: 'ACTIVE',
        kieu_phan_phoi: 'AUTO_VIP',
        hang_vip_toi_thieu_id: newTier.id,
        ngay_bat_dau: { lte: now },
        ngay_ket_thuc: { gt: now },
      },
      select: {
        id: true,
        ma_voucher: true,
        ngay_ket_thuc: true,
        so_ngay_hieu_luc_sau_nhan: true,
      },
    });

    const grantedCodes: string[] = [];
    const year = now.getUTCFullYear();

    for (const voucher of autoVouchers) {
      const batchKey = `VIP_UPGRADE_${newTier.ma_hang}_${year}`;
      const existing = await tx.voucherKhachHang.findFirst({
        where: {
          ma_nguoi_dung: userId,
          voucher_id: voucher.id,
          ma_dot_cap: batchKey,
        },
        select: { id: true },
      });
      if (existing) {
        continue;
      }

      const personalExpiry =
        voucher.so_ngay_hieu_luc_sau_nhan && voucher.so_ngay_hieu_luc_sau_nhan > 0
          ? new Date(
              Math.min(
                voucher.ngay_ket_thuc.getTime(),
                addDays(now, voucher.so_ngay_hieu_luc_sau_nhan).getTime(),
              ),
            )
          : voucher.ngay_ket_thuc;

      if (personalExpiry.getTime() <= now.getTime()) {
        continue;
      }

      await tx.voucherKhachHang.create({
        data: {
          voucher_id: voucher.id,
          ma_nguoi_dung: userId,
          nguon_nhan: 'VIP_UPGRADE',
          ma_dot_cap: batchKey,
          trang_thai: 'AVAILABLE',
          ngay_nhan: now,
          ngay_het_han: personalExpiry,
        },
      });
      grantedCodes.push(voucher.ma_voucher);
    }

    return grantedCodes;
  }

  /**
   * Ghi nhận chi tiêu thực trả khi 1 đơn `DatPhong` chuyển sang `completed` và tự động xét nâng hạng VIP.
   * Chạy ngay trong transaction hoàn thành đơn (check-out Host/Admin hoặc cron auto-complete).
   */
  async recordCompletedBookingSpendTx(
    tx: PrismaLike,
    params: {
      userId: number;
      bookingId: number;
      paidAmount: number;
      now?: Date;
    },
  ): Promise<VipUpgradeResult> {
    const now = params.now ?? new Date();
    const safeAmount = Math.max(0, Math.round(Number(params.paidAmount) || 0));

    const member = await this.ensureMemberProfile(params.userId, tx, now);
    if (!member) {
      return { upgraded: false, userId: params.userId, grantedVoucherCodes: [] };
    }

    const nextCycleSpend = Number(member.tong_chi_tieu_xet_hang ?? 0) + safeAmount;
    const nextLifetimeSpend =
      Number(member.tong_chi_tieu_tich_luy ?? 0) + safeAmount;
    const nextCompletedOrders = member.tong_don_hoan_thanh + 1;

    // Không tự động nâng hạng nếu tài khoản đang bị Admin tạm khóa VIP (`SUSPENDED`)
    if (member.trang_thai === 'SUSPENDED') {
      await tx.thanhVienVip.update({
        where: { id: member.id },
        data: {
          tong_chi_tieu_xet_hang: nextCycleSpend,
          tong_chi_tieu_tich_luy: nextLifetimeSpend,
          tong_don_hoan_thanh: nextCompletedOrders,
          updatedAt: now,
        },
      });
      return { upgraded: false, userId: params.userId, grantedVoucherCodes: [] };
    }

    const qualifyingTier = await tx.hangVip.findFirst({
      where: {
        isDeleted: false,
        trang_thai: 'ACTIVE',
        thu_tu_cap: { gt: member.HangVip.thu_tu_cap },
        chi_tieu_toi_thieu: { lte: nextCycleSpend },
        so_don_toi_thieu: { lte: nextCompletedOrders },
      },
      orderBy: { thu_tu_cap: 'desc' },
    });

    if (!qualifyingTier) {
      await tx.thanhVienVip.update({
        where: { id: member.id },
        data: {
          tong_chi_tieu_xet_hang: nextCycleSpend,
          tong_chi_tieu_tich_luy: nextLifetimeSpend,
          tong_don_hoan_thanh: nextCompletedOrders,
          updatedAt: now,
        },
      });
      return { upgraded: false, userId: params.userId, grantedVoucherCodes: [] };
    }

    const newExpiry =
      qualifyingTier.thoi_han_thang && qualifyingTier.thoi_han_thang > 0
        ? addMonths(now, qualifyingTier.thoi_han_thang)
        : null;

    await tx.thanhVienVip.update({
      where: { id: member.id },
      data: {
        hang_vip_id: qualifyingTier.id,
        tong_chi_tieu_xet_hang: nextCycleSpend,
        tong_chi_tieu_tich_luy: nextLifetimeSpend,
        tong_don_hoan_thanh: nextCompletedOrders,
        ngay_dat_hang: now,
        ngay_het_han: newExpiry,
        trang_thai: 'ACTIVE',
        ghi_chu: `Tự động thăng hạng ${qualifyingTier.ten_hang} sau đơn #${params.bookingId}`,
        nguoi_cap_nhat_id: null,
        updatedAt: now,
      },
    });

    await tx.lichSuHangVip.create({
      data: {
        ma_nguoi_dung: params.userId,
        hang_vip_cu_id: member.hang_vip_id,
        hang_vip_moi_id: qualifyingTier.id,
        loai_thay_doi: 'UPGRADE',
        trang_thai_cu: member.trang_thai,
        trang_thai_moi: 'ACTIVE',
        chi_tieu_tai_thoi_diem: nextCycleSpend,
        so_don_tai_thoi_diem: nextCompletedOrders,
        dat_phong_id: params.bookingId,
        ly_do: `Đạt điều kiện hạng ${qualifyingTier.ten_hang} sau khi hoàn thành đơn #${params.bookingId}`,
        nguoi_thuc_hien_id: null,
      },
    });

    const grantedVoucherCodes = await this.grantAutoVipVouchersTx(
      tx,
      params.userId,
      qualifyingTier,
      now,
    );

    return {
      upgraded: true,
      userId: params.userId,
      previousTierName: member.HangVip.ten_hang,
      newTierName: qualifyingTier.ten_hang,
      grantedVoucherCodes,
    };
  }

  /** Gửi thông báo in-app sau khi giao dịch nâng hạng commit thành công. */
  async notifyVipUpgradeResult(result: VipUpgradeResult): Promise<void> {
    if (!result.upgraded || !result.newTierName) {
      return;
    }

    const voucherSuffix =
      result.grantedVoucherCodes.length > 0
        ? ` Bạn nhận thêm voucher chào mừng: ${result.grantedVoucherCodes.join(', ')}.`
        : '';

    try {
      await this.notifications.create({
        userId: result.userId,
        type: 'vip_upgrade',
        title: `Chúc mừng bạn lên hạng ${result.newTierName}!`,
        content: `Hạng thành viên của bạn đã được nâng từ ${result.previousTierName ?? 'cấp cũ'} lên ${result.newTierName}.${voucherSuffix}`,
        path: '/home/vip',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Không thể gửi thông báo thăng hạng VIP cho user #${result.userId}: ${msg}`,
      );
    }
  }

  /** Xử lý gia hạn hoặc hạ dần 1 bậc cho các thành viên đã quá `ngay_het_han` (chạy bởi Cron hằng ngày). */
  async processExpiredMemberships(now: Date = new Date()): Promise<{
    renewed: number;
    downgraded: number;
  }> {
    const expiredMembers = await this.prisma.thanhVienVip.findMany({
      where: {
        trang_thai: 'ACTIVE',
        ngay_het_han: { lte: now },
      },
      include: { HangVip: true },
    });

    if (expiredMembers.length === 0) {
      return { renewed: 0, downgraded: 0 };
    }

    const activeTiers = await this.prisma.hangVip.findMany({
      where: { isDeleted: false, trang_thai: 'ACTIVE' },
      orderBy: { thu_tu_cap: 'asc' },
    });
    if (activeTiers.length === 0) {
      return { renewed: 0, downgraded: 0 };
    }

    let renewed = 0;
    let downgraded = 0;

    for (const member of expiredMembers) {
      const currentTier = member.HangVip;
      const cycleSpend = Number(member.tong_chi_tieu_xet_hang ?? 0);
      const cycleOrders = member.tong_don_hoan_thanh;
      const keepSpend = Number(currentTier.chi_tieu_duy_tri ?? 0);
      const keepOrders = currentTier.so_don_duy_tri;

      const qualifiesRenew =
        cycleSpend >= keepSpend && cycleOrders >= keepOrders;

      if (qualifiesRenew) {
        const nextExpiry =
          currentTier.thoi_han_thang && currentTier.thoi_han_thang > 0
            ? addMonths(now, currentTier.thoi_han_thang)
            : null;

        await this.prisma.$transaction(async (tx) => {
          await tx.thanhVienVip.update({
            where: { id: member.id },
            data: {
              tong_chi_tieu_xet_hang: 0,
              tong_don_hoan_thanh: 0,
              ngay_dat_hang: now,
              ngay_het_han: nextExpiry,
              ghi_chu: `Gia hạn thành công hạng ${currentTier.ten_hang}`,
              nguoi_cap_nhat_id: null,
              updatedAt: now,
            },
          });
          await tx.lichSuHangVip.create({
            data: {
              ma_nguoi_dung: member.ma_nguoi_dung,
              hang_vip_cu_id: currentTier.id,
              hang_vip_moi_id: currentTier.id,
              loai_thay_doi: 'RENEW',
              trang_thai_cu: 'ACTIVE',
              trang_thai_moi: 'ACTIVE',
              chi_tieu_tai_thoi_diem: cycleSpend,
              so_don_tai_thoi_diem: cycleOrders,
              ly_do: `Đạt điều kiện duy trì hạng ${currentTier.ten_hang} cho chu kỳ mới`,
            },
          });
        });

        renewed += 1;
        await this.notifications
          .create({
            userId: member.ma_nguoi_dung,
            type: 'vip_renew',
            title: `Gia hạn thành công hạng ${currentTier.ten_hang}`,
            content: `Bạn đã đủ điều kiện duy trì hạng ${currentTier.ten_hang} cho chu kỳ tiếp theo tại Stayly.`,
            path: '/home/vip',
          })
          .catch(() => undefined);
        continue;
      }

      // Hạ dần 1 bậc theo chính sách đã duyệt (tối thiểu về hạng thấp nhất — Đồng)
      const lowerTiers = activeTiers.filter(
        (tier) => tier.thu_tu_cap < currentTier.thu_tu_cap,
      );
      const targetTier =
        lowerTiers.length > 0
          ? lowerTiers[lowerTiers.length - 1]
          : activeTiers[0];

      const nextExpiry =
        targetTier.thoi_han_thang && targetTier.thoi_han_thang > 0
          ? addMonths(now, targetTier.thoi_han_thang)
          : null;

      await this.prisma.$transaction(async (tx) => {
        await tx.thanhVienVip.update({
          where: { id: member.id },
          data: {
            hang_vip_id: targetTier.id,
            tong_chi_tieu_xet_hang: 0,
            tong_don_hoan_thanh: 0,
            ngay_dat_hang: now,
            ngay_het_han: nextExpiry,
            trang_thai: 'ACTIVE',
            ghi_chu: `Hạ 1 bậc từ ${currentTier.ten_hang} xuống ${targetTier.ten_hang} do chưa đủ điều kiện duy trì`,
            nguoi_cap_nhat_id: null,
            updatedAt: now,
          },
        });
        await tx.lichSuHangVip.create({
          data: {
            ma_nguoi_dung: member.ma_nguoi_dung,
            hang_vip_cu_id: currentTier.id,
            hang_vip_moi_id: targetTier.id,
            loai_thay_doi: 'DOWNGRADE',
            trang_thai_cu: 'ACTIVE',
            trang_thai_moi: 'ACTIVE',
            chi_tieu_tai_thoi_diem: cycleSpend,
            so_don_tai_thoi_diem: cycleOrders,
            ly_do: `Chưa đạt điều kiện duy trì hạng ${currentTier.ten_hang}, hệ thống hạ 1 bậc xuống ${targetTier.ten_hang}`,
          },
        });
      });

      downgraded += 1;
      await this.notifications
        .create({
          userId: member.ma_nguoi_dung,
          type: 'vip_downgrade',
          title: `Cập nhật hạng thành viên: ${targetTier.ten_hang}`,
          content: `Chu kỳ hạng ${currentTier.ten_hang} đã kết thúc. Hạng thành viên của bạn được điều chỉnh xuống ${targetTier.ten_hang}.`,
          path: '/home/vip',
        })
        .catch(() => undefined);
    }

    return { renewed, downgraded };
  }

  // =========================================================================
  // ADMIN APIs (@Roles(1))
  // =========================================================================

  async findAllTiersAdmin() {
    const items = await this.prisma.hangVip.findMany({
      where: { isDeleted: false },
      orderBy: { thu_tu_cap: 'asc' },
      include: {
        _count: {
          select: { ThanhVienVip: true },
        },
      },
    });

    return {
      message: 'Lấy danh sách cấp VIP quản trị thành công',
      items: items.map((item) => ({
        ...this.serializeTier(item),
        so_thanh_vien: item._count.ThanhVienVip,
      })),
    };
  }

  async createTierAdmin(dto: CreateHangVipDto) {
    const [dupCode, dupOrder] = await Promise.all([
      this.prisma.hangVip.findFirst({
        where: { ma_hang: dto.ma_hang },
        select: { id: true },
      }),
      this.prisma.hangVip.findFirst({
        where: { thu_tu_cap: dto.thu_tu_cap },
        select: { id: true },
      }),
    ]);

    if (dupCode) {
      throw new BadRequestException(`Mã hạng VIP "${dto.ma_hang}" đã tồn tại`);
    }
    if (dupOrder) {
      throw new BadRequestException(
        `Thứ tự cấp độ ${dto.thu_tu_cap} đã được sử dụng`,
      );
    }

    const created = await this.prisma.hangVip.create({
      data: {
        ma_hang: dto.ma_hang,
        ten_hang: dto.ten_hang,
        mo_ta: dto.mo_ta ?? null,
        quyen_loi_mo_ta: dto.quyen_loi_mo_ta ?? null,
        thu_tu_cap: dto.thu_tu_cap,
        chi_tieu_toi_thieu: dto.chi_tieu_toi_thieu,
        so_don_toi_thieu: dto.so_don_toi_thieu ?? 0,
        chi_tieu_duy_tri: dto.chi_tieu_duy_tri ?? 0,
        so_don_duy_tri: dto.so_don_duy_tri ?? 0,
        ty_le_giam_gia: dto.ty_le_giam_gia,
        giam_toi_da_moi_don: dto.giam_toi_da_moi_don ?? null,
        thoi_han_thang:
          dto.thoi_han_thang === undefined ? 12 : dto.thoi_han_thang,
        mau_huy_hieu: dto.mau_huy_hieu ?? null,
        trang_thai: dto.trang_thai ?? 'ACTIVE',
      },
    });

    return {
      message: 'Tạo cấp VIP thành công',
      item: this.serializeTier(created),
    };
  }

  async updateTierAdmin(id: number, dto: UpdateHangVipDto) {
    const existing = await this.prisma.hangVip.findFirst({
      where: { id, isDeleted: false },
    });
    if (!existing) {
      throw new BadRequestException('Không tìm thấy cấp VIP');
    }

    if (dto.thu_tu_cap !== undefined && dto.thu_tu_cap !== existing.thu_tu_cap) {
      const dupOrder = await this.prisma.hangVip.findFirst({
        where: { thu_tu_cap: dto.thu_tu_cap, id: { not: id } },
        select: { id: true },
      });
      if (dupOrder) {
        throw new BadRequestException(
          `Thứ tự cấp độ ${dto.thu_tu_cap} đã được sử dụng`,
        );
      }
    }

    const updated = await this.prisma.hangVip.update({
      where: { id },
      data: {
        ...(dto.ten_hang !== undefined ? { ten_hang: dto.ten_hang } : {}),
        ...(dto.mo_ta !== undefined ? { mo_ta: dto.mo_ta } : {}),
        ...(dto.quyen_loi_mo_ta !== undefined
          ? { quyen_loi_mo_ta: dto.quyen_loi_mo_ta }
          : {}),
        ...(dto.thu_tu_cap !== undefined ? { thu_tu_cap: dto.thu_tu_cap } : {}),
        ...(dto.chi_tieu_toi_thieu !== undefined
          ? { chi_tieu_toi_thieu: dto.chi_tieu_toi_thieu }
          : {}),
        ...(dto.so_don_toi_thieu !== undefined
          ? { so_don_toi_thieu: dto.so_don_toi_thieu }
          : {}),
        ...(dto.chi_tieu_duy_tri !== undefined
          ? { chi_tieu_duy_tri: dto.chi_tieu_duy_tri }
          : {}),
        ...(dto.so_don_duy_tri !== undefined
          ? { so_don_duy_tri: dto.so_don_duy_tri }
          : {}),
        ...(dto.ty_le_giam_gia !== undefined
          ? { ty_le_giam_gia: dto.ty_le_giam_gia }
          : {}),
        ...(dto.giam_toi_da_moi_don !== undefined
          ? { giam_toi_da_moi_don: dto.giam_toi_da_moi_don }
          : {}),
        ...(dto.thoi_han_thang !== undefined
          ? { thoi_han_thang: dto.thoi_han_thang }
          : {}),
        ...(dto.mau_huy_hieu !== undefined
          ? { mau_huy_hieu: dto.mau_huy_hieu }
          : {}),
        ...(dto.trang_thai !== undefined ? { trang_thai: dto.trang_thai } : {}),
        updatedAt: new Date(),
      },
    });

    return {
      message: 'Cập nhật cấp VIP thành công',
      item: this.serializeTier(updated),
    };
  }

  async deleteTierAdmin(id: number, adminId: number) {
    const existing = await this.prisma.hangVip.findFirst({
      where: { id, isDeleted: false },
      include: { _count: { select: { ThanhVienVip: true } } },
    });
    if (!existing) {
      throw new BadRequestException('Không tìm thấy cấp VIP');
    }
    if (existing._count.ThanhVienVip > 0) {
      throw new BadRequestException(
        'Không thể xóa cấp VIP đang có thành viên trực thuộc. Vui lòng chuyển thành viên hoặc tạm ngừng hạng.',
      );
    }

    await this.prisma.hangVip.update({
      where: { id },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: adminId,
        trang_thai: 'INACTIVE',
      },
    });

    return { message: 'Xóa cấp VIP thành công' };
  }

  async findAllMembersAdmin(query: QueryVipMembersDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();

    const where: Prisma.ThanhVienVipWhereInput = {
      ...(query.hang_vip_id ? { hang_vip_id: query.hang_vip_id } : {}),
      ...(query.trang_thai ? { trang_thai: query.trang_thai } : {}),
      ...(search
        ? {
            NguoiDung_ThanhVienVip_ma_nguoi_dungToNguoiDung: {
              OR: [
                { name: { contains: search } },
                { email: { contains: search } },
                { phone: { contains: search } },
              ],
            },
          }
        : {}),
    };

    const [items, totalItem] = await Promise.all([
      this.prisma.thanhVienVip.findMany({
        where,
        orderBy: [
          { HangVip: { thu_tu_cap: 'desc' } },
          { tong_chi_tieu_tich_luy: 'desc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          HangVip: true,
          NguoiDung_ThanhVienVip_ma_nguoi_dungToNguoiDung: {
            select: {
              id: true,
              name: true,
              email: true,
              phone: true,
              avatar: true,
            },
          },
        },
      }),
      this.prisma.thanhVienVip.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách thành viên VIP thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items: items.map((item) => {
        const { NguoiDung_ThanhVienVip_ma_nguoi_dungToNguoiDung, ...rest } =
          item;
        return {
          ...this.serializeMember(rest),
          NguoiDung: NguoiDung_ThanhVienVip_ma_nguoi_dungToNguoiDung,
        };
      }),
    };
  }

  async adjustMemberVipAdmin(
    userId: number,
    dto: AdjustMemberVipDto,
    adminId: number,
  ) {
    const user = await this.prisma.nguoiDung.findFirst({
      where: { id: userId, isDeleted: false },
      select: { id: true, name: true, roleId: true },
    });
    if (!user) {
      throw new BadRequestException('Không tìm thấy người dùng');
    }

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const current = await this.ensureMemberProfile(userId, tx, now);
      if (!current) {
        throw new BadRequestException('Chưa có cấu hình hạng VIP trong hệ thống');
      }

      let targetTier = current.HangVip;
      if (dto.hang_vip_id !== undefined && dto.hang_vip_id !== current.hang_vip_id) {
        const foundTier = await tx.hangVip.findFirst({
          where: { id: dto.hang_vip_id, isDeleted: false },
        });
        if (!foundTier) {
          throw new BadRequestException('Không tìm thấy hạng VIP mục tiêu');
        }
        targetTier = foundTier;
      }

      const nextStatus = dto.trang_thai ?? current.trang_thai;
      const tierChanged = targetTier.id !== current.hang_vip_id;
      const statusChanged = nextStatus !== current.trang_thai;
      if (!tierChanged && !statusChanged) {
        throw new BadRequestException(
          'Hạng VIP và trạng thái mới giống với hiện tại',
        );
      }

      let changeType:
        | 'MANUAL_ADJUST'
        | 'SUSPEND'
        | 'RESTORE' = 'MANUAL_ADJUST';
      if (!tierChanged && nextStatus === 'SUSPENDED') {
        changeType = 'SUSPEND';
      } else if (
        !tierChanged &&
        current.trang_thai === 'SUSPENDED' &&
        nextStatus === 'ACTIVE'
      ) {
        changeType = 'RESTORE';
      }

      const nextExpiry = tierChanged
        ? targetTier.thoi_han_thang && targetTier.thoi_han_thang > 0
          ? addMonths(now, targetTier.thoi_han_thang)
          : null
        : current.ngay_het_han;

      const updated = await tx.thanhVienVip.update({
        where: { id: current.id },
        data: {
          hang_vip_id: targetTier.id,
          trang_thai: nextStatus,
          ...(tierChanged ? { ngay_dat_hang: now, ngay_het_han: nextExpiry } : {}),
          ghi_chu: dto.ly_do,
          nguoi_cap_nhat_id: adminId,
          updatedAt: now,
        },
        include: { HangVip: true },
      });

      await tx.lichSuHangVip.create({
        data: {
          ma_nguoi_dung: userId,
          hang_vip_cu_id: current.hang_vip_id,
          hang_vip_moi_id: targetTier.id,
          loai_thay_doi: changeType,
          trang_thai_cu: current.trang_thai,
          trang_thai_moi: nextStatus,
          chi_tieu_tai_thoi_diem: current.tong_chi_tieu_xet_hang,
          so_don_tai_thoi_diem: current.tong_don_hoan_thanh,
          ly_do: dto.ly_do,
          nguoi_thuc_hien_id: adminId,
        },
      });

      let grantedVoucherCodes: string[] = [];
      if (
        tierChanged &&
        nextStatus === 'ACTIVE' &&
        targetTier.thu_tu_cap > current.HangVip.thu_tu_cap
      ) {
        grantedVoucherCodes = await this.grantAutoVipVouchersTx(
          tx,
          userId,
          targetTier,
          now,
        );
      }

      return { updated, targetTier, nextStatus, changeType, grantedVoucherCodes };
    });

    await this.notifications
      .create({
        userId,
        type: 'vip_manual_adjust',
        title:
          result.changeType === 'SUSPEND'
            ? 'Quyền lợi VIP tạm ngưng'
            : `Cập nhật hạng VIP: ${result.targetTier.ten_hang}`,
        content:
          result.changeType === 'SUSPEND'
            ? `Quyền lợi VIP của bạn đang tạm ngưng. Lý do: ${dto.ly_do}.`
            : `Quản trị viên đã cập nhật hạng thành viên của bạn sang ${result.targetTier.ten_hang}. Lý do: ${dto.ly_do}.`,
        path: '/home/vip',
      })
      .catch(() => undefined);

    return {
      message: 'Điều chỉnh hạng thành viên VIP thành công',
      item: this.serializeMember(result.updated),
      granted_vouchers: result.grantedVoucherCodes,
    };
  }

  async getMemberHistoryAdmin(userId: number) {
    const items = await this.prisma.lichSuHangVip.findMany({
      where: { ma_nguoi_dung: userId },
      orderBy: { createdAt: 'desc' },
      include: {
        HangVip_LichSuHangVip_hang_vip_cu_idToHangVip: {
          select: { id: true, ma_hang: true, ten_hang: true, thu_tu_cap: true },
        },
        HangVip_LichSuHangVip_hang_vip_moi_idToHangVip: {
          select: { id: true, ma_hang: true, ten_hang: true, thu_tu_cap: true },
        },
        NguoiDung_LichSuHangVip_nguoi_thuc_hien_idToNguoiDung: {
          select: { id: true, name: true, email: true },
        },
      },
    });

    return {
      message: 'Lấy lịch sử VIP của thành viên thành công',
      items: items.map((item) => this.serializeHistory(item)),
    };
  }
}
