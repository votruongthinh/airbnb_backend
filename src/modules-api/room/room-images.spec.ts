import { BadRequestException } from '@nestjs/common';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import { RoomService } from './room.service';
import * as cloudConfig from 'src/common/multer/cloud.config';

jest.mock('src/common/multer/cloud.config', () => {
  const actual = jest.requireActual('src/common/multer/cloud.config');
  return {
    ...actual,
    uploadMultipleImagesToCloudinary: jest.fn(),
    deleteMultipleImagesFromCloudinary: jest.fn(),
    deleteImageFromCloudinary: jest.fn(),
  };
});

function makeMockFile(
  content: string,
  originalname = 'photo.jpg',
): Express.Multer.File {
  const buffer = Buffer.from(content);
  return {
    fieldname: 'hinh_anh',
    originalname,
    encoding: '7bit',
    mimetype: 'image/jpeg',
    size: buffer.length,
    buffer,
    destination: '',
    filename: originalname,
    path: '',
    stream: null as unknown as Express.Multer.File['stream'],
  };
}

describe('RoomService image limits & duplicate control', () => {
  let service: RoomService;
  let prisma: {
    phong: { findFirst: jest.Mock; findMany: jest.Mock; count: jest.Mock };
    hinhAnhPhong: { count: jest.Mock };
    viTri: { findFirst: jest.Mock };
    loaiHinhKinhDoanh: { findFirst: jest.Mock };
  };
  let notifications: {
    create: jest.Mock;
    notifyAdmins: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      phong: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
      },
      hinhAnhPhong: {
        count: jest.fn(),
      },
      viTri: {
        findFirst: jest.fn(),
      },
      loaiHinhKinhDoanh: {
        findFirst: jest.fn(),
      },
    };
    notifications = {
      create: jest.fn(),
      notifyAdmins: jest.fn(),
    };
    service = new RoomService(prisma as never, notifications as never);
  });

  it('rejects duplicate files in the same upload batch during createRoom before uploading', async () => {
    prisma.phong.findFirst.mockResolvedValue(null);
    prisma.viTri.findFirst.mockResolvedValue({ id: 1 });
    prisma.loaiHinhKinhDoanh.findFirst.mockResolvedValue({ id: 1 });

    await expect(
      service.createRoom(
        {
          ten_phong: 'Studio A',
          id_vi_tri: 1,
          loai_hinh_id: 1,
          gia_tien: 500000,
        } as never,
        3,
        [
          makeMockFile('same-image-bytes', 'a.jpg'),
          makeMockFile('same-image-bytes', 'b.jpg'),
        ],
      ),
    ).rejects.toThrow(BadRequestException);

    expect(cloudConfig.uploadMultipleImagesToCloudinary).not.toHaveBeenCalled();
  });

  it('rejects updateRooms when existing images + new images exceed 10', async () => {
    prisma.phong.findFirst
      .mockResolvedValueOnce({
        id: 9,
        ten_phong: 'Phòng Sông',
        vi_tri_Id: 1,
        host_id: 3,
      })
      .mockResolvedValueOnce(null);
    prisma.hinhAnhPhong.count.mockResolvedValue(8);

    await expect(
      service.updateRooms({} as never, 3, 9, [
        makeMockFile('img-1', '1.jpg'),
        makeMockFile('img-2', '2.jpg'),
        makeMockFile('img-3', '3.jpg'),
      ]),
    ).rejects.toThrow(
      'Mỗi phòng tối đa 10 hình ảnh (hiện có 8 ảnh, chỉ có thể thêm tối đa 2 ảnh).',
    );

    expect(cloudConfig.uploadMultipleImagesToCloudinary).not.toHaveBeenCalled();
  });

  it('rejects addImagesToRoom when room already has 10 images', async () => {
    prisma.phong.findFirst.mockResolvedValue({ id: 9, host_id: 3 });
    prisma.hinhAnhPhong.count.mockResolvedValue(10);

    await expect(
      service.addImagesToRoom(9, [makeMockFile('new-img', 'new.jpg')], 3),
    ).rejects.toThrow(
      'Mỗi phòng tối đa 10 hình ảnh. Phòng hiện đã đủ 10 ảnh, vui lòng xóa bớt ảnh cũ trước khi thêm mới.',
    );

    expect(cloudConfig.uploadMultipleImagesToCloudinary).not.toHaveBeenCalled();
  });

  it('rejects addImagesToRoom when batch contains duplicate images', async () => {
    prisma.phong.findFirst.mockResolvedValue({ id: 9, host_id: 3 });
    prisma.hinhAnhPhong.count.mockResolvedValue(2);

    await expect(
      service.addImagesToRoom(
        9,
        [
          makeMockFile('dup-bytes', 'copy1.jpg'),
          makeMockFile('dup-bytes', 'copy2.jpg'),
        ],
        3,
      ),
    ).rejects.toThrow(
      'Danh sách tải lên có hình ảnh bị trùng lặp. Vui lòng bỏ chọn ảnh giống nhau.',
    );

    expect(cloudConfig.uploadMultipleImagesToCloudinary).not.toHaveBeenCalled();
  });

  it('creates room with pending status (D3: chờ Admin duyệt) and validated pet policy (P1-8)', async () => {
    const tx = {
      phong: {
        create: jest.fn().mockResolvedValue({ id: 77, ten_phong: 'Villa Pet' }),
        findUniqueOrThrow: jest.fn().mockResolvedValue({
          id: 77,
          ten_phong: 'Villa Pet',
          trang_thai: 'pending',
          cho_phep_thu_cung: true,
          so_thu_cung_toi_da: 2,
        }),
      },
    };
    (prisma as Record<string, unknown>).$transaction = jest.fn((cb) => cb(tx));
    prisma.phong.findFirst.mockResolvedValue(null);
    prisma.viTri.findFirst.mockResolvedValue({ id: 1 });
    prisma.loaiHinhKinhDoanh.findFirst.mockResolvedValue({ id: 1 });

    const created = await service.createRoom(
      {
        ten_phong: 'Villa Pet',
        khach: 4,
        phong_ngu: 2,
        giuong: 2,
        phong_tam: 2,
        mo_ta: 'Thân thiện thú cưng',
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
        loai_hinh_id: 1,
      },
      3,
    );

    expect(tx.phong.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          trang_thai: 'pending',
          cho_phep_thu_cung: true,
          so_thu_cung_toi_da: 2,
        }),
      }),
    );
    expect(created.trang_thai).toBe('pending');
  });

  it('locks room inside $transaction during deleteRooms and blocks when active hold exists (P0-4)', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 9 }]),
      phong: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 9, ten_phong: 'Phòng A', host_id: 3 }),
        update: jest.fn(),
      },
      datPhong: {
        findFirst: jest.fn().mockResolvedValue({ id: 45 }),
      },
      binhLuan: { updateMany: jest.fn() },
    };
    (prisma as Record<string, unknown>).$transaction = jest.fn((cb) => cb(tx));

    await expect(
      service.deleteRooms(9, { userId: 3, roleId: 3 }),
    ).rejects.toThrow('phòng đang có lịch đặt');

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.phong.update).not.toHaveBeenCalled();

    tx.datPhong.findFirst.mockResolvedValueOnce(null);
    tx.phong.update.mockResolvedValueOnce({ id: 9, isDeleted: true });
    const deleted = await service.deleteRooms(9, { userId: 3, roleId: 3 });
    expect(deleted.item.isDeleted).toBe(true);
    expect(tx.binhLuan.updateMany).toHaveBeenCalledTimes(1);
  });

  it('findAllRoomsAdmin preserves all statuses while findAllRooms enforces approved only', async () => {
    prisma.phong.findMany.mockResolvedValue([
      {
        id: 1,
        ten_phong: 'Phòng chờ duyệt',
        trang_thai: 'pending',
        BinhLuan: [],
      },
      {
        id: 2,
        ten_phong: 'Phòng đã duyệt',
        trang_thai: 'approved',
        BinhLuan: [],
      },
    ]);
    prisma.phong.count.mockResolvedValue(2);

    const adminRes = await service.findAllRoomsAdmin({ page: 1, pageSize: 10 });
    expect(adminRes.items).toHaveLength(2);
    expect(adminRes.totalItem).toBe(2);
    const adminCall = prisma.phong.findMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
    };
    expect(adminCall.where.trang_thai).toBeUndefined();

    prisma.phong.findMany.mockResolvedValueOnce([
      {
        id: 2,
        ten_phong: 'Phòng đã duyệt',
        trang_thai: 'approved',
        BinhLuan: [],
      },
    ]);
    prisma.phong.count.mockResolvedValueOnce(1);

    const publicRes = await service.findAllRooms({
      page: 1,
      pageSize: 10,
      trang_thai: 'pending',
    } as never);
    expect(publicRes.items).toHaveLength(1);
    const publicCall = prisma.phong.findMany.mock.calls[1][0] as {
      where: Record<string, unknown>;
    };
    expect(publicCall.where.trang_thai).toBe('approved');
  });

  it('thông báo lỗi upload hiển thị tiếng Việt có dấu', async () => {
    const callback = jest.fn();
    cloudConfig.multerImageOptions.fileFilter(
      {} as Express.Request,
      { mimetype: 'application/pdf' } as Express.Multer.File,
      callback,
    );
    expect((callback.mock.calls[0][0] as Error).message).toBe(
      'Chỉ nhận file hình ảnh',
    );

    await expect(
      cloudConfig.uploadImageToCloudinary({} as Express.Multer.File),
    ).rejects.toThrow('Vui lòng gửi file hình ảnh');
  });

  it('deleteImageFromRoom không xóa bản ghi ảnh khi hạng phòng vẫn đang dùng ảnh đó', async () => {
    const tx = {
      hinhAnhPhong: {
        delete: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
      },
      hinhAnhLoaiPhong: { count: jest.fn().mockResolvedValue(1) },
      hinhAnh: { delete: jest.fn() },
    };
    prisma.phong.findFirst.mockResolvedValue({ id: 9, hinh_anh: null });
    (prisma.hinhAnhPhong as Record<string, jest.Mock>).findUnique = jest
      .fn()
      .mockResolvedValue({
        ma_phong: 9,
        ma_hinh_anh: 55,
        la_anh_dai_dien: false,
        HinhAnh: {
          id: 55,
          url_anh: 'https://res.cloudinary.com/x/image/upload/v1/airbnb/a.jpg',
        },
      });
    (prisma as Record<string, unknown>).$transaction = jest.fn(
      (fn: (t: typeof tx) => unknown) => fn(tx),
    );

    await service.deleteImageFromRoom(9, 55, { userId: 3, roleId: 3 } as never);

    expect(tx.hinhAnhPhong.delete).toHaveBeenCalledTimes(1);
    expect(tx.hinhAnh.delete).not.toHaveBeenCalled();
    expect(cloudConfig.deleteImageFromCloudinary).not.toHaveBeenCalled();
  });

  describe('getManageableRoomTypes (hạng phòng tạm ngưng chỉ cho chủ khách sạn/admin)', () => {
    let loaiPhong: { findMany: jest.Mock };

    beforeEach(() => {
      loaiPhong = { findMany: jest.fn().mockResolvedValue([]) };
      (prisma as Record<string, unknown>).loaiPhong = loaiPhong;
    });

    it('chủ khách sạn nhận cả hạng phòng tạm ngưng', async () => {
      prisma.phong.findFirst
        .mockResolvedValueOnce({ id: 9 })
        .mockResolvedValueOnce({
          id: 9,
          ten_phong: 'Hotel',
          LoaiHinhKinhDoanh: {
            id: 4,
            ten_loai: 'Khách sạn',
            ho_tro_loai_phong: true,
          },
        });

      await service.getManageableRoomTypes(9, {
        userId: 3,
        roleId: 3,
      } as never);

      expect(prisma.phong.findFirst.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          where: { id: 9, isDeleted: false, host_id: 3 },
        }),
      );
      const where = loaiPhong.findMany.mock.calls[0][0].where as Record<
        string,
        unknown
      >;
      expect(where.trang_thai).toBeUndefined();
    });

    it('từ chối host không sở hữu khách sạn', async () => {
      prisma.phong.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.getManageableRoomTypes(9, { userId: 99, roleId: 3 } as never),
      ).rejects.toThrow(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền quản lý',
      );
      expect(loaiPhong.findMany).not.toHaveBeenCalled();
    });

    it('API công khai chỉ trả hạng phòng đang mở bán', async () => {
      prisma.phong.findFirst.mockResolvedValueOnce({
        id: 9,
        ten_phong: 'Hotel',
        LoaiHinhKinhDoanh: {
          id: 4,
          ten_loai: 'Khách sạn',
          ho_tro_loai_phong: true,
        },
      });

      await service.getRoomTypes(9);

      const where = loaiPhong.findMany.mock.calls[0][0].where as Record<
        string,
        unknown
      >;
      expect(where.trang_thai).toBe('ACTIVE');
    });
  });

  describe('setPrimaryRoomTypeImage', () => {
    const url = 'https://res.cloudinary.com/x/image/upload/v1/airbnb/rt.jpg';
    let tx: {
      hinhAnhLoaiPhong: { updateMany: jest.Mock; update: jest.Mock };
      loaiPhong: { update: jest.Mock };
    };

    beforeEach(() => {
      tx = {
        hinhAnhLoaiPhong: {
          updateMany: jest.fn(),
          update: jest.fn().mockResolvedValue({
            ma_loai_phong: 12,
            ma_hinh_anh: 902,
            la_anh_dai_dien: true,
            HinhAnh: { id: 902, url_anh: url },
          }),
        },
        loaiPhong: { update: jest.fn() },
      };
      (prisma as Record<string, unknown>).loaiPhong = {
        findFirst: jest.fn().mockResolvedValue({ id: 12 }),
      };
      (prisma as Record<string, unknown>).hinhAnhLoaiPhong = {
        findUnique: jest.fn().mockResolvedValue({
          ma_loai_phong: 12,
          ma_hinh_anh: 902,
          la_anh_dai_dien: false,
          HinhAnh: { id: 902, url_anh: url },
        }),
      };
      (prisma as Record<string, unknown>).$transaction = jest.fn(
        (fn: (t: typeof tx) => unknown) => fn(tx),
      );
    });

    it('đặt ảnh đại diện mới, bỏ cờ ảnh cũ và đồng bộ ảnh bìa hạng phòng', async () => {
      prisma.phong.findFirst.mockResolvedValue({ id: 401 });

      const res = await service.setPrimaryRoomTypeImage(401, 12, 902, {
        userId: 9,
        roleId: 3,
      } as never);

      expect(prisma.phong.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 401,
            host_id: 9,
            isDeleted: false,
          }),
        }),
      );
      expect(tx.hinhAnhLoaiPhong.updateMany).toHaveBeenCalledWith({
        where: { ma_loai_phong: 12, la_anh_dai_dien: true },
        data: { la_anh_dai_dien: false },
      });
      expect(tx.loaiPhong.update).toHaveBeenCalledWith({
        where: { id: 12 },
        data: { hinh_anh: url },
      });
      expect(res.message).toBe('Đặt ảnh đại diện cho hạng phòng thành công');
      expect(res.item.la_anh_dai_dien).toBe(true);
    });

    it('từ chối khi host không sở hữu khách sạn', async () => {
      prisma.phong.findFirst.mockResolvedValue(null);

      await expect(
        service.setPrimaryRoomTypeImage(401, 12, 902, {
          userId: 99,
          roleId: 3,
        } as never),
      ).rejects.toThrow(
        'Không tìm thấy chỗ nghỉ hoặc bạn không có quyền cập nhật',
      );
      expect(tx.hinhAnhLoaiPhong.updateMany).not.toHaveBeenCalled();
    });

    it('từ chối khi ảnh không thuộc hạng phòng', async () => {
      prisma.phong.findFirst.mockResolvedValue({ id: 401 });
      (
        (prisma as Record<string, unknown>).hinhAnhLoaiPhong as {
          findUnique: jest.Mock;
        }
      ).findUnique.mockResolvedValue(null);

      await expect(
        service.setPrimaryRoomTypeImage(401, 12, 999, {
          userId: 9,
          roleId: 3,
        } as never),
      ).rejects.toThrow(
        'Hình ảnh không thuộc hạng phòng này hoặc không tồn tại',
      );
      expect(tx.loaiPhong.update).not.toHaveBeenCalled();
    });
  });
});
