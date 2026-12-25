import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import { RoomService, normalizePrivatePool } from './room.service';
import { ReplaceSleepingAreasDto } from './dto/sleeping-area.dto';
import { RoomDto } from './dto/room.dto';
import { CreateRoomTypeDto } from './dto/room-type.dto';
import { QueryRoomDto } from './dto/query-room.dto';
import { buildRoomWhere } from 'src/common/helpers/room-query/utils';
import { roomBooleanFields } from 'src/common/helpers/room-query/types/room-query.types';

const host = { userId: 3, roleId: 3 } as never;

type TxMock = {
  khuVucNgu: { deleteMany: jest.Mock; create: jest.Mock; findMany: jest.Mock };
  phong: { update: jest.Mock };
};
type PrismaMock = { phong: { findFirst: jest.Mock }; $transaction: jest.Mock };

// Kịch bản gia đình 7 người: 3 phòng ngủ + phòng khách có sofa bed.
const familyOfSeven = {
  khu_vuc: [
    {
      ten_khu_vuc: 'Phòng ngủ 1',
      loai_khu_vuc: 'PHONG_NGU',
      co_phong_tam_rieng: true,
      giuong: [{ loai_giuong: 'KING', so_luong: 1 }],
    },
    {
      ten_khu_vuc: 'Phòng ngủ 2',
      loai_khu_vuc: 'PHONG_NGU',
      giuong: [{ loai_giuong: 'QUEEN', so_luong: 1 }],
    },
    {
      ten_khu_vuc: 'Phòng ngủ 3',
      loai_khu_vuc: 'PHONG_NGU',
      giuong: [{ loai_giuong: 'SINGLE', so_luong: 2 }],
    },
    {
      ten_khu_vuc: 'Phòng khách',
      loai_khu_vuc: 'PHONG_KHACH',
      giuong: [{ loai_giuong: 'SOFA_BED', so_luong: 1 }],
    },
  ],
};

describe('RoomService.replaceSleepingAreas', () => {
  let service: RoomService;
  let prisma: PrismaMock;
  let tx: TxMock;

  beforeEach(() => {
    tx = {
      khuVucNgu: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
      },
      phong: { update: jest.fn().mockResolvedValue({}) },
    };
    prisma = {
      phong: { findFirst: jest.fn() },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    };
    service = new RoomService(prisma as never, {} as never);
  });

  it('từ chối khi chỗ nghỉ không thuộc host', async () => {
    prisma.phong.findFirst.mockResolvedValue(null);
    await expect(
      service.replaceSleepingAreas(9, familyOfSeven as never, host),
    ).rejects.toThrow(
      'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền quản lý',
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('từ chối loại hình đặt theo hạng phòng (Hotel/Resort)', async () => {
    prisma.phong.findFirst.mockResolvedValue({
      id: 9,
      LoaiHinhKinhDoanh: { ho_tro_loai_phong: true },
    });
    await expect(
      service.replaceSleepingAreas(9, familyOfSeven as never, host),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('từ chối một loại giường khai báo hai lần trong cùng khu vực', async () => {
    prisma.phong.findFirst.mockResolvedValue({
      id: 9,
      LoaiHinhKinhDoanh: { ho_tro_loai_phong: false },
    });
    const body = {
      khu_vuc: [
        {
          ten_khu_vuc: 'Phòng ngủ 1',
          loai_khu_vuc: 'PHONG_NGU',
          giuong: [
            { loai_giuong: 'SINGLE', so_luong: 1 },
            { loai_giuong: 'SINGLE', so_luong: 1 },
          ],
        },
      ],
    };
    await expect(
      service.replaceSleepingAreas(9, body as never, host),
    ).rejects.toThrow(
      'Mỗi loại giường chỉ khai báo một lần trong cùng khu vực',
    );
  });

  it('từ chối hai khu vực trùng tên', async () => {
    prisma.phong.findFirst.mockResolvedValue({
      id: 9,
      LoaiHinhKinhDoanh: { ho_tro_loai_phong: false },
    });
    const area = {
      ten_khu_vuc: 'Phòng ngủ 1',
      loai_khu_vuc: 'PHONG_NGU',
      giuong: [{ loai_giuong: 'KING', so_luong: 1 }],
    };
    await expect(
      service.replaceSleepingAreas(
        9,
        { khu_vuc: [area, { ...area, ten_khu_vuc: ' phòng ngủ 1 ' }] } as never,
        host,
      ),
    ).rejects.toThrow('Tên khu vực bị trùng');
  });

  it('thay toàn bộ cấu hình và đồng bộ phong_ngu = 3, giuong = 5 cho gia đình 7 người', async () => {
    prisma.phong.findFirst.mockResolvedValue({
      id: 9,
      LoaiHinhKinhDoanh: { ho_tro_loai_phong: false },
    });

    await service.replaceSleepingAreas(9, familyOfSeven as never, host);

    expect(prisma.phong.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 9,
          host_id: 3,
          isDeleted: false,
        }) as unknown,
      }),
    );
    expect(tx.khuVucNgu.deleteMany).toHaveBeenCalledWith({
      where: { ma_phong: 9 },
    });
    expect(tx.khuVucNgu.create).toHaveBeenCalledTimes(4);
    expect(tx.khuVucNgu.create).toHaveBeenNthCalledWith(1, {
      data: {
        ma_phong: 9,
        ten_khu_vuc: 'Phòng ngủ 1',
        loai_khu_vuc: 'PHONG_NGU',
        co_phong_tam_rieng: true,
        thu_tu: 1,
        GiuongKhuVuc: { create: [{ loai_giuong: 'KING', so_luong: 1 }] },
      },
    });
    expect(tx.khuVucNgu.create).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        data: expect.objectContaining({
          co_phong_tam_rieng: false,
          thu_tu: 4,
        }) as unknown,
      }),
    );
    expect(tx.phong.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: { phong_ngu: 3, giuong: 5 },
    });
  });

  it('danh sách rỗng xóa cấu hình nhưng giữ nguyên số phòng ngủ/giường đã khai', async () => {
    prisma.phong.findFirst.mockResolvedValue({
      id: 9,
      LoaiHinhKinhDoanh: { ho_tro_loai_phong: false },
    });

    await service.replaceSleepingAreas(9, { khu_vuc: [] }, host);

    expect(tx.khuVucNgu.deleteMany).toHaveBeenCalledWith({
      where: { ma_phong: 9 },
    });
    expect(tx.khuVucNgu.create).not.toHaveBeenCalled();
    expect(tx.phong.update).not.toHaveBeenCalled();
  });
});

