jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import {
  getBusinessTypeSearchAliases,
  matchesAllSearchTokens,
  normalizeVietnameseText,
  scoreLocationSearchMatch,
} from 'src/common/helpers/room-query';
import { LocationService } from '../location/location.service';
import { RoomService } from './room.service';

describe('Vietnamese Search Normalization & Room/Location Search Accuracy', () => {
  it('normalizes Vietnamese diacritics, đ/d, punctuation and matches multi-token queries', () => {
    expect(normalizeVietnameseText('Đà Lạt, Lâm Đồng')).toBe('da lat lam dong');
    expect(normalizeVietnameseText('Bố Fifa')).toBe('bo fifa');
    expect(getBusinessTypeSearchAliases('Hotel')).toContain('khach san');
    expect(getBusinessTypeSearchAliases('Villa')).toContain('biet thu');

    expect(
      matchesAllSearchTokens('da lat, lam dong', ['Đà Lạt', 'Lâm Đồng', 'Việt Nam']),
    ).toBe(true);
    expect(
      matchesAllSearchTokens('khach san boston', [
        'Hyatt Centric Faneuil Hall Boston',
        'Boston',
        'Massachusetts',
        'Mỹ',
        'Hotel',
        ...getBusinessTypeSearchAliases('Hotel'),
      ]),
    ).toBe(true);
    expect(
      matchesAllSearchTokens('biet thu phu quoc', [
        'Bố Fifa',
        'Phú Quốc',
        'Kiêng Giang',
        'Villa',
        ...getBusinessTypeSearchAliases('Villa'),
      ]),
    ).toBe(true);
    expect(matchesAllSearchTokens('my', ['Boston', 'Massachusetts', 'Mỹ'])).toBe(
      true,
    );
    expect(
      scoreLocationSearchMatch(
        { ten_vi_tri: 'Đà Lạt', tinh_thanh: 'Lâm Đồng', quoc_gia: 'Việt Nam' },
        'da',
      ),
    ).toBeGreaterThan(
      scoreLocationSearchMatch(
        { ten_vi_tri: 'Vũng Tàu', tinh_thanh: 'Bà Rịa Vũng Tàu', quoc_gia: 'Việt Nam' },
        'ba',
      ),
    );
  });

  it('RoomService.findAllRooms searches Vietnamese business types, unaccented locations, and sorts/filters hotels by active LoaiPhong', async () => {
    const now = new Date('2026-11-29T10:00:00.000Z');
    const mockRooms = [
      {
        id: 22,
        ten_phong: 'Hyatt Centric Faneuil Hall Boston',
        gia_tien: 1000000, // Stale base price below active filtered types
        khach: 2,
        phong_ngu: 1,
        giuong: 1,
        phong_tam: 1,
        dia_chi_chi_tiet: null,
        createdAt: now,
        ViTri: {
          id: 15,
          ten_vi_tri: 'Boston',
          tinh_thanh: 'Massachusetts',
          quoc_gia: 'Mỹ',
        },
        LoaiHinhKinhDoanh: {
          id: 4,
          ten_loai: 'Hotel',
          ho_tro_loai_phong: true,
        },
        BinhLuan: [{ sao_binh_luan: 5 }],
        HinhAnhPhong: [],
        LoaiPhong: [
          {
            id: 11,
            ten_loai_phong: 'Deluxe City View Room - Twin',
            gia_tien: 2600000,
            so_luong_phong: 3,
            so_khach_toi_da: 2,
            so_giuong: 2,
            cho_phep_thu_cung: false,
            so_thu_cung_toi_da: 0,
          },
          {
            id: 12,
            ten_loai_phong: 'Deluxe Sea View Room - Twin',
            gia_tien: 1200000,
            so_luong_phong: 1,
            so_khach_toi_da: 2,
            so_giuong: 1,
            cho_phep_thu_cung: false,
            so_thu_cung_toi_da: 0,
          },
        ],
      },
      {
        id: 23,
        ten_phong: 'Bố Fifa',
        gia_tien: 2340000,
        khach: 4,
        phong_ngu: 2,
        giuong: 2,
        phong_tam: 1,
        dia_chi_chi_tiet: null,
        createdAt: new Date('2026-11-28T10:00:00.000Z'),
        ViTri: {
          id: 8,
          ten_vi_tri: 'Phú Quốc',
          tinh_thanh: 'Kiêng Giang',
          quoc_gia: 'Việt Nam',
        },
        LoaiHinhKinhDoanh: {
          id: 3,
          ten_loai: 'Villa',
          ho_tro_loai_phong: false,
        },
        BinhLuan: [],
        HinhAnhPhong: [],
        LoaiPhong: [],
      },
    ];

    const prisma = {
      phong: {
        findMany: jest.fn().mockResolvedValue(mockRooms),
        count: jest.fn().mockResolvedValue(mockRooms.length),
      },
      datPhong: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };
    const notifications = { create: jest.fn(), notifyAdmins: jest.fn() };
    const service = new RoomService(prisma as never, notifications as never);

    // 1. Tìm "khach san boston" khớp Hotel + Boston
    const byHotelVn = await service.findAllRooms({
      ten_phong: 'khach san boston',
    });
    expect(byHotelVn.items.map((r) => r.id)).toEqual([22]);

    // 2. Tìm "biet thu phu quoc" khớp Villa + Phú Quốc
    const byVillaVn = await service.findAllRooms({
      ten_phong: 'biet thu phu quoc',
    });
    expect(byVillaVn.items.map((r) => r.id)).toEqual([23]);

    // 3. Lọc so_phong=2 + minPrice=2000000 + sort=price_asc:
    // Villa #23 giá 2.340.000 đứng trước Hotel #22 (chỉ hạng 2.600.000 có 3 phòng >= 2, hạng 1.200.000 bị loại)
    const sortedWithRooms = await service.findAllRooms({
      so_phong: 2,
      minPrice: 2000000,
      sort: 'price_asc',
    });
    expect(sortedWithRooms.items.map((r) => r.id)).toEqual([23, 22]);

    // 4. Lọc so_phong=2 + maxPrice=1500000: Hotel #22 có hạng 1.2M nhưng chỉ 1 phòng (< 2), hạng 2.6M vượt giá -> bị loại!
    prisma.phong.findMany.mockResolvedValueOnce([mockRooms[0]]);
    const jointConstraint = await service.findAllRooms({
      so_phong: 2,
      maxPrice: 1500000,
    });
    expect(jointConstraint.items).toHaveLength(0);
  });

  it('LocationService.findAllLocation supports accent-insensitive multi-token q autocomplete', async () => {
    const locations = [
      {
        id: 2,
        ten_vi_tri: 'Đà Lạt',
        tinh_thanh: 'Lâm Đồng',
        quoc_gia: 'Việt Nam',
        createdAt: new Date('2026-11-20T00:00:00Z'),
        Phong: [{ id: 1 }, { id: 2 }],
      },
      {
        id: 8,
        ten_vi_tri: 'Phú Quốc',
        tinh_thanh: 'Kiêng Giang',
        quoc_gia: 'Việt Nam',
        createdAt: new Date('2026-11-21T00:00:00Z'),
        Phong: [{ id: 3 }],
      },
      {
        id: 15,
        ten_vi_tri: 'Boston',
        tinh_thanh: 'Massachusetts',
        quoc_gia: 'Mỹ',
        createdAt: new Date('2026-11-22T00:00:00Z'),
        Phong: [{ id: 4 }],
      },
    ];
    const prisma = {
      viTri: {
        findMany: jest.fn().mockResolvedValue(locations),
        count: jest.fn().mockResolvedValue(locations.length),
      },
    };
    const service = new LocationService(prisma as never);

    const daLat = await service.findAllLocation({ q: 'da lat' });
    expect(daLat.items.map((l) => l.id)).toEqual([2]);

    const usa = await service.findAllLocation({ q: 'my' });
    expect(usa.items.map((l) => l.id)).toEqual([15]);
  });

  it('RoomService.getFeaturedHomeRooms selects top-booked representative rooms per business type and attaches real so_luot_dat', async () => {
    const baseRoom = (
      id: number,
      ten_phong: string,
      loai_hinh_id: number,
      ten_loai: string,
      stars: number[],
      createdIso: string,
    ) => ({
      id,
      ten_phong,
      gia_tien: 1500000,
      loai_hinh_id,
      createdAt: new Date(createdIso),
      ViTri: {
        id: 1,
        ten_vi_tri: 'Đà Lạt',
        tinh_thanh: 'Lâm Đồng',
        quoc_gia: 'Việt Nam',
      },
      LoaiHinhKinhDoanh: {
        id: loai_hinh_id,
        ten_loai,
        ho_tro_loai_phong: loai_hinh_id === 4,
      },
      BinhLuan: stars.map((s) => ({ sao_binh_luan: s })),
      HinhAnhPhong: [],
      LoaiPhong: [],
    });

    const mockRooms = [
      baseRoom(22, 'Hyatt Boston', 4, 'Hotel', [5], '2026-11-20T00:00:00Z'),
      baseRoom(19, 'Kompose Miami', 4, 'Hotel', [5], '2026-11-19T00:00:00Z'),
      baseRoom(23, 'Bố Fifa Villa', 3, 'Villa', [4], '2026-11-18T00:00:00Z'),
      baseRoom(17, 'Glory Apartment', 1, 'Apartment', [5], '2026-11-17T00:00:00Z'),
      baseRoom(12, 'Sally Homestay', 5, 'Homestay', [], '2026-11-16T00:00:00Z'),
      baseRoom(14, 'Ha Long Hotel', 4, 'Hotel', [4], '2026-11-15T00:00:00Z'),
      baseRoom(9, 'Song Apartment', 1, 'Apartment', [], '2026-11-14T00:00:00Z'),
    ];

    const prisma = {
      phong: {
        findMany: jest.fn().mockResolvedValue(mockRooms),
        count: jest.fn().mockResolvedValue(mockRooms.length),
      },
      datPhong: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([
          { ma_phong: 22, _count: { _all: 4 } },
          { ma_phong: 23, _count: { _all: 3 } },
          { ma_phong: 19, _count: { _all: 2 } },
          { ma_phong: 14, _count: { _all: 2 } },
          { ma_phong: 17, _count: { _all: 1 } },
          { ma_phong: 12, _count: { _all: 1 } },
        ]),
      },
    };
    const notifications = { create: jest.fn(), notifyAdmins: jest.fn() };
    const service = new RoomService(prisma as never, notifications as never);

    const featured = await service.getFeaturedHomeRooms(5);
    // Phải chọn đủ đại diện các loại hình đang có (#22 Hotel 4 lượt, #23 Villa 3 lượt, #17 Apartment 1 lượt, #12 Homestay 1 lượt)
    // rồi lấp thêm phòng top lượt đặt tiếp theo (#19 Hotel 2 lượt) và sắp xếp cuối cùng theo so_luot_dat giảm dần.
    expect(featured.items.map((r) => ({ id: r.id, so_luot_dat: r.so_luot_dat }))).toEqual([
      { id: 22, so_luot_dat: 4 },
      { id: 23, so_luot_dat: 3 },
      { id: 19, so_luot_dat: 2 },
      { id: 17, so_luot_dat: 1 },
      { id: 12, so_luot_dat: 1 },
    ]);
    expect(featured.totalItem).toBe(5);

    // findAllRooms cũng gắn so_luot_dat thật
    const listRes = await service.findAllRooms({ page: 1, pageSize: 10 });
    const hyatt = listRes.items.find((r) => r.id === 22);
    const song = listRes.items.find((r) => r.id === 9);
    expect(hyatt?.so_luot_dat).toBe(4);
    expect(song?.so_luot_dat).toBe(0);
  });
});
