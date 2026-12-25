import {
  calculateBookingDiscountBreakdown,
  calculateVipDiscountAmount,
  calculateVoucherDiscountAmount,
  type VipTierDiscountInput,
  type VoucherDiscountInput,
} from './discount-pricing.helper';

describe('discount-pricing.helper', () => {
  const goldTier: VipTierDiscountInput = {
    id: 3,
    ma_hang: 'GOLD',
    ten_hang: 'Vàng',
    thu_tu_cap: 3,
    ty_le_giam_gia: 5,
    giam_toi_da_moi_don: 500_000,
  };

  const diamondTier: VipTierDiscountInput = {
    id: 5,
    ma_hang: 'DIAMOND',
    ten_hang: 'Diamond',
    thu_tu_cap: 5,
    ty_le_giam_gia: 12,
    giam_toi_da_moi_don: 1_500_000,
  };

  it('tính đúng giảm giá VIP theo % và áp trần giam_toi_da_moi_don', () => {
    expect(calculateVipDiscountAmount(2_000_000, goldTier)).toEqual({
      rate: 5,
      amount: 100_000,
    });
    expect(calculateVipDiscountAmount(20_000_000, goldTier)).toEqual({
      rate: 5,
      amount: 500_000,
    });
  });

  it('tính đúng giảm giá Voucher PERCENT có trần và FIXED_AMOUNT không vượt giá gốc', () => {
    const percentVoucher: VoucherDiscountInput = {
      id: 1,
      ma_voucher: 'STAYLY10',
      loai_giam_gia: 'PERCENT',
      gia_tri_giam: 10,
      giam_toi_da: 300_000,
      cho_phep_dung_chung_vip: true,
    };
    const fixedVoucher: VoucherDiscountInput = {
      id: 2,
      ma_voucher: 'FLAT500',
      loai_giam_gia: 'FIXED_AMOUNT',
      gia_tri_giam: 500_000,
      giam_toi_da: null,
      cho_phep_dung_chung_vip: true,
    };

    expect(calculateVoucherDiscountAmount(2_000_000, percentVoucher)).toBe(
      200_000,
    );
    expect(calculateVoucherDiscountAmount(5_000_000, percentVoucher)).toBe(
      300_000,
    );
    expect(calculateVoucherDiscountAmount(300_000, fixedVoucher)).toBe(300_000);
  });

  it('tính nối tiếp khi cho_phep_dung_chung_vip = true (trừ VIP trước, trừ Voucher trên phần còn lại)', () => {
    const voucher: VoucherDiscountInput = {
      id: 10,
      ma_voucher: 'STAYLY10',
      loai_giam_gia: 'PERCENT',
      gia_tri_giam: 10,
      giam_toi_da: 300_000,
      cho_phep_dung_chung_vip: true,
    };

    // subtotal = 2.000.000 -> VIP 5% = 100.000 -> còn 1.900.000 -> Voucher 10% = 190.000 -> tổng giảm = 290.000 -> còn 1.710.000
    const result = calculateBookingDiscountBreakdown({
      subtotal: 2_000_000,
      vipTier: goldTier,
      voucher,
    });

    expect(result.tam_tinh).toBe(2_000_000);
    expect(result.tien_giam_vip).toBe(100_000);
    expect(result.tien_giam_voucher).toBe(190_000);
    expect(result.tong_giam_gia).toBe(290_000);
    expect(result.tong_tien).toBe(1_710_000);
    expect(result.applied_mode).toBe('COMBINED');
    expect(result.voucher_overridden_by_vip).toBe(false);
  });

  it('tự chọn ưu đãi cao hơn khi cho_phep_dung_chung_vip = false', () => {
    const smallVoucher: VoucherDiscountInput = {
      id: 11,
      ma_voucher: 'SMALL100K',
      loai_giam_gia: 'FIXED_AMOUNT',
      gia_tri_giam: 100_000,
      giam_toi_da: null,
      cho_phep_dung_chung_vip: false,
    };
    const bigVoucher: VoucherDiscountInput = {
      id: 12,
      ma_voucher: 'BIG500K',
      loai_giam_gia: 'FIXED_AMOUNT',
      gia_tri_giam: 500_000,
      giam_toi_da: null,
      cho_phep_dung_chung_vip: false,
    };

    // Diamond 12% trên 2.000.000 = 240.000 > 100.000 -> giữ VIP
    const keepVip = calculateBookingDiscountBreakdown({
      subtotal: 2_000_000,
      vipTier: diamondTier,
      voucher: smallVoucher,
    });
    expect(keepVip.applied_mode).toBe('VIP_ONLY');
    expect(keepVip.tien_giam_vip).toBe(240_000);
    expect(keepVip.tien_giam_voucher).toBe(0);
    expect(keepVip.voucher_overridden_by_vip).toBe(true);

    // Big voucher 500.000 > Diamond 240.000 -> chọn Voucher
    const pickVoucher = calculateBookingDiscountBreakdown({
      subtotal: 2_000_000,
      vipTier: diamondTier,
      voucher: bigVoucher,
    });
    expect(pickVoucher.applied_mode).toBe('VOUCHER_ONLY');
    expect(pickVoucher.tien_giam_vip).toBe(0);
    expect(pickVoucher.tien_giam_voucher).toBe(500_000);
    expect(pickVoucher.tong_tien).toBe(1_500_000);
    expect(pickVoucher.voucher_overridden_by_vip).toBe(false);
  });
});