describe('ReplaceSleepingAreasDto validation', () => {
  const errorsOf = (plain: unknown) =>
    validate(plainToInstance(ReplaceSleepingAreasDto, plain));

  it('chấp nhận kịch bản gia đình 7 người', async () => {
    expect(await errorsOf(familyOfSeven)).toHaveLength(0);
  });

  it('từ chối loại giường không hợp lệ', async () => {
    const errors = await errorsOf({
      khu_vuc: [
        {
          ten_khu_vuc: 'P1',
          loai_khu_vuc: 'PHONG_NGU',
          giuong: [{ loai_giuong: 'WATER_BED', so_luong: 1 }],
        },
      ],
    });
    expect(errors.length).toBeGreaterThan(0);
  });

  it('từ chối số lượng giường bằng 0 và khu vực không có giường', async () => {
    expect(
      (
        await errorsOf({
          khu_vuc: [
            {
              ten_khu_vuc: 'P1',
              loai_khu_vuc: 'PHONG_NGU',
              giuong: [{ loai_giuong: 'KING', so_luong: 0 }],
            },
          ],
        })
      ).length,
    ).toBeGreaterThan(0);
    expect(
      (
        await errorsOf({
          khu_vuc: [
            { ten_khu_vuc: 'P1', loai_khu_vuc: 'PHONG_NGU', giuong: [] },
          ],
        })
      ).length,
    ).toBeGreaterThan(0);
  });

  it('từ chối quá 20 khu vực', async () => {
    const area = {
      ten_khu_vuc: 'P',
      loai_khu_vuc: 'KHAC',
      giuong: [{ loai_giuong: 'EXTRA_BED', so_luong: 1 }],
    };
    const many = Array.from({ length: 21 }, (_, i) => ({
      ...area,
      ten_khu_vuc: `P${i}`,
    }));
    expect((await errorsOf({ khu_vuc: many })).length).toBeGreaterThan(0);
  });
});

