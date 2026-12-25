import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/modules-system/prisma/prisma.service';
import { TokenService } from '../src/modules-system/token/token.service';
import { createInMemoryPrisma } from './in-memory-prisma';

describe('Stayly 5-Tier VIP & Voucher E2E Flows', () => {
  let app: INestApplication<App>;
  let prismaMock: ReturnType<typeof createInMemoryPrisma>;
  let tokenService: TokenService;

  let adminToken: string;
  let guestToken: string;
  let hostToken: string;

  beforeEach(async () => {
    prismaMock = createInMemoryPrisma();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
      }),
    );
    await app.init();

    tokenService = moduleFixture.get(TokenService);
    adminToken = tokenService.createAccessToken(1);
    guestToken = tokenService.createAccessToken(2);
    hostToken = tokenService.createAccessToken(3);
  });

  afterEach(async () => {
    await app.close();
  });

  // D3: phòng mới ở trạng thái chờ duyệt; Admin duyệt qua API thật trước khi khách đặt.
  const approveRoom = (roomId: number) =>
    request(app.getHttpServer())
      .patch(`/api/room/admin/approve/${roomId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

  it('Full VIP + Voucher flow: 5 tiers -> claim -> preview -> checkout/confirm -> complete 2 stays -> auto-upgrade to SILVER + welcome voucher -> VIP+Voucher sequential stacking -> early cancel refunds voucher', async () => {
    // 1. Public tiers returns 5 tiers (Đồng -> Bạc -> Vàng -> Platinum -> Diamond)
    const tiersRes = await request(app.getHttpServer())
      .get('/api/vip/tiers')
      .expect(200);
    expect(tiersRes.body.data.items).toHaveLength(5);
    expect(tiersRes.body.data.items.map((t: any) => t.ma_hang)).toEqual([
      'BRONZE',
      'SILVER',
      'GOLD',
      'PLATINUM',
      'DIAMOND',
    ]);

    // 2. Guest initializes at BRONZE (Đồng)
    const myVipRes = await request(app.getHttpServer())
      .get('/api/vip/me')
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(myVipRes.body.data.item.member.HangVip.ma_hang).toBe('BRONZE');
    expect(myVipRes.body.data.item.next_tier.ma_hang).toBe('SILVER');

    // 3. Host creates an approved room at 1,500,000đ/đêm
    const roomRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Stayly Deluxe Suite',
        khach: 4,
        phong_ngu: 2,
        giuong: 2,
        phong_tam: 2,
        mo_ta: 'Phòng sang trọng dùng kiểm thử VIP & Voucher',
        gia_tien: 1500000,
        may_giat: true,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: true,
        do_xe: true,
        ho_boi: true,
        cho_phep_thu_cung: false,
        so_thu_cung_toi_da: 0,
        id_vi_tri: 1,
        loai_hinh_id: 2,
      })
      .expect(201);
    const roomId = roomRes.body.data.id;
    await approveRoom(roomId);

    // 4. Admin creates a public stackable voucher (STAYLY10: 10% max 500k, min 1M) & an AUTO_VIP Silver welcome voucher
    const now = new Date();
    const startIso = new Date(now.getTime() - 86400000).toISOString();
    const endIso = new Date(now.getTime() + 60 * 86400000).toISOString();

    const createPublicVoucherRes = await request(app.getHttpServer())
      .post('/api/vouchers/admin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        ma_voucher: 'STAYLY10',
        ten_voucher: 'Giảm 10% toàn sàn',
        loai_giam_gia: 'PERCENT',
        gia_tri_giam: 10,
        giam_toi_da: 500000,
        don_toi_thieu: 1000000,
        kieu_phan_phoi: 'PUBLIC',
        pham_vi_ap_dung: 'ALL',
        doi_tuong_ap_dung: 'ALL_USERS',
        so_luong_phat_hanh: 100,
        gioi_han_moi_khach: 2,
        cho_phep_dung_chung_vip: true,
        ngay_bat_dau: startIso,
        ngay_ket_thuc: endIso,
      })
      .expect(201);
    const publicVoucherId = createPublicVoucherRes.body.data.item.id;

    await request(app.getHttpServer())
      .post('/api/vouchers/admin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        ma_voucher: 'UPGRADE_SILVER',
        ten_voucher: 'Quà thăng hạng Bạc',
        loai_giam_gia: 'FIXED_AMOUNT',
        gia_tri_giam: 200000,
        don_toi_thieu: 1000000,
        kieu_phan_phoi: 'AUTO_VIP',
        pham_vi_ap_dung: 'ALL',
        doi_tuong_ap_dung: 'VIP_ONLY',
        hang_vip_toi_thieu_id: 2,
        so_luong_phat_hanh: 100,
        gioi_han_moi_khach: 1,
        cho_phep_dung_chung_vip: true,
        so_ngay_hieu_luc_sau_nhan: 30,
        ngay_bat_dau: startIso,
        ngay_ket_thuc: endIso,
      })
      .expect(201);

    // 5. Guest claims STAYLY10
    const claimRes = await request(app.getHttpServer())
      .post('/api/vouchers/claim')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ voucher_id: publicVoucherId })
      .expect(201);
    expect(claimRes.body.data.item.trang_thai).toBe('AVAILABLE');

    // 6. Guest previews Stay 1 (2 nights = 3,000,000đ) with STAYLY10 -> 10% = 300,000đ -> final 2,700,000đ
    const dayMs = 24 * 60 * 60 * 1000;
    const stay1In = new Date(now.getTime() + 60_000).toISOString();
    const stay1Out = new Date(now.getTime() + 60_000 + 2 * dayMs).toISOString();
    const preview1 = await request(app.getHttpServer())
      .post('/api/vouchers/preview')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: stay1In,
        ngay_di: stay1Out,
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 0,
        voucher_code: 'STAYLY10',
      })
      .expect(201);
    expect(preview1.body.data.item).toMatchObject({
      tam_tinh: 3000000,
      tien_giam_vip: 0,
      tien_giam_voucher: 300000,
      tong_giam_gia: 300000,
      tong_tien: 2700000,
    });

    // 7. Checkout Stay 1 with STAYLY10 -> confirm -> Host check-in -> Host check-out (completed)
    const co1 = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: stay1In,
        ngay_di: stay1Out,
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 0,
        voucher_code: 'STAYLY10',
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);
    const b1Id = co1.body.data.item.booking.id;
    const p1Id = co1.body.data.item.payment.id;
    expect(co1.body.data.item.booking.tam_tinh).toBe(3000000);
    expect(co1.body.data.item.booking.tien_giam_voucher).toBe(300000);
    expect(co1.body.data.item.booking.tong_tien).toBe(2700000);
    expect(co1.body.data.item.booking.ma_voucher_snapshot).toBe('STAYLY10');

    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${b1Id}/confirm`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentId: p1Id, paymentMethod: 'MOCK_WALLET' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-in/${b1Id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-out/${b1Id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);

    // After Stay 1 (2.7M, 1 order) -> still BRONZE
    const vipAfter1 = await request(app.getHttpServer())
      .get('/api/vip/me')
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(vipAfter1.body.data.item.member.HangVip.ma_hang).toBe('BRONZE');
    expect(vipAfter1.body.data.item.member.tong_chi_tieu_xet_hang).toBe(2700000);
    expect(vipAfter1.body.data.item.member.tong_don_hoan_thanh).toBe(1);

    // 8. Stay 2 (2 nights = 3,000,000đ, no voucher) -> confirm -> check-in -> check-out
    // Cumulative = 5,700,000đ (>= 5M) & 2 completed orders (>= 2) -> AUTO UPGRADE TO SILVER + grant UPGRADE_SILVER!
    const stay2In = new Date(now.getTime() + 120_000).toISOString();
    const stay2Out = new Date(now.getTime() + 120_000 + 2 * dayMs).toISOString();
    const co2 = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: stay2In,
        ngay_di: stay2Out,
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 0,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);
    const b2Id = co2.body.data.item.booking.id;
    const p2Id = co2.body.data.item.payment.id;

    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${b2Id}/confirm`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentId: p2Id, paymentMethod: 'MOCK_WALLET' })
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-in/${b2Id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-out/${b2Id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);

    const vipAfter2 = await request(app.getHttpServer())
      .get('/api/vip/me')
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(vipAfter2.body.data.item.member.HangVip.ma_hang).toBe('SILVER');
    expect(vipAfter2.body.data.item.member.tong_chi_tieu_xet_hang).toBe(5700000);
    expect(vipAfter2.body.data.item.member.tong_don_hoan_thanh).toBe(2);

    // Guest wallet now contains UPGRADE_SILVER as AVAILABLE
    const myWallet = await request(app.getHttpServer())
      .get('/api/vouchers/my')
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    const silverGift = myWallet.body.data.items.find(
      (i: any) => i.Voucher.ma_voucher === 'UPGRADE_SILVER',
    );
    expect(silverGift).toBeDefined();
    expect(silverGift.trang_thai).toBe('AVAILABLE');

    // 9. Stay 3 (2 nights = 3,000,000đ) using UPGRADE_SILVER (stackable FIXED 200k) with SILVER VIP (3% = 90k):
    // Sequential stacking: VIP 90k + Voucher 200k = 290k -> final 2,710,000đ
    const stay3In = new Date(now.getTime() + 20 * dayMs).toISOString();
    const stay3Out = new Date(now.getTime() + 22 * dayMs).toISOString();
    const co3 = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: stay3In,
        ngay_di: stay3Out,
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 0,
        voucher_khach_hang_id: silverGift.id,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);
    const b3Id = co3.body.data.item.booking.id;
    const p3Id = co3.body.data.item.payment.id;
    expect(co3.body.data.item.booking.tam_tinh).toBe(3000000);
    expect(co3.body.data.item.booking.ten_hang_vip_snapshot).toBe('Bạc');
    expect(co3.body.data.item.booking.tien_giam_vip).toBe(90000);
    expect(co3.body.data.item.booking.ma_voucher_snapshot).toBe('UPGRADE_SILVER');
    expect(co3.body.data.item.booking.tien_giam_voucher).toBe(200000);
    expect(co3.body.data.item.booking.tong_giam_gia).toBe(290000);
    expect(co3.body.data.item.booking.tong_tien).toBe(2710000);

    // Confirm Stay 3 -> early cancel (>= 7 days before Dec 20) -> 100% refund AND UPGRADE_SILVER refunded back to AVAILABLE!
    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${b3Id}/confirm`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentId: p3Id, paymentMethod: 'MOCK_WALLET' })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/bookings/${b3Id}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ ly_do_huy: 'Hủy sớm để kiểm thử hoàn voucher' })
      .expect(200);

    const walletAfterCancel = await request(app.getHttpServer())
      .get('/api/vouchers/my')
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    const refundedGift = walletAfterCancel.body.data.items.find(
      (i: any) => i.id === silverGift.id,
    );
    expect(refundedGift.trang_thai).toBe('AVAILABLE');
  });
});
