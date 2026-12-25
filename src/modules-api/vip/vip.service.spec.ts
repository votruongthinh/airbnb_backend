jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import { VipService } from './vip.service';

describe('VipService', () => {
  const notificationsMock = {
    create: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('tự động nâng hạng từ Đồng lên Bạc và cấp voucher AUTO_VIP khi đơn hoàn thành đạt mốc', async () => {
    const bronze = {
      id: 1,
      ma_hang: 'BRONZE',
      ten_hang: 'Đồng',
      thu_tu_cap: 1,
      chi_tieu_toi_thieu: 0,
      so_don_toi_thieu: 0,
      chi_tieu_duy_tri: 0,
      so_don_duy_tri: 0,
      ty_le_giam_gia: 0,
      giam_toi_da_moi_don: null,
      thoi_han_thang: null,
      isDeleted: false,
      trang_thai: 'ACTIVE',
    };
    const silver = {
      id: 2,
      ma_hang: 'SILVER',
      ten_hang: 'Bạc',
      thu_tu_cap: 2,
      chi_tieu_toi_thieu: 5_000_000,
      so_don_toi_thieu: 2,
      chi_tieu_duy_tri: 3_500_000,
      so_don_duy_tri: 1,
      ty_le_giam_gia: 3,
      giam_toi_da_moi_don: 300_000,
      thoi_han_thang: 12,
      isDeleted: false,
      trang_thai: 'ACTIVE',
    };

    const txMock = {
      thanhVienVip: {
        findUnique: jest.fn().mockResolvedValue({
          id: 10,
          ma_nguoi_dung: 99,
          hang_vip_id: 1,
          tong_chi_tieu_xet_hang: 3_000_000,
          tong_chi_tieu_tich_luy: 3_000_000,
          tong_don_hoan_thanh: 1,
          trang_thai: 'ACTIVE',
          HangVip: bronze,
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      hangVip: {
        findFirst: jest.fn().mockResolvedValue(silver),
      },
      lichSuHangVip: {
        create: jest.fn().mockResolvedValue({}),
      },
      voucher: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 3,
            ma_voucher: 'UPGRADE_SILVER',
            ngay_ket_thuc: new Date('2027-12-31T00:00:00Z'),
            so_ngay_hieu_luc_sau_nhan: 60,
          },
        ]),
      },
      voucherKhachHang: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    };

    const service = new VipService(txMock as never, notificationsMock as never);
    const result = await service.recordCompletedBookingSpendTx(txMock as never, {
      userId: 99,
      bookingId: 501,
      paidAmount: 2_500_000,
      now: new Date('2026-11-23T10:00:00Z'),
    });

    expect(result.upgraded).toBe(true);
    expect(result.previousTierName).toBe('Đồng');
    expect(result.newTierName).toBe('Bạc');
    expect(result.grantedVoucherCodes).toEqual(['UPGRADE_SILVER']);
    expect(txMock.thanhVienVip.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hang_vip_id: 2,
          tong_chi_tieu_xet_hang: 5_500_000,
          tong_don_hoan_thanh: 2,
        }),
      }),
    );
    expect(txMock.lichSuHangVip.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          loai_thay_doi: 'UPGRADE',
          dat_phong_id: 501,
        }),
      }),
    );
    expect(txMock.voucherKhachHang.create).toHaveBeenCalledTimes(1);
  });

  it('hạ dần đúng 1 bậc (Platinum -> Vàng) khi hết chu kỳ 12 tháng không đủ điều kiện duy trì', async () => {
    const tiers = [
      { id: 1, ma_hang: 'BRONZE', ten_hang: 'Đồng', thu_tu_cap: 1, chi_tieu_duy_tri: 0, so_don_duy_tri: 0, thoi_han_thang: null },
      { id: 2, ma_hang: 'SILVER', ten_hang: 'Bạc', thu_tu_cap: 2, chi_tieu_duy_tri: 3_500_000, so_don_duy_tri: 1, thoi_han_thang: 12 },
      { id: 3, ma_hang: 'GOLD', ten_hang: 'Vàng', thu_tu_cap: 3, chi_tieu_duy_tri: 10_000_000, so_don_duy_tri: 3, thoi_han_thang: 12 },
      { id: 4, ma_hang: 'PLATINUM', ten_hang: 'Platinum', thu_tu_cap: 4, chi_tieu_duy_tri: 25_000_000, so_don_duy_tri: 5, thoi_han_thang: 12 },
    ];

    const txUpdate = jest.fn().mockResolvedValue({});
    const txHistoryCreate = jest.fn().mockResolvedValue({});
    const prismaMock = {
      thanhVienVip: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 20,
            ma_nguoi_dung: 88,
            hang_vip_id: 4,
            tong_chi_tieu_xet_hang: 4_000_000,
            tong_don_hoan_thanh: 1,
            trang_thai: 'ACTIVE',
            ngay_het_han: new Date('2026-11-20T00:00:00Z'),
            HangVip: tiers[3],
          },
        ]),
      },
      hangVip: {
        findMany: jest.fn().mockResolvedValue(tiers),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          thanhVienVip: { update: txUpdate },
          lichSuHangVip: { create: txHistoryCreate },
        }),
      ),
    };

    const service = new VipService(
      prismaMock as never,
      notificationsMock as never,
    );
    const res = await service.processExpiredMemberships(
      new Date('2026-11-23T00:05:00Z'),
    );

    expect(res).toEqual({ renewed: 0, downgraded: 1 });
    expect(txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hang_vip_id: 3,
          tong_chi_tieu_xet_hang: 0,
          tong_don_hoan_thanh: 0,
        }),
      }),
    );
    expect(txHistoryCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          loai_thay_doi: 'DOWNGRADE',
          hang_vip_cu_id: 4,
          hang_vip_moi_id: 3,
        }),
      }),
    );
  });
});