describe('RoomDto – trường thông tin chỗ ở mới', () => {
  it('chuỗi rỗng từ multipart nghĩa là xóa giá trị (null); số và boolean được chuyển đúng kiểu', () => {
    const dto = plainToInstance(RoomDto, {
      dien_tich: '',
      so_tang: '3',
      vi_tri_tang: '12',
      ho_boi_rieng: 'true',
      chu_nha_o_cung: 'false',
    });
    expect(dto.dien_tich).toBeNull();
    expect(dto.so_tang).toBe(3);
    expect(dto.vi_tri_tang).toBe(12);
    expect(dto.ho_boi_rieng).toBe(true);
    expect(dto.chu_nha_o_cung).toBe(false);
  });

  it('không gửi field thì giữ undefined (không thay đổi khi cập nhật)', () => {
    const dto = plainToInstance(RoomDto, {});
    expect(dto.dien_tich).toBeUndefined();
    expect(dto.ho_boi_rieng).toBeUndefined();
  });

  it('từ chối diện tích âm và số tầng bằng 0', async () => {
    const dto = plainToInstance(RoomDto, { dien_tich: '-5', so_tang: '0' });
    const errors = await validate(dto, { skipMissingProperties: true });
    const props = errors.map((e) => e.property);
    expect(props).toEqual(expect.arrayContaining(['dien_tich', 'so_tang']));
  });

  it('CreateRoomTypeDto nhận phong_tam_rieng dạng chuỗi từ multipart', () => {
    const dto = plainToInstance(CreateRoomTypeDto, {
      phong_tam_rieng: 'false',
    });
    expect(dto.phong_tam_rieng).toBe(false);
  });
});

describe('normalizePrivatePool', () => {
  it('không có hồ bơi thì không thể là hồ bơi riêng', () => {
    expect(normalizePrivatePool(false, true)).toBe(false);
  });
  it('có hồ bơi: giữ giá trị được gửi, mặc định là hồ bơi chung', () => {
    expect(normalizePrivatePool(true, true)).toBe(true);
    expect(normalizePrivatePool(true, undefined)).toBe(false);
  });
});

describe('RoomService.updateRooms – bố trí giường là nguồn dữ liệu chính', () => {
  it('bỏ qua phong_ngu/giuong gửi lên khi chỗ nghỉ đã có cấu hình giường', async () => {
    const tx = {
      phong: {
        update: jest.fn().mockResolvedValue({ id: 9, ten_phong: 'Villa' }),
      },
    };
    const prisma = {
      phong: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: 9,
            ten_phong: 'Villa',
            vi_tri_Id: 1,
            ho_boi: true,
            hinh_anh: 'x',
            cho_phep_thu_cung: false,
            so_thu_cung_toi_da: 0,
            LoaiHinhKinhDoanh: { id: 3, ho_tro_loai_phong: false },
            _count: { KhuVucNgu: 4 },
          })
          .mockResolvedValueOnce(null),
      },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    };
    const service = new RoomService(
      prisma as never,
      { notifyAdmins: jest.fn() } as never,
    );

    await service.updateRooms(
      {
        phong_ngu: 1,
        giuong: 1,
        khach: 7,
        ho_boi: false,
        ho_boi_rieng: true,
      },
      3,
      9,
    );

    const [[updateArg]] = tx.phong.update.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    const data = updateArg.data;
    expect(data.phong_ngu).toBeUndefined();
    expect(data.giuong).toBeUndefined();
    expect(data.khach).toBe(7);
    expect(data.ho_boi_rieng).toBe(false);
  });
});

