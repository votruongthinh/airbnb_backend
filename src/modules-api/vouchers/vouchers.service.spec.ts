jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import { BadRequestException } from '@nestjs/common';
import { VouchersService } from './vouchers.service';

describe('VouchersService', () => {
  const vipServiceMock = {
    getActiveVipDiscountForUser: jest.fn(),
  };
  const notificationsMock = {
    create: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('claimVoucher: hai lần lưu đồng thời trùng khóa (P2002) trả 400 thay vì lỗi 500', async () => {
    const prismaMock = {
      voucher: {
        findFirst: jest.fn().mockResolvedValue({
          id: 5,
          trang_thai: 'ACTIVE',
          ngay_bat_dau: new Date(Date.now() - 86_400_000),
          ngay_ket_thuc: new Date(Date.now() + 86_400_000),
          kieu_phan_phoi: 'PUBLIC',
          doi_tuong_ap_dung: 'ALL_USERS',
          so_luong_phat_hanh: null,
          so_luong_da_dung: 0,
          gioi_han_moi_khach: 1,
          so_ngay_hieu_luc_sau_nhan: null,
        }),
      },
      voucherKhachHang: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest
          .fn()
          .mockRejectedValue(
            Object.assign(new Error('dup'), { code: 'P2002' }),
          ),
      },
    };
    const service = new VouchersService(
      prismaMock as never,
      vipServiceMock as never,
      notificationsMock as never,
    );

    await expect(
      service.claimVoucher(7, { ma_voucher: 'STAYLY10' } as never),
    ).rejects.toThrow('Bạn đã lưu mã giảm giá này trong ví rồi');
  });

  it('chặn sử dụng khi atomic UPDATE trả về 0 dòng (race condition hết lượt voucher)', async () => {
    const txMock = {
      voucher: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({ id: 5 })
          .mockResolvedValueOnce({
            id: 5,
            ma_voucher: 'STAYLY10',
            ten_voucher: 'Giảm 10%',
            loai_giam_gia: 'PERCENT',
            gia_tri_giam: 10,
            giam_toi_da: 300_000,
            don_toi_thieu: 1_000_000,
            so_luong_phat_hanh: 10,
            so_luong_da_dung: 9,
            gioi_han_moi_khach: 2,
            kieu_phan_phoi: 'PUBLIC',
            doi_tuong_ap_dung: 'ALL_USERS',
            pham_vi_ap_dung: 'ALL',
            cho_phep_dung_chung_vip: true,
            ngay_bat_dau: new Date('2026-01-01T00:00:00Z'),
            ngay_ket_thuc: new Date('2027-01-01T00:00:00Z'),
            so_ngay_hieu_luc_sau_nhan: null,
            trang_thai: 'ACTIVE',
            isDeleted: false,
            HangVip: null,
            Phong: null,
            LoaiHinhKinhDoanh: null,
            ViTri: null,
          }),
      },
      voucherKhachHang: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 5 }]),
      $executeRaw: jest.fn().mockResolvedValue(0),
    };

    const service = new VouchersService(
      txMock as never,
      vipServiceMock as never,
      notificationsMock as never,
    );

    await expect(
      service.reserveVoucherForCheckoutTx(txMock as never, {
        userId: 7,
        room: { id: 1, loai_hinh_id: 2, vi_tri_Id: 3 },
        subtotal: 2_000_000,
        vipTier: null,
        voucherCode: 'STAYLY10',
        now: new Date('2026-11-23T10:00:00Z'),
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('từ chối Voucher VIP_ONLY nếu hạng VIP hiện tại thấp hơn hạng tối thiểu', async () => {
    const txMock = {
      voucher: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({ id: 6 })
          .mockResolvedValueOnce({
            id: 6,
            ma_voucher: 'VIPGOLD200K',
            ten_voucher: 'VIP Vàng trở lên',
            loai_giam_gia: 'FIXED_AMOUNT',
            gia_tri_giam: 200_000,
            giam_toi_da: null,
            don_toi_thieu: 1_000_000,
            so_luong_phat_hanh: 100,
            so_luong_da_dung: 0,
            gioi_han_moi_khach: 1,
            kieu_phan_phoi: 'PUBLIC',
            doi_tuong_ap_dung: 'VIP_ONLY',
            pham_vi_ap_dung: 'ALL',
            cho_phep_dung_chung_vip: true,
            ngay_bat_dau: new Date('2026-01-01T00:00:00Z'),
            ngay_ket_thuc: new Date('2027-01-01T00:00:00Z'),
            so_ngay_hieu_luc_sau_nhan: null,
            trang_thai: 'ACTIVE',
            isDeleted: false,
            HangVip: {
              id: 3,
              ma_hang: 'GOLD',
              ten_hang: 'Vàng',
              thu_tu_cap: 3,
            },
            Phong: null,
            LoaiHinhKinhDoanh: null,
            ViTri: null,
          }),
      },
      voucherKhachHang: {
        findFirst: jest.fn().mockResolvedValue(null),
        count: jest.fn().mockResolvedValue(0),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 6 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    };

    const service = new VouchersService(
      txMock as never,
      vipServiceMock as never,
      notificationsMock as never,
    );

    await expect(
      service.reserveVoucherForCheckoutTx(txMock as never, {
        userId: 7,
        room: { id: 1, loai_hinh_id: 2, vi_tri_Id: 3 },
        subtotal: 2_500_000,
        vipTier: {
          id: 2,
          ma_hang: 'SILVER',
          ten_hang: 'Bạc',
          thu_tu_cap: 2,
          ty_le_giam_gia: 3,
          giam_toi_da_moi_don: 300_000,
        },
        voucherCode: 'VIPGOLD200K',
        now: new Date('2026-11-23T10:00:00Z'),
      }),
    ).rejects.toThrow('chỉ áp dụng từ hạng Vàng trở lên');
  });

  it('hoàn voucher khi hủy đơn confirmed với tỷ lệ hoàn > 0%, không hoàn khi tỷ lệ hoàn = 0%', async () => {
    const txMock = {
      voucherKhachHang: {
        findFirst: jest.fn().mockResolvedValue({
          id: 77,
          voucher_id: 5,
          ngay_het_han: new Date('2027-01-01T00:00:00Z'),
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $executeRaw: jest.fn().mockResolvedValue(1),
    };

    const service = new VouchersService(
      txMock as never,
      vipServiceMock as never,
      notificationsMock as never,
    );

    const noRefund = await service.handleVoucherOnConfirmedBookingCancelTx(
      txMock as never,
      {
        bookingId: 100,
        refundRate: 0,
        now: new Date('2026-11-23T10:00:00Z'),
      },
    );
    expect(noRefund).toBe(false);
    expect(txMock.voucherKhachHang.updateMany).not.toHaveBeenCalled();

    const refunded = await service.handleVoucherOnConfirmedBookingCancelTx(
      txMock as never,
      {
        bookingId: 100,
        refundRate: 50,
        now: new Date('2026-11-23T10:00:00Z'),
      },
    );
    expect(refunded).toBe(true);
    expect(txMock.voucherKhachHang.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          trang_thai: 'AVAILABLE',
          dat_phong_id: null,
        }),
      }),
    );
    expect(txMock.$executeRaw).toHaveBeenCalledTimes(1);
  });
});
