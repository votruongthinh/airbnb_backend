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

describe('Stayly Hotel Room Types E2E Flows', () => {
  let app: INestApplication<App>;
  let prismaMock: ReturnType<typeof createInMemoryPrisma>;
  let tokenService: TokenService;

  let adminToken: string;
  let guestToken: string;
  let hostToken: string;
  let secondGuestToken: string;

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
    secondGuestToken = tokenService.createAccessToken(4);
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

  it('Full Hotel Room Types lifecycle: CRUD -> summary sync -> search availability -> multi-room inventory -> overbooking guard -> quantity reduction guard -> cancel release -> rebook', async () => {
    // 1. Business types include ho_tro_loai_phong flag
    const typesRes = await request(app.getHttpServer())
      .get('/api/room/business-types')
      .expect(200);
    const hotelType = typesRes.body.data.items.find((t: any) => t.id === 4);
    expect(hotelType).toBeDefined();
    expect(hotelType.ho_tro_loai_phong).toBe(true);

    // 2. Host creates a Hotel (loai_hinh_id = 4)
    const hotelRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Stayly Grand Ocean Hotel',
        khach: 2,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        mo_ta: 'Khách sạn 5 sao ven biển với nhiều hạng phòng',
        gia_tien: 2000000,
        may_giat: true,
        ban_la: true,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: false,
        do_xe: true,
        ho_boi: true,
        cho_phep_thu_cung: false,
        so_thu_cung_toi_da: 0,
        id_vi_tri: 1,
        loai_hinh_id: 4,
      })
      .expect(201);
    const hotelId = hotelRes.body.data.id;
    await approveRoom(hotelId);

    // 3. Host creates 2 room types: Deluxe (qty 2, 1.2M) and Family Suite (qty 1, 2.5M, pets allowed)
    const deluxeRes = await request(app.getHttpServer())
      .post(`/api/room/${hotelId}/room-types`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_loai_phong: 'Deluxe Ocean View',
        dien_tich: 36,
        loai_giuong: '1 giường King',
        so_giuong: 1,
        so_khach_toi_da: 2,
        so_luong_phong: 2,
        gia_tien: 1200000,
        huong_nhin: 'Hướng biển',
        co_bua_sang: true,
        co_ban_cong: true,
      })
      .expect(201);
    const deluxeId = deluxeRes.body.data.item.id;

    const suiteRes = await request(app.getHttpServer())
      .post(`/api/room/${hotelId}/room-types`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_loai_phong: 'Family Suite',
        dien_tich: 65,
        loai_giuong: '2 giường Queen',
        so_giuong: 2,
        so_khach_toi_da: 4,
        so_luong_phong: 1,
        gia_tien: 2500000,
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 1,
        phu_thu_thu_cung: 200000,
        co_bon_tam: true,
      })
      .expect(201);
    const suiteId = suiteRes.body.data.item.id;

    // 4. Verify parent Phong summary synced: minPrice=1.2M, maxGuests=4, petsAllowed=true
    const detailRes = await request(app.getHttpServer())
      .get(`/api/room/${hotelId}`)
      .expect(200);
    expect(Number(detailRes.body.data.item.gia_tien)).toBe(1200000);
    expect(detailRes.body.data.item.khach).toBe(4);
    expect(detailRes.body.data.item.cho_phep_thu_cung).toBe(true);
    expect(detailRes.body.data.item.so_thu_cung_toi_da).toBe(1);
    expect(detailRes.body.data.item.LoaiPhong).toHaveLength(2);

    // Prepare future stay dates (15-17 days from now)
    const now = Date.now();
    const checkInDate = new Date(now + 15 * 86400000);
    const checkOutDate = new Date(now + 17 * 86400000);
    const checkInIso = `${checkInDate.toISOString().slice(0, 10)}T07:00:00.000Z`;
    const checkOutIso = `${checkOutDate.toISOString().slice(0, 10)}T05:00:00.000Z`;
    const checkInYmd = checkInDate.toISOString().slice(0, 10);
    const checkOutYmd = checkOutDate.toISOString().slice(0, 10);

    // 5. Reject booking hotel without loai_phong_id
    await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: hotelId,
        ngay_den: checkInIso,
        ngay_di: checkOutIso,
        so_nguoi_lon: 2,
        paymentMethod: 'SIMULATED',
      })
      .expect(400);

    // 6. Preview discount with 2 Deluxe rooms x 2 nights = 4,800,000
    const previewRes = await request(app.getHttpServer())
      .post('/api/vouchers/preview')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: hotelId,
        loai_phong_id: deluxeId,
        so_luong_phong_dat: 2,
        ngay_den: checkInIso,
        ngay_di: checkOutIso,
        so_nguoi_lon: 4,
      })
      .expect(201);
    expect(previewRes.body.data.item.so_luong_phong_dat).toBe(2);
    expect(previewRes.body.data.item.tien_phong).toBe(4800000);
    expect(previewRes.body.data.item.tong_tien).toBe(4800000);

    // 7. Guest 1 books 1 Deluxe room and confirms payment
    const checkout1 = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: hotelId,
        loai_phong_id: deluxeId,
        so_luong_phong_dat: 1,
        ngay_den: checkInIso,
        ngay_di: checkOutIso,
        so_nguoi_lon: 2,
        paymentMethod: 'SIMULATED',
      })
      .expect(201);
    const booking1Id = checkout1.body.data.item.booking.id;
    expect(checkout1.body.data.item.booking.loai_phong_id).toBe(deluxeId);
    expect(checkout1.body.data.item.booking.ten_loai_phong_snapshot).toBe(
      'Deluxe Ocean View',
    );
    expect(checkout1.body.data.item.booking.so_luong_phong_dat).toBe(1);
    expect(checkout1.body.data.item.booking.tong_tien).toBe(2400000);

    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${booking1Id}/confirm`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ paymentMethod: 'SIMULATED' })
      .expect(201);

    // 8. Hotel STILL shows up in search & availability reports 1 Deluxe remaining + 1 Suite remaining
    const searchRes = await request(app.getHttpServer())
      .get('/api/room')
      .query({ checkIn: checkInYmd, checkOut: checkOutYmd })
      .expect(200);
    expect(searchRes.body.data.items.some((r: any) => r.id === hotelId)).toBe(
      true,
    );

    const avail1 = await request(app.getHttpServer())
      .get(`/api/room/${hotelId}/availability`)
      .query({ checkIn: checkInYmd, checkOut: checkOutYmd })
      .expect(200);
    expect(avail1.body.data.isHotel).toBe(true);
    const deluxeAvail1 = avail1.body.data.roomTypesAvailability.find(
      (rt: any) => rt.loai_phong_id === deluxeId,
    );
    expect(deluxeAvail1.remaining_rooms).toBe(1);

    // 9. Guest 2 books the 2nd Deluxe room & confirms payment -> Deluxe sold out (0 remaining)
    const checkout2 = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${secondGuestToken}`)
      .send({
        ma_phong: hotelId,
        loai_phong_id: deluxeId,
        so_luong_phong_dat: 1,
        ngay_den: checkInIso,
        ngay_di: checkOutIso,
        so_nguoi_lon: 2,
        paymentMethod: 'SIMULATED',
      })
      .expect(201);
    const booking2Id = checkout2.body.data.item.booking.id;

    await request(app.getHttpServer())
      .post(`/api/payments/bookings/${booking2Id}/confirm`)
      .set('Authorization', `Bearer ${secondGuestToken}`)
      .send({ paymentMethod: 'SIMULATED' })
      .expect(201);

    // 10. Third booking on Deluxe for same dates MUST FAIL (400)
    await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: hotelId,
        loai_phong_id: deluxeId,
        so_luong_phong_dat: 1,
        ngay_den: checkInIso,
        ngay_di: checkOutIso,
        so_nguoi_lon: 2,
        paymentMethod: 'SIMULATED',
      })
      .expect(400);

    // 11. Host CANNOT reduce Deluxe so_luong_phong below peak concurrent bookings (2 -> 1)
    await request(app.getHttpServer())
      .patch(`/api/room/${hotelId}/room-types/${deluxeId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ so_luong_phong: 1 })
      .expect(400);

    // 12. Host CANNOT delete Deluxe while active bookings exist
    await request(app.getHttpServer())
      .delete(`/api/room/${hotelId}/room-types/${deluxeId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(400);

    // 13. Guest 1 cancels booking -> Deluxe frees 1 room -> Guest 1 can book again
    await request(app.getHttpServer())
      .delete(`/api/bookings/${booking1Id}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);

    const checkout3 = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: hotelId,
        loai_phong_id: deluxeId,
        so_luong_phong_dat: 1,
        ngay_den: checkInIso,
        ngay_di: checkOutIso,
        so_nguoi_lon: 2,
        paymentMethod: 'SIMULATED',
      })
      .expect(201);
    expect(checkout3.body.data.item.booking.loai_phong_id).toBe(deluxeId);

    // 14. Suite (with 0 active bookings) CAN be deleted cleanly by Host
    await request(app.getHttpServer())
      .delete(`/api/room/${hotelId}/room-types/${suiteId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .expect(200);
  });

  it('Hardening guards: multi-room khach search, pending booking edit recalculates/releases voucher, and two-way loai_hinh_id switch guards', async () => {
    // 1. Create a Hotel with 1 room type (2 guests/room × 3 rooms = 6 total capacity)
    const hotelRes = await request(app.getHttpServer())
      .post('/api/room')
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_phong: 'Stayly Multi-Room Hotel',
        khach: 2,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        mo_ta: 'Khách sạn nhiều phòng tiêu chuẩn',
        gia_tien: 1000000,
        may_giat: true,
        ban_la: true,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: false,
        do_xe: true,
        ho_boi: false,
        cho_phep_thu_cung: false,
        so_thu_cung_toi_da: 0,
        id_vi_tri: 1,
        loai_hinh_id: 4,
      })
      .expect(201);
    const hotelId = hotelRes.body.data.id;
    await approveRoom(hotelId);

    const rtRes = await request(app.getHttpServer())
      .post(`/api/room/${hotelId}/room-types`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({
        ten_loai_phong: 'Standard Twin',
        so_khach_toi_da: 2,
        so_giuong: 2,
        so_luong_phong: 3,
        gia_tien: 1000000,
      })
      .expect(201);
    const rtId = rtRes.body.data.item.id;

    // 2. Multi-room search WITHOUT dates: khach=6 MUST include this hotel (3 rooms × 2 guests = 6), khach=7 MUST exclude
    const search6 = await request(app.getHttpServer())
      .get('/api/room')
      .query({ khach: 6 })
      .expect(200);
    expect(search6.body.data.items.some((r: any) => r.id === hotelId)).toBe(
      true,
    );

    const search7 = await request(app.getHttpServer())
      .get('/api/room')
      .query({ khach: 7 })
      .expect(200);
    expect(search7.body.data.items.some((r: any) => r.id === hotelId)).toBe(
      false,
    );

    // 3. Create voucher (10% off, min order 3,000,000 VND) and checkout 2 rooms × 2 nights = 4,000,000 -> 10% = 400,000 -> total 3,600,000
    const now = new Date();
    const createdVoucher = await request(app.getHttpServer())
      .post('/api/vouchers/admin')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        ma_voucher: 'HOTEL10',
        ten_voucher: 'Giảm 10% đơn từ 3 triệu',
        loai_giam_gia: 'PERCENT',
        gia_tri_giam: 10,
        don_toi_thieu: 3000000,
        kieu_phan_phoi: 'PUBLIC',
        ngay_bat_dau: new Date(now.getTime() - 3600_000).toISOString(),
        ngay_ket_thuc: new Date(now.getTime() + 60 * 86400_000).toISOString(),
        so_luong_phat_hanh: 10,
        gioi_han_moi_khach: 2,
        pham_vi_ap_dung: 'ALL',
        doi_tuong_ap_dung: 'ALL_USERS',
        cho_phep_dung_chung_vip: true,
      })
      .expect(201);
    const voucherId = createdVoucher.body.data.item.id;
    await request(app.getHttpServer())
      .post('/api/vouchers/claim')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({ voucher_id: voucherId })
      .expect(201);

    const checkIn = new Date(Date.now() + 20 * 86400_000);
    const checkOut2Nights = new Date(Date.now() + 22 * 86400_000);
    const checkOut3Nights = new Date(Date.now() + 23 * 86400_000);

    const checkoutRes = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: hotelId,
        loai_phong_id: rtId,
        so_luong_phong_dat: 2,
        ngay_den: checkIn.toISOString(),
        ngay_di: checkOut2Nights.toISOString(),
        so_nguoi_lon: 2,
        voucher_code: 'HOTEL10',
        paymentMethod: 'SIMULATED',
      })
      .expect(201);
    const bookingId = checkoutRes.body.data.item.booking.id;
    expect(checkoutRes.body.data.item.booking.tien_giam_voucher).toBe(400000);
    expect(checkoutRes.body.data.item.booking.tong_tien).toBe(3600000);

    // 4a. Edit pending booking to 3 nights (2 rooms × 3 nights = 6,000,000) -> voucher recalculates to 600,000 -> total 5,400,000
    const editMoreRes = await request(app.getHttpServer())
      .patch(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ngay_di: checkOut3Nights.toISOString(),
      })
      .expect(200);
    expect(editMoreRes.body.data.item.tam_tinh).toBe(6000000);
    expect(editMoreRes.body.data.item.tien_giam_voucher).toBe(600000);
    expect(editMoreRes.body.data.item.tong_tien).toBe(5400000);

    // 4b. Edit pending booking down to 1 room × 2 nights = 2,000,000 (< min 3,000,000) -> voucher auto-released!
    const editLessRes = await request(app.getHttpServer())
      .patch(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ngay_di: checkOut2Nights.toISOString(),
        so_luong_phong_dat: 1,
      })
      .expect(200);
    expect(editLessRes.body.data.item.tam_tinh).toBe(2000000);
    expect(editLessRes.body.data.item.voucher_id).toBeNull();
    expect(editLessRes.body.data.item.tien_giam_voucher).toBe(0);
    expect(editLessRes.body.data.item.tong_tien).toBe(2000000);

    // Cancel hotel booking so hotel has 0 active bookings, then switch Hotel -> Homestay cleans up orphan LoaiPhong
    await request(app.getHttpServer())
      .delete(`/api/bookings/${bookingId}`)
      .set('Authorization', `Bearer ${guestToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/room/${hotelId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ loai_hinh_id: 1 })
      .expect(200);
    const remainingTypes = prismaMock.db.loaiPhong.filter(
      (rt: any) => rt.ma_phong === hotelId && !rt.isDeleted,
    );
    expect(remainingTypes).toHaveLength(0);

    // 5. Non-Hotel with active booking CANNOT be switched to Hotel (loai_hinh_id = 4)
    const homestayBooking = await request(app.getHttpServer())
      .post('/api/payments/checkout')
      .set('Authorization', `Bearer ${guestToken}`)
      .send({
        ma_phong: hotelId,
        ngay_den: checkIn.toISOString(),
        ngay_di: checkOut2Nights.toISOString(),
        so_nguoi_lon: 2,
        paymentMethod: 'SIMULATED',
      })
      .expect(201);
    expect(homestayBooking.body.data.item.booking.id).toBeGreaterThan(0);

    await request(app.getHttpServer())
      .patch(`/api/room/${hotelId}`)
      .set('Authorization', `Bearer ${hostToken}`)
      .send({ loai_hinh_id: 4 })
      .expect(400);
  });
});