describe('D5 – tiện ích & không gian mở rộng', () => {
  it('RoomDto nhận chuỗi multipart cho 9 cờ mới; không gửi thì giữ undefined', () => {
    const dto = plainToInstance(RoomDto, {
      tu_lanh: 'true',
      san_vuon: 'false',
    });
    expect(dto.tu_lanh).toBe(true);
    expect(dto.san_vuon).toBe(false);
    expect(dto.bbq).toBeUndefined();
  });

  it('createRoom lưu cờ được gửi và mặc định false cho cờ không gửi', async () => {
    const tx = {
      phong: {
        create: jest.fn().mockResolvedValue({ id: 77, ten_phong: 'Villa' }),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ id: 77, ten_phong: 'Villa' }),
      },
    };
    const prisma = {
      phong: { findFirst: jest.fn().mockResolvedValue(null) },
      viTri: { findFirst: jest.fn().mockResolvedValue({ id: 1 }) },
      loaiHinhKinhDoanh: { findFirst: jest.fn().mockResolvedValue({ id: 3 }) },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    };
    const service = new RoomService(
      prisma as never,
      { create: jest.fn(), notifyAdmins: jest.fn() } as never,
    );

    await service.createRoom(
      {
        ten_phong: 'Villa',
        khach: 7,
        phong_ngu: 3,
        giuong: 5,
        phong_tam: 2,
        mo_ta: 'Mô tả',
        gia_tien: 3000000,
        may_giat: true,
        ban_la: false,
        ti_vi: true,
        dieu_hoa: true,
        wifi: true,
        bep: true,
        do_xe: true,
        ho_boi: true,
        id_vi_tri: 1,
        loai_hinh_id: 3,
        tu_lanh: true,
        bbq: true,
        san_vuon: true,
      },
      3,
    );

    const [[createArg]] = tx.phong.create.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    expect(createArg.data).toEqual(
      expect.objectContaining({
        tu_lanh: true,
        bbq: true,
        san_vuon: true,
        dung_cu_nau_an: false,
        khu_vui_choi_tre_em: false,
        tien_ich_tre_em: false,
        phong_khach: false,
        phong_an: false,
        ban_cong: false,
      }),
    );
  });

  it('bộ lọc tìm kiếm nhận 5 tiện ích mới qua query string', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    const query = (await pipe.transform(
      { tu_lanh: 'true', bbq: 'true' },
      { type: 'query', metatype: QueryRoomDto },
    )) as QueryRoomDto;
    expect(query.tu_lanh).toBe(true);
    expect(query.bbq).toBe(true);
    const where = JSON.stringify(buildRoomWhere(query));
    expect(where).toContain('"tu_lanh":true');
    expect(where).toContain('"bbq":true');
    for (const field of [
      'dung_cu_nau_an',
      'khu_vui_choi_tre_em',
      'tien_ich_tre_em',
    ]) {
      expect(roomBooleanFields).toContain(field);
    }
  });
});

describe('H2 – chỗ nghỉ đặt theo hạng phòng luôn đồng bộ sức chứa & giá từ hạng phòng', () => {
  const makeService = (
    tx: Record<string, unknown>,
    hoTroLoaiPhong: boolean,
  ) => {
    const prisma = {
      phong: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({
            id: 9,
            ten_phong: 'Khách sạn',
            vi_tri_Id: 1,
            ho_boi: false,
            hinh_anh: 'x',
            cho_phep_thu_cung: false,
            so_thu_cung_toi_da: 0,
            LoaiHinhKinhDoanh: { id: 4, ho_tro_loai_phong: hoTroLoaiPhong },
            _count: { KhuVucNgu: 0 },
          })
          .mockResolvedValueOnce(null),
      },
      $transaction: jest.fn((cb: (t: unknown) => unknown) => cb(tx)),
    };
    return new RoomService(
      prisma as never,
      { notifyAdmins: jest.fn() } as never,
    );
  };

  it('sau khi PATCH, khach/gia_tien lấy lại từ hạng phòng đang mở bán', async () => {
    const tx = {
      phong: {
        update: jest.fn().mockResolvedValue({ id: 9, ten_phong: 'KS' }),
      },
      loaiPhong: {
        findMany: jest.fn().mockResolvedValue([
          {
            gia_tien: 800000,
            so_khach_toi_da: 3,
            cho_phep_thu_cung: false,
            so_thu_cung_toi_da: 0,
          },
        ]),
      },
    };
    const service = makeService(tx, true);

    await service.updateRooms({ khach: 10, gia_tien: 5, tu_lanh: true }, 3, 9);

    const calls = tx.phong.update.mock.calls as Array<
      [{ data: Record<string, unknown> }]
    >;
    const writes = calls.map(([arg]) => arg.data);
    // Giá trị nhập tay trong form không được ghi đè số liệu đồng bộ từ hạng phòng.
    expect(writes.some((d) => d.khach === 10 || d.gia_tien === 5)).toBe(false);
    expect(writes).toContainEqual(
      expect.objectContaining({ khach: 3, gia_tien: 800000 }),
    );
    expect(writes.some((d) => d.tu_lanh === true)).toBe(true);
  });

  it('thuê nguyên căn không đồng bộ từ hạng phòng', async () => {
    const tx = {
      phong: { update: jest.fn().mockResolvedValue({ id: 9, ten_phong: 'V' }) },
      loaiPhong: { findMany: jest.fn() },
    };
    const service = makeService(tx, false);

    await service.updateRooms({ khach: 6 }, 3, 9);

    expect(tx.loaiPhong.findMany).not.toHaveBeenCalled();
    expect(tx.phong.update).toHaveBeenCalledTimes(1);
  });
});
