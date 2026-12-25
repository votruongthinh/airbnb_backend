export interface VipTierDiscountInput {
  id: number;
  ma_hang: string;
  ten_hang: string;
  thu_tu_cap: number;
  ty_le_giam_gia: unknown;
  giam_toi_da_moi_don?: unknown;
}

export interface VoucherDiscountInput {
  id: number;
  ma_voucher: string;
  loai_giam_gia: 'PERCENT' | 'FIXED_AMOUNT';
  gia_tri_giam: unknown;
  giam_toi_da?: unknown;
  cho_phep_dung_chung_vip: boolean;
}

export type DiscountAppliedMode =
  | 'NONE'
  | 'VIP_ONLY'
  | 'VOUCHER_ONLY'
  | 'COMBINED';

export interface BookingDiscountBreakdown {
  tam_tinh: number;
  hang_vip_id: number | null;
  ten_hang_vip_snapshot: string | null;
  ty_le_giam_vip: number;
  tien_giam_vip: number;
  voucher_id: number | null;
  ma_voucher_snapshot: string | null;
  tien_giam_voucher: number;
  tong_giam_gia: number;
  tong_tien: number;
  applied_mode: DiscountAppliedMode;
  voucher_overridden_by_vip: boolean;
}

const toNonNegativeNumber = (value: unknown): number => {
  const num = Number(value ?? 0);
  return Number.isFinite(num) && num > 0 ? num : 0;
};

/** Tính tiền giảm VIP từ tạm tính, làm tròn VND và áp trần `giam_toi_da_moi_don` nếu có. */
export const calculateVipDiscountAmount = (
  subtotal: number,
  tier?: VipTierDiscountInput | null,
): { rate: number; amount: number } => {
  const safeSubtotal = Math.max(0, Math.round(toNonNegativeNumber(subtotal)));
  if (!tier || safeSubtotal <= 0) {
    return { rate: 0, amount: 0 };
  }

  const rate = Math.min(100, toNonNegativeNumber(tier.ty_le_giam_gia));
  if (rate <= 0) {
    return { rate: 0, amount: 0 };
  }

  let discount = Math.round((safeSubtotal * rate) / 100);
  const cap =
    tier.giam_toi_da_moi_don !== null && tier.giam_toi_da_moi_don !== undefined
      ? Math.round(toNonNegativeNumber(tier.giam_toi_da_moi_don))
      : null;

  if (cap !== null && cap >= 0) {
    discount = Math.min(discount, cap);
  }

  discount = Math.max(0, Math.min(safeSubtotal, discount));
  return { rate, amount: discount };
};

/** Tính tiền giảm Voucher trên giá trị cơ sở `baseAmount`, làm tròn VND và không vượt `baseAmount`. */
export const calculateVoucherDiscountAmount = (
  baseAmount: number,
  voucher?: VoucherDiscountInput | null,
): number => {
  const safeBase = Math.max(0, Math.round(toNonNegativeNumber(baseAmount)));
  if (!voucher || safeBase <= 0) {
    return 0;
  }

  const value = toNonNegativeNumber(voucher.gia_tri_giam);
  if (value <= 0) {
    return 0;
  }

  let discount = 0;
  if (voucher.loai_giam_gia === 'PERCENT') {
    const rate = Math.min(100, value);
    discount = Math.round((safeBase * rate) / 100);
    const cap =
      voucher.giam_toi_da !== null && voucher.giam_toi_da !== undefined
        ? Math.round(toNonNegativeNumber(voucher.giam_toi_da))
        : null;
    if (cap !== null && cap >= 0) {
      discount = Math.min(discount, cap);
    }
  } else {
    discount = Math.round(value);
  }

  return Math.max(0, Math.min(safeBase, discount));
};

/**
 * Tính tổng hợp giảm giá VIP & Voucher theo quy tắc đã duyệt:
 * - Nếu `cho_phep_dung_chung_vip = true`: tính nối tiếp (giảm VIP trên `tam_tinh` trước -> giảm Voucher trên phần còn lại).
 * - Nếu `cho_phep_dung_chung_vip = false`: tự động chọn phương án giảm nhiều tiền hơn cho khách.
 */
