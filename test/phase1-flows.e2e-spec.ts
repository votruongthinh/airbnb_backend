import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

// Ngày lưu trú tính từ hôm nay + 30 ngày (UTC) để test không thành "ngày quá khứ" theo thời gian.
const stayBase = new Date();
stayBase.setUTCHours(0, 0, 0, 0);
stayBase.setUTCDate(stayBase.getUTCDate() + 30);
const stayDate = (offsetDays: number, hourUtc = 7): string =>
  new Date(
    stayBase.getTime() + offsetDays * 86_400_000 + hourUtc * 3_600_000,
  ).toISOString();
const stayDay = (offsetDays: number): string =>
  stayDate(offsetDays, 0).slice(0, 10);

import { AppModule } from '../src/app.module';
import { BookingExpiryCronService } from '../src/modules-api/bookings/booking-expiry.cron';
import { PrismaService } from '../src/modules-system/prisma/prisma.service';
import { TokenService } from '../src/modules-system/token/token.service';
import { createInMemoryPrisma } from './in-memory-prisma';

describe('Stayly Phase 1 E2E Flows (Pet Policy, Child Ages, Checkout/Confirm & Host Registration)', () => {
  let app: INestApplication<App>;
  let prismaMock: ReturnType<typeof createInMemoryPrisma>;
  let tokenService: TokenService;

  let adminToken: string;
  let guestToken: string;
  let hostToken: string;
  let applicantToken: string;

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
    applicantToken = tokenService.createAccessToken(4);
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

  it('Flow 1: Pet policy Room creation -> filter -> checkout with child ages & pets -> confirm -> serialize detail -> block paid cancel', async () => {
    const createAllowedRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Villa Pet Garden',
        khach: 4,
        phong_ngu: 2,
        giuong: 2,
        phong_tam: 2,
        mo_ta: 'Villa có sân vườn cho thú cưng',
        gia_tien: 1200000,
        may_giat: true,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: true,
        do_xe: true,
        ho_boi: false,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 2,
        id_vi_tri: 1,
        loai_hinh_id: 2,
      })
      .expect(201);

    const petRoom = createAllowedRes.body.data;
    expect(petRoom.trang_thai).toBe('pending');
    await approveRoom(petRoom.id);
    expect(petRoom.cho_phep_thu_cung).toBe(true);
    expect(petRoom.so_thu_cung_toi_da).toBe(2);

    const createNoPetRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Studio Cấm Thú Cưng',
        khach: 4,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        mo_ta: 'Không nhận thú cưng',
        gia_tien: 600000,
        may_giat: false,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: false,
        do_xe: false,
        ho_boi: false,
        cho_phep_thu_cung: false,
        so_thu_cung_toi_da: 0,
        id_vi_tri: 1,
        loai_hinh_id: 1,
      })
      .expect(201);

    const noPetRoom = createNoPetRes.body.data;
    await approveRoom(noPetRoom.id);

    // Invalid room pet invariant rejected
    await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Invalid Pet Policy Room',
        khach: 2,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        mo_ta: 'Sai chính sách thú cưng',
        gia_tien: 500000,
        may_giat: false,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: false,
        do_xe: false,
        ho_boi: false,
        cho_phep_thu_cung: false,
        so_thu_cung_toi_da: 2,
        id_vi_tri: 1,
        loai_hinh_id: 1,
      })
      .expect(400);

    // Public pet filter returns only petRoom
    const filterRes = await request(app.getHttpServer())
      .get('/api/room?cho_phep_thu_cung=true')
      .expect(200);
    expect(filterRes.body.data.items).toHaveLength(1);
    expect(filterRes.body.data.items[0].id).toBe(petRoom.id);

    const checkIn = stayDate(0);
    const checkOut = stayDate(2, 5);

    // Reject pet on non-pet room
    await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: noPetRoom.id,
        ngay_den: checkIn,
        ngay_di: checkOut,
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 1,
      })
      .expect(400);

    // Reject exceeding max pets
    await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: petRoom.id,
        ngay_den: checkIn,
        ngay_di: checkOut,
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 3,
      })
      .expect(400);

    // Reject malformed child ages ([""] / [false] / [null]) — must NOT coerce to [0]
    for (const badAges of [[''], [null], [false]]) {
      await request(app.getHttpServer())
        .post('/api/payments/checkout')
        .set('Authorization', `Bearer ${guestToken}`)
        .send({
          ma_phong: petRoom.id,
          ngay_den: checkIn,
          ngay_di: checkOut,
          so_nguoi_lon: 2,
          so_tre_em: 1,
          do_tuoi_tre_em: badAges,
          so_thu_cung: 1,
        })
        .expect(400);
    }

    // Valid checkout with adults, child ages (0 & 11), and 1 pet
    const checkoutRes = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: petRoom.id,
        ngay_den: checkIn,
        ngay_di: checkOut,
        so_nguoi_lon: 2,
        so_tre_em: 2,
        do_tuoi_tre_em: [0, 11],
        so_thu_cung: 1,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);

    const checkoutItem = checkoutRes.body.data.item;
    const bookingId = checkoutItem.booking.id;
    const paymentId = checkoutItem.payment.id;
    expect(checkoutItem.booking.so_nguoi_lon).toBe(2);
    expect(checkoutItem.booking.so_tre_em).toBe(2);
    expect(checkoutItem.booking.do_tuoi_tre_em).toEqual([0, 11]);
    expect(checkoutItem.booking.so_thu_cung).toBe(1);
    expect(checkoutItem.booking.so_luong_khach).toBe(4);
    expect(checkoutItem.booking.tong_tien).toBe(2400000);

    // Confirm mock payment
    const confirmRes = await request(app.getHttpServer())
      .post(`/api/payments/bookings/${bookingId}/confirm`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentId, paymentMethod: 'MOCK_BANK' })
      .expect(201);

    expect(confirmRes.body.data.item.booking.trang_thai).toBe('confirmed');
    expect(confirmRes.body.data.item.payment.trang_thai).toBe('PAID');

    // Guest detail + my-bookings + Host detail all serialize breakdown consistently
    const guestDetailRes = await request(app.getHttpServer())
      .get(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(guestDetailRes.body.data.item).toMatchObject({
      id: bookingId,
      so_nguoi_lon: 2,
      so_tre_em: 2,
      do_tuoi_tre_em: [0, 11],
      so_thu_cung: 1,
      trang_thai: 'confirmed',
    });

    const hostDetailRes = await request(app.getHttpServer())
      .get(`/api/bookings/host/${bookingId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    expect(hostDetailRes.body.data.item).toMatchObject({
      id: bookingId,
      so_nguoi_lon: 2,
      so_tre_em: 2,
      do_tuoi_tre_em: [0, 11],
      so_thu_cung: 1,
    });

    // Confirmed PAID booking supports refund-preview & cancel with HoanTien (100% since >7 days before check-in)
    const previewRes = await request(app.getHttpServer())
      .get(`/api/bookings/${bookingId}/refund-preview`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(previewRes.body.data.item).toMatchObject({
      booking_id: bookingId,
      can_cancel: true,
      requires_refund: true,
      ty_le_hoan: 100,
      so_tien_goc: 2400000,
      so_tien_hoan: 2400000,
    });

    const cancelConfirmedRes = await request(app.getHttpServer())
      .delete(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ ly_do_huy: 'Khách thay đổi lịch trình' })
      .expect(200);
    expect(cancelConfirmedRes.body.data.item.trang_thai).toBe('cancelled');
    expect(cancelConfirmedRes.body.data.refund).toMatchObject({
      dat_phong_id: bookingId,
      ty_le_hoan: 100,
      so_tien_hoan: 2400000,
      trang_thai: 'PENDING',
    });

    // Host analytics reflects net revenue = PAID (2,400,000) - HoanTien PENDING (2,400,000) = 0
    const analyticsAfterRefund = await request(app.getHttpServer())
      .get('/api/bookings/host/analytics')
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    expect(analyticsAfterRefund.body.data.item.summary).toMatchObject({
      grossRevenue: 2400000,
      totalRefunded: 2400000,
      netRevenue: 0,
      totalRevenue: 0,
    });
  });

  it('Flow 2: Host registration -> approve -> create room -> block revoke on active booking -> clean revoke -> re-apply', async () => {
    // 1. User submits host request
    const applyRes = await request(app.getHttpServer())
      .post('/api/host')
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({
        cccd: '079099001234',
        so_dien_thoai: '0988777666',
        ly_do_dang_ky: 'Cho thuê biệt thự nghỉ dưỡng tại Đà Lạt',
      })
      .expect(201);

    const requestId = applyRes.body.data.item.id;
    expect(applyRes.body.data.item.trang_thai).toBe('pending');

    // Duplicate pending request blocked
    await request(app.getHttpServer())
      .post('/api/host')
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({
        cccd: '079099001234',
        so_dien_thoai: '0988777666',
        ly_do_dang_ky: 'Gửi trùng lặp',
      })
      .expect(400);

    // 2. Admin approves host request -> user becomes roleId=3
    await request(app.getHttpServer())
      .patch(`/api/host/approve/${requestId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    // 3. New host creates a room
    const roomRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({
        ten_phong: 'Homestay Mới Duyệt',
        khach: 3,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        mo_ta: 'Homestay của chủ nhà mới',
        gia_tien: 700000,
        may_giat: true,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: true,
        do_xe: false,
        ho_boi: false,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 1,
        id_vi_tri: 1,
        loai_hinh_id: 1,
      })
      .expect(201);
    const createdRoomId = roomRes.body.data.id;
    await approveRoom(createdRoomId);

    // 4. Guest creates active pending checkout hold on that room
    const holdRes = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: createdRoomId,
        ngay_den: stayDate(5),
        ngay_di: stayDate(7, 5),
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 1,
      })
      .expect(201);
    const holdBookingId = holdRes.body.data.item.booking.id;

    // 5. Admin cannot revoke while active booking hold exists
    await request(app.getHttpServer())
      .patch('/api/host/revoke/4')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ghi_chu_admin: 'Kiểm tra thu hồi khi còn đơn' })
      .expect(400);

    // Blank reason rejected by RevokeHostDto
    await request(app.getHttpServer())
      .patch('/api/host/revoke/4')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ghi_chu_admin: '   ' })
      .expect(400);

    // 6. Guest cancels unpaid booking -> room has no active holds
    await request(app.getHttpServer())
      .delete(`/api/bookings/${holdBookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);

    // 7. Admin revokes host cleanly -> roleId=2, request='revoked', room='rejected'
    const revokeRes = await request(app.getHttpServer())
      .patch('/api/host/revoke/4')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ ghi_chu_admin: 'Thu hồi quyền theo yêu cầu kiểm tra' })
      .expect(200);
    expect(revokeRes.body.data.item.roleId).toBe(2);

    const loweredRoom = prismaMock.db.phong.find((r) => r.id === createdRoomId);
    expect(loweredRoom.trang_thai).toBe('rejected');

    // Former host cannot create room anymore
    await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({
        ten_phong: 'Blocked After Revoke',
        khach: 2,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        mo_ta: 'Không thể tạo',
        gia_tien: 500000,
        may_giat: false,
        ban_la: false,
        ti_vi: false,
        dieu_hoa: false,
        wifi: true,
        bep: false,
        do_xe: false,
        ho_boi: false,
        id_vi_tri: 1,
        loai_hinh_id: 1,
      })
      .expect(403);

    // 8. Former host can re-apply and newest request appears first
    const reapplyRes = await request(app.getHttpServer())
      .post('/api/host')
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({
        cccd: '079099001234',
        so_dien_thoai: '0988777666',
        ly_do_dang_ky: 'Đăng ký lại sau khi hoàn tất nghĩa vụ',
      })
      .expect(201);
    expect(reapplyRes.body.data.item.trang_thai).toBe('pending');

    const myRequestsRes = await request(app.getHttpServer())
      .get('/api/host/my-requests')
      .set('Authorization', `Bearer ${applicantToken}`)
      .expect(200);
    expect(myRequestsRes.body.data.items).toHaveLength(2);
    expect(myRequestsRes.body.data.items[0].trang_thai).toBe('pending');
    expect(myRequestsRes.body.data.items[1].trang_thai).toBe('revoked');
  });

  it('Flow 3: Search availability/sort/pet filters -> update pending booking -> hold expiry release -> fail & retry payment -> price snapshot stability', async () => {
    // Host creates two rooms with different prices and pet policies
    const cheapRoomRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Studio Quận 1 Giá Tốt',
        khach: 3,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        mo_ta: 'Studio trung tâm',
        gia_tien: 500000,
        may_giat: false,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: false,
        do_xe: false,
        ho_boi: false,
        cho_phep_thu_cung: false,
        so_thu_cung_toi_da: 0,
        id_vi_tri: 1,
        loai_hinh_id: 1,
      })
      .expect(201);
    const cheapRoomId = cheapRoomRes.body.data.id;
    await approveRoom(cheapRoomId);

    const luxRoomRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Villa Pet Garden Luxury',
        khach: 6,
        phong_ngu: 3,
        giuong: 3,
        phong_tam: 3,
        mo_ta: 'Villa có hồ bơi và sân vườn',
        gia_tien: 2000000,
        may_giat: true,
        ban_la: true,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: true,
        do_xe: true,
        ho_boi: true,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 2,
        id_vi_tri: 1,
        loai_hinh_id: 2,
      })
      .expect(201);
    const luxRoomId = luxRoomRes.body.data.id;
    await approveRoom(luxRoomId);

    // Checkout cheap room (day 0-2) -> pending hold exists
    const checkoutRes = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: cheapRoomId,
        ngay_den: stayDate(0),
        ngay_di: stayDate(2, 5),
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 0,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);
    const bookingId = checkoutRes.body.data.item.booking.id;
    const initialPaymentId = checkoutRes.body.data.item.payment.id;
    expect(checkoutRes.body.data.item.booking.is_hold_expired).toBe(false);

    // Search excluding held dates should omit cheapRoomId and return luxRoomId
    const availRes = await request(app.getHttpServer())
      .get(
        `/api/room?checkIn=${stayDay(0)}&checkOut=${stayDay(2)}&sort=price_asc`,
      )
      .expect(200);
    expect(availRes.body.data.items.map((r: any) => r.id)).toEqual([luxRoomId]);

    // Search with same-day handover day 2-4 should INCLUDE cheapRoomId
    const handoverRes = await request(app.getHttpServer())
      .get(
        `/api/room?checkIn=${stayDay(2)}&checkOut=${stayDay(4)}&sort=price_asc`,
      )
      .expect(200);
    expect(handoverRes.body.data.items.map((r: any) => r.id)).toEqual([
      cheapRoomId,
      luxRoomId,
    ]);

    // Edit pending booking guests & extend dates (day 0-3 -> 3 nights = 1.500.000) -> cancels old PENDING
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ngay_den: stayDate(0),
        ngay_di: stayDate(3, 5),
        so_nguoi_lon: 1,
        so_tre_em: 1,
        do_tuoi_tre_em: [7],
        so_thu_cung: 0,
      })
      .expect(200);
    expect(patchRes.body.data.item.tong_tien).toBe(1500000);
    expect(patchRes.body.data.item.do_tuoi_tre_em).toEqual([7]);

    // Retry creates new PENDING session for 1.500.000 (MOCK_BANK includes transfer content & QR when configured)
    const prevBank = process.env.VIETQR_BANK_ID;
    const prevAcc = process.env.VIETQR_ACCOUNT_NO;
    const prevName = process.env.VIETQR_ACCOUNT_NAME;
    process.env.VIETQR_BANK_ID = 'MB';
    process.env.VIETQR_ACCOUNT_NO = '0123456789';
    process.env.VIETQR_ACCOUNT_NAME = 'STAYLY SANDBOX';

    try {
      const retry1 = await request(app.getHttpServer())
        .post(`/api/payments/bookings/${bookingId}/retry`)
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ paymentMethod: 'MOCK_BANK' })
        .expect(201);
      const secondPaymentId = retry1.body.data.item.payment.id;
      expect(secondPaymentId).not.toBe(initialPaymentId);
      expect(retry1.body.data.item.payment.so_tien).toBe(1500000);
      expect(retry1.body.data.item.payment.ghi_chu).toBe(
        `Chuyển khoản STAYLY DP${bookingId}`,
      );
      expect(retry1.body.data.item.payment.noi_dung_chuyen_khoan).toBe(
        `STAYLY DP${bookingId}`,
      );
      expect(retry1.body.data.item.payment.qr_code_url).toBe(
        `https://img.vietqr.io/image/MB-0123456789-compact2.svg?amount=1500000&addInfo=STAYLY%20DP${bookingId}&accountName=STAYLY%20SANDBOX`,
      );

      const failRes = await request(app.getHttpServer())
        .post(`/api/payments/bookings/${bookingId}/fail`)
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ paymentId: secondPaymentId, reason: 'Thẻ tạm khóa' })
        .expect(201);
      expect(failRes.body.data.item.payment.trang_thai).toBe('FAILED');
      expect(failRes.body.data.item.booking.trang_thai).toBe('pending');
      expect(failRes.body.data.item.booking.is_hold_expired).toBe(false);

      // Within the 15-minute hold window, failed attempt STILL holds day 0-2 while guest retries
      const stillHeldRes = await request(app.getHttpServer())
        .get(
          `/api/room?checkIn=${stayDay(0)}&checkOut=${stayDay(2)}&ten_phong=TP.HCM`,
        )
        .expect(200);
      expect(stillHeldRes.body.data.items.map((r: any) => r.id)).not.toContain(
        cheapRoomId,
      );

      const retry2 = await request(app.getHttpServer())
        .post(`/api/payments/bookings/${bookingId}/retry`)
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ paymentMethod: 'MOCK_WALLET' })
        .expect(201);
      expect(retry2.body.data.item.payment).not.toHaveProperty('qr_code_url');

      const confirmRes1 = await request(app.getHttpServer())
        .post(`/api/payments/bookings/${bookingId}/confirm`)
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ paymentId: retry2.body.data.item.payment.id })
        .expect(201);
      expect(confirmRes1.body.data.item.booking.trang_thai).toBe('confirmed');
      expect(confirmRes1.body.data.item.payment.trang_thai).toBe('PAID');
      expect(confirmRes1.body.data.item.alreadyConfirmed).toBe(false);

      // Idempotent repeat confirm succeeds without error and marks alreadyConfirmed = true
      const confirmRes2 = await request(app.getHttpServer())
        .post(`/api/payments/bookings/${bookingId}/confirm`)
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ paymentId: retry2.body.data.item.payment.id })
        .expect(201);
      expect(confirmRes2.body.data.item.booking.trang_thai).toBe('confirmed');
      expect(confirmRes2.body.data.item.payment.trang_thai).toBe('PAID');
      expect(confirmRes2.body.data.item.alreadyConfirmed).toBe(true);
    } finally {
      if (prevBank === undefined) delete process.env.VIETQR_BANK_ID;
      else process.env.VIETQR_BANK_ID = prevBank;
      if (prevAcc === undefined) delete process.env.VIETQR_ACCOUNT_NO;
      else process.env.VIETQR_ACCOUNT_NO = prevAcc;
      if (prevName === undefined) delete process.env.VIETQR_ACCOUNT_NAME;
      else process.env.VIETQR_ACCOUNT_NAME = prevName;
    }

    // Separate booking for LuxRoom that ages past 15-minute hold -> cron cancels & frees dates + retry blocked
    const staleCheckout = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: luxRoomId,
        ngay_den: stayDate(6),
        ngay_di: stayDate(8, 5),
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 0,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);
    const staleBookingId = staleCheckout.body.data.item.booking.id;
    const staleBookingRow = prismaMock.db.datPhong.find(
      (b) => b.id === staleBookingId,
    );
    const stalePaymentRow = prismaMock.db.thanhToan.find(
      (t) => t.dat_phong_id === staleBookingId,
    );
    staleBookingRow.createdAt = new Date(Date.now() - 20 * 60_000);
    staleBookingRow.het_han_giu_cho = new Date(Date.now() - 5 * 60_000);
    stalePaymentRow.expired_at = new Date(Date.now() - 5 * 60_000);

    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${staleBookingId}/retry`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentMethod: 'MOCK_WALLET' })
      .expect(400);
    expect(
      prismaMock.db.datPhong.find((b) => b.id === staleBookingId).trang_thai,
    ).toBe('expired');

    // Also verify cron releases another expired pending booking directly
    const cronCheckout = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: luxRoomId,
        ngay_den: stayDate(6),
        ngay_di: stayDate(8, 5),
        so_nguoi_lon: 2,
        so_tre_em: 0,
        do_tuoi_tre_em: [],
        so_thu_cung: 0,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);
    const cronBookingId = cronCheckout.body.data.item.booking.id;
    const cronBookingRow = prismaMock.db.datPhong.find(
      (b) => b.id === cronBookingId,
    );
    cronBookingRow.createdAt = new Date(Date.now() - 20 * 60_000);
    cronBookingRow.het_han_giu_cho = new Date(Date.now() - 5 * 60_000);
    prismaMock.db.thanhToan.find(
      (t) => t.dat_phong_id === cronBookingId,
    ).expired_at = new Date(Date.now() - 5 * 60_000);

    const cronService = app.get(BookingExpiryCronService);
    await cronService.expireOutdatedPendingBookings();

    expect(
      prismaMock.db.datPhong.find((b) => b.id === cronBookingId).trang_thai,
    ).toBe('expired');
    expect(
      prismaMock.db.thanhToan.find((t) => t.dat_phong_id === cronBookingId)
        .trang_thai,
    ).toBe('CANCELLED');
    const releasedRes = await request(app.getHttpServer())
      .get(
        `/api/room?checkIn=${stayDay(6)}&checkOut=${stayDay(8)}&sort=price_asc`,
      )
      .expect(200);
    expect(releasedRes.body.data.items.map((r: any) => r.id)).toContain(
      luxRoomId,
    );

    // Host raises room price from 500k -> 900k; historical booking MUST keep gia_don_vi=500k & tong_tien=1.5M
    await request(app.getHttpServer())
      .patch(`/api/room/${cheapRoomId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ gia_tien: 900000 })
      .expect(200);

    const detailAfterPriceBump = await request(app.getHttpServer())
      .get(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(detailAfterPriceBump.body.data.item.gia_don_vi).toBe(500000);
    expect(detailAfterPriceBump.body.data.item.tong_tien).toBe(1500000);

    // Concurrent double checkoutBooking for the SAME user + room + dates creates only 1 pending DatPhong
    const beforeCount = prismaMock.db.datPhong.filter(
      (b) =>
        b.ma_phong === luxRoomId &&
        b.ma_nguoi_dat === 2 &&
        !b.isDeleted &&
        b.trang_thai === 'pending',
    ).length;
    const dupCheckoutPayload = {
      ma_phong: luxRoomId,
      ngay_den: stayDate(9),
      ngay_di: stayDate(11, 5),
      so_nguoi_lon: 2,
      so_tre_em: 0,
      do_tuoi_tre_em: [],
      so_thu_cung: 0,
      paymentMethod: 'MOCK_WALLET',
    };
    const [dupRes1, dupRes2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/payments/checkout')
        .set('Authorization', `Bearer ${guestToken}`)
        .send(dupCheckoutPayload),
      request(app.getHttpServer())
        .post('/api/payments/checkout')
        .set('Authorization', `Bearer ${guestToken}`)
        .send(dupCheckoutPayload),
    ]);
    // M3: lần bấm thứ hai nhận lại chính đơn đang giữ chỗ thay vì bị chặn bởi đơn của mình.
    expect([dupRes1.status, dupRes2.status]).toEqual([201, 201]);
    expect(dupRes2.body.data.item.booking.id).toBe(
      dupRes1.body.data.item.booking.id,
    );

    const afterCount = prismaMock.db.datPhong.filter(
      (b) =>
        b.ma_phong === luxRoomId &&
        b.ma_nguoi_dat === 2 &&
        !b.isDeleted &&
        b.trang_thai === 'pending',
    ).length;
    expect(afterCount - beforeCount).toBe(1);
  });

  it('Flow 4 (Phase 2): Surcharges + contact info checkout -> confirm -> check-in -> check-out -> review by dat_phong_id', async () => {
    const roomRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Villa Phụ Thu Đợt 2',
        khach: 6,
        phong_ngu: 2,
        giuong: 2,
        phong_tam: 2,
        mo_ta: 'Villa có phụ thu trẻ em và thú cưng',
        gia_tien: 1000000,
        phu_thu_tre_em: 150000,
        phu_thu_thu_cung: 200000,
        may_giat: true,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: true,
        do_xe: true,
        ho_boi: true,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 2,
        id_vi_tri: 1,
        loai_hinh_id: 2,
      })
      .expect(201);

    const roomId = roomRes.body.data.id;
    await approveRoom(roomId);
    expect(Number(roomRes.body.data.phu_thu_tre_em)).toBe(150000);
    expect(Number(roomRes.body.data.phu_thu_thu_cung)).toBe(200000);

    // 2 nights, 2 adults + 2 children (ages 4 -> free, 8 -> 150k/night) + 1 pet (200k/night)
    // Expected: room 2,000,000 + child 300,000 + pet 400,000 = 2,700,000
    const dayMs = 24 * 60 * 60 * 1000;
    const now = new Date();
    const checkInToday = new Date(now.getTime() + 60_000);
    const checkOutTwoDays = new Date(checkInToday.getTime() + 2 * dayMs);

    // Reject same-day (<1 night) and invalid VN phone.
    // TP-0: mốc 10:00 giờ VN ngày mai để +2 giờ luôn cùng ngày lịch, không phụ thuộc giờ chạy test.
    const sameDayCheckIn = new Date(now.getTime() + dayMs);
    sameDayCheckIn.setUTCHours(3, 0, 0, 0);
    await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: sameDayCheckIn.toISOString(),
        ngay_di: new Date(
          sameDayCheckIn.getTime() + 2 * 60 * 60_000,
        ).toISOString(),
        so_nguoi_lon: 2,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: checkInToday.toISOString(),
        ngay_di: checkOutTwoDays.toISOString(),
        so_nguoi_lon: 2,
        sdt_nguoi_dat: '12345',
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(400);

    const checkoutRes = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: checkInToday.toISOString(),
        ngay_di: checkOutTwoDays.toISOString(),
        so_nguoi_lon: 2,
        so_tre_em: 2,
        do_tuoi_tre_em: [4, 8],
        so_thu_cung: 1,
        ten_nguoi_dat: 'Nguyễn Văn Khách',
        sdt_nguoi_dat: '0909999888',
        email_nguoi_dat: 'khach@stayly.vn',
        yeu_cau_dac_biet: 'Nhận phòng sớm 30 phút nếu được',
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);

    const booking = checkoutRes.body.data.item.booking;
    const payment = checkoutRes.body.data.item.payment;
    expect(booking.tien_phong).toBe(2000000);
    expect(booking.phu_thu_tre_em).toBe(300000);
    expect(booking.phu_thu_thu_cung).toBe(400000);
    expect(booking.tong_tien).toBe(2700000);
    expect(booking.ten_nguoi_dat).toBe('Nguyễn Văn Khách');
    expect(booking.yeu_cau_dac_biet).toBe('Nhận phòng sớm 30 phút nếu được');
    expect(booking.het_han_giu_cho).toBeTruthy();
    expect(payment.so_tien).toBe(2700000);

    // Confirm payment
    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${booking.id}/confirm`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentId: payment.id })
      .expect(201);

    // Guest cannot review before completed
    await request(app.getHttpServer())
      .post('/api/comments')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        dat_phong_id: booking.id,
        ngay_binh_luan: new Date().toISOString(),
        noi_dung: 'Chưa trả phòng đã review',
        sao_binh_luan: 5,
      })
      .expect(400);

    // Non-owner host cannot check-in
    const otherHostToken = tokenService.createAccessToken(4);
    await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-in/${booking.id}`)
      .set('Authorization', `Bearer ${otherHostToken}`)
      .expect(403);

    // Host checks in guest on check-in date -> checked_in
    const checkInRes = await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-in/${booking.id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    expect(checkInRes.body.data.item.trang_thai).toBe('checked_in');
    expect(checkInRes.body.data.item.check_in_thuc_te).toBeTruthy();

    // Cannot cancel checked_in booking
    await request(app.getHttpServer())
      .delete(`/api/bookings/${booking.id}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(400);

    // Host checks out guest -> completed
    const checkOutRes = await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-out/${booking.id}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
    expect(checkOutRes.body.data.item.trang_thai).toBe('completed');
    expect(checkOutRes.body.data.item.check_out_thuc_te).toBeTruthy();

    // Missing dat_phong_id is rejected by BodyCommentDto
    await request(app.getHttpServer())
      .post('/api/comments')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_binh_luan: new Date().toISOString(),
        noi_dung: 'Thiếu mã đơn',
        sao_binh_luan: 5,
      })
      .expect(400);

    // Guest writes review linked to dat_phong_id
    const reviewRes = await request(app.getHttpServer())
      .post('/api/comments')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        dat_phong_id: booking.id,
        ngay_binh_luan: new Date().toISOString(),
        noi_dung: 'Trải nghiệm tuyệt vời!',
        sao_binh_luan: 5,
      })
      .expect(201);
    expect(reviewRes.body.data.newComment.dat_phong_id).toBe(booking.id);

    // Booking detail reflects has_review = true
    const detailWithReview = await request(app.getHttpServer())
      .get(`/api/bookings/${booking.id}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(detailWithReview.body.data.item.has_review).toBe(true);
    expect(detailWithReview.body.data.item.review_id).toBe(
      reviewRes.body.data.newComment.id,
    );

    // Duplicate review for the same booking is rejected
    await request(app.getHttpServer())
      .post('/api/comments')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        dat_phong_id: booking.id,
        ngay_binh_luan: new Date().toISOString(),
        noi_dung: 'Đánh giá trùng',
        sao_binh_luan: 4,
      })
      .expect(400);

    // Second future booking (5 days out -> 50% refund) verifies early check-in blocked + 50% refund + net revenue on Admin & Host analytics
    const fiveDaysOut = new Date(now.getTime() + 5 * dayMs);
    const sevenDaysOut = new Date(now.getTime() + 7 * dayMs);
    const secondCheckout = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: roomId,
        ngay_den: fiveDaysOut.toISOString(),
        ngay_di: sevenDaysOut.toISOString(),
        so_nguoi_lon: 2,
        paymentMethod: 'MOCK_WALLET',
      })
      .expect(201);
    const secondBookingId = secondCheckout.body.data.item.booking.id;
    const secondPaymentId = secondCheckout.body.data.item.payment.id;

    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${secondBookingId}/confirm`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentId: secondPaymentId })
      .expect(201);

    // Early check-in before ngay_den is rejected
    await request(app.getHttpServer())
      .patch(`/api/bookings/host/check-in/${secondBookingId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(400);

    // Refund preview & cancel -> 50% of 2,000,000 = 1,000,000
    const preview50 = await request(app.getHttpServer())
      .get(`/api/bookings/${secondBookingId}/refund-preview`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);
    expect(preview50.body.data.item.ty_le_hoan).toBe(50);
    expect(preview50.body.data.item.so_tien_hoan).toBe(1000000);

    const cancel50 = await request(app.getHttpServer())
      .delete(`/api/bookings/${secondBookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ ly_do_huy: 'Hủy trước 5 ngày' })
      .expect(200);
    expect(cancel50.body.data.refund).toMatchObject({
      ty_le_hoan: 50,
      so_tien_hoan: 1000000,
      trang_thai: 'PENDING',
    });

    // Gross PAID = 2,700,000 + 2,000,000 = 4,700,000; Refunded = 1,000,000; Net = 3,700,000
    const adminAnalytics = await request(app.getHttpServer())
      .get('/api/bookings/admin/analytics')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(adminAnalytics.body.data.item.summary).toMatchObject({
      grossRevenue: 4700000,
      totalRefunded: 1000000,
      netRevenue: 3700000,
      totalRevenue: 3700000,
    });
  });

  it('Địa điểm: Admin nhập vĩ độ/kinh độ trung tâm (multipart), giá trị ngoài khoảng bị từ chối', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/locations')
      .set('Authorization', `Bearer ${adminToken}`)
      .field('ten_vi_tri', 'Bà Nà Hills')
      .field('tinh_thanh', 'Đà Nẵng')
      .field('quoc_gia', 'Việt Nam')
      .field('vi_do_trung_tam', '15.9952')
      .field('kinh_do_trung_tam', '107.9883')
      .expect(201);
    const created = createRes.body.data;
    expect(Number(created.vi_do_trung_tam)).toBeCloseTo(15.9952, 4);
    expect(Number(created.kinh_do_trung_tam)).toBeCloseTo(107.9883, 4);

    await request(app.getHttpServer())
      .patch(`/api/locations/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('vi_do_trung_tam', '95')
      .expect(400);

    const updateRes = await request(app.getHttpServer())
      .patch(`/api/locations/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .field('kinh_do_trung_tam', '108.0001')
      .expect(200);
    expect(Number(updateRes.body.data.item.kinh_do_trung_tam)).toBeCloseTo(
      108.0001,
      4,
    );
    expect(Number(updateRes.body.data.item.vi_do_trung_tam)).toBeCloseTo(
      15.9952,
      4,
    );
  });

  it('Thẻ thanh toán và VNPay đã bị gỡ: không tạo phiên mới được, không còn endpoint VNPay', async () => {
    for (const paymentMethod of ['MOCK_CARD', 'VNPAY']) {
      const checkoutRes = await request(app.getHttpServer())
        .post('/api/payments/checkout')
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ paymentMethod })
        .expect(400);
      expect(JSON.stringify(checkoutRes.body)).toContain('paymentMethod');

      const retryRes = await request(app.getHttpServer())
        .post('/api/payments/bookings/1/retry')
        .set('Authorization', `Bearer ${guestToken}`)
        .send({ paymentMethod })
        .expect(400);
      expect(JSON.stringify(retryRes.body)).toContain('paymentMethod');
    }

    await request(app.getHttpServer())
      .get('/api/payments/vnpay/ipn?vnp_TxnRef=X')
      .expect(404);
    await request(app.getHttpServer())
      .post('/api/payments/bookings/1/vnpay-url')
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(404);
  });
});
