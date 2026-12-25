jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import { NotFoundException } from '@nestjs/common';
import { FavoriteService } from './favorite.service';

describe('FavoriteService — Multi-Photo Room Includes', () => {
  const createMockPrisma = () => ({
    nguoiDung: {
      findFirst: jest.fn(),
    },
    phong: {
      findFirst: jest.fn(),
    },
    yeuThich: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
    },
  });

  it('findAllFavorite includes HinhAnhPhong, ViTri, LoaiHinhKinhDoanh, BinhLuan and active LoaiPhong images', async () => {
    const prisma = createMockPrisma();
    prisma.nguoiDung.findFirst.mockResolvedValue({ id: 7, isDeleted: false });
    prisma.yeuThich.findMany.mockResolvedValue([]);

    const service = new FavoriteService(prisma as never);
    await service.findAllFavorite(7);

    expect(prisma.yeuThich.findMany).toHaveBeenCalledTimes(1);
    const args = prisma.yeuThich.findMany.mock.calls[0][0];
    expect(args.include.Phong.include).toMatchObject({
      ViTri: true,
      LoaiHinhKinhDoanh: true,
      BinhLuan: {
        where: { isDeleted: false },
      },
      HinhAnhPhong: {
        include: { HinhAnh: true },
        orderBy: { thu_tu: 'asc' },
      },
      LoaiPhong: {
        where: { isDeleted: false, trang_thai: 'ACTIVE' },
        include: {
          HinhAnhLoaiPhong: {
            include: { HinhAnh: true },
            orderBy: { thu_tu: 'asc' },
          },
        },
      },
    });
  });

  it('findOneFavorite includes full room image relations and throws NotFoundException when absent', async () => {
    const prisma = createMockPrisma();
    prisma.nguoiDung.findFirst.mockResolvedValue({ id: 7, isDeleted: false });
    prisma.yeuThich.findFirst.mockResolvedValueOnce({ id: 3, ma_phong: 22 });

    const service = new FavoriteService(prisma as never);
    const item = await service.findOneFavorite(3, 7);
    expect(item).toEqual({ id: 3, ma_phong: 22 });

    const args = prisma.yeuThich.findFirst.mock.calls[0][0];
    expect(args.include.Phong.include.HinhAnhPhong).toEqual({
      include: { HinhAnh: true },
      orderBy: { thu_tu: 'asc' },
    });

    prisma.yeuThich.findFirst.mockResolvedValueOnce(null);
    await expect(service.findOneFavorite(999, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