export const calculateBookingDiscountBreakdown = (params: {
  subtotal: number;
  vipTier?: VipTierDiscountInput | null;
  voucher?: VoucherDiscountInput | null;
}): BookingDiscountBreakdown => {
  const subtotal = Math.max(
    0,
    Math.round(toNonNegativeNumber(params.subtotal)),
  );
  const vipTier = params.vipTier ?? null;
  const voucher = params.voucher ?? null;
  const vipCalc = calculateVipDiscountAmount(subtotal, vipTier);

  if (!voucher) {
    const appliedVip = vipCalc.amount > 0;
    return {
      tam_tinh: subtotal,
      hang_vip_id: vipTier?.id ?? null,
      ten_hang_vip_snapshot: vipTier?.ten_hang ?? null,
      ty_le_giam_vip: appliedVip ? vipCalc.rate : 0,
      tien_giam_vip: vipCalc.amount,
      voucher_id: null,
      ma_voucher_snapshot: null,
      tien_giam_voucher: 0,
      tong_giam_gia: vipCalc.amount,
      tong_tien: Math.max(0, subtotal - vipCalc.amount),
      applied_mode: appliedVip ? 'VIP_ONLY' : 'NONE',
      voucher_overridden_by_vip: false,
    };
  }

  if (voucher.cho_phep_dung_chung_vip) {
    const remainingAfterVip = Math.max(0, subtotal - vipCalc.amount);
    const voucherAmount = calculateVoucherDiscountAmount(
      remainingAfterVip,
      voucher,
    );
    const totalDiscount = Math.min(subtotal, vipCalc.amount + voucherAmount);
    const appliedVip = vipCalc.amount > 0;
    const appliedVoucher = voucherAmount > 0;

    return {
      tam_tinh: subtotal,
      hang_vip_id: vipTier?.id ?? null,
      ten_hang_vip_snapshot: vipTier?.ten_hang ?? null,
      ty_le_giam_vip: appliedVip ? vipCalc.rate : 0,
      tien_giam_vip: vipCalc.amount,
      voucher_id: appliedVoucher ? voucher.id : null,
      ma_voucher_snapshot: appliedVoucher ? voucher.ma_voucher : null,
      tien_giam_voucher: voucherAmount,
      tong_giam_gia: totalDiscount,
      tong_tien: Math.max(0, subtotal - totalDiscount),
      applied_mode:
        appliedVip && appliedVoucher
          ? 'COMBINED'
          : appliedVoucher
            ? 'VOUCHER_ONLY'
            : appliedVip
              ? 'VIP_ONLY'
              : 'NONE',
      voucher_overridden_by_vip: false,
    };
  }

  const voucherOnFullSubtotal = calculateVoucherDiscountAmount(
    subtotal,
    voucher,
  );
  if (voucherOnFullSubtotal >= vipCalc.amount && voucherOnFullSubtotal > 0) {
    return {
      tam_tinh: subtotal,
      hang_vip_id: vipTier?.id ?? null,
      ten_hang_vip_snapshot: vipTier?.ten_hang ?? null,
      ty_le_giam_vip: 0,
      tien_giam_vip: 0,
      voucher_id: voucher.id,
      ma_voucher_snapshot: voucher.ma_voucher,
      tien_giam_voucher: voucherOnFullSubtotal,
      tong_giam_gia: voucherOnFullSubtotal,
      tong_tien: Math.max(0, subtotal - voucherOnFullSubtotal),
      applied_mode: 'VOUCHER_ONLY',
      voucher_overridden_by_vip: false,
    };
  }

  return {
    tam_tinh: subtotal,
    hang_vip_id: vipTier?.id ?? null,
    ten_hang_vip_snapshot: vipTier?.ten_hang ?? null,
    ty_le_giam_vip: vipCalc.amount > 0 ? vipCalc.rate : 0,
    tien_giam_vip: vipCalc.amount,
    voucher_id: null,
    ma_voucher_snapshot: null,
    tien_giam_voucher: 0,
    tong_giam_gia: vipCalc.amount,
    tong_tien: Math.max(0, subtotal - vipCalc.amount),
    applied_mode: vipCalc.amount > 0 ? 'VIP_ONLY' : 'NONE',
    voucher_overridden_by_vip: vipCalc.amount > voucherOnFullSubtotal,
  };
};
