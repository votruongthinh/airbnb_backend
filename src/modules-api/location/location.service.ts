import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import {
  deleteImageFromCloudinary,
  uploadImageToCloudinary,
} from 'src/common/multer/cloud.config';
import { buildQueryPrismaLocation } from 'src/common/helpers/location-query';
import { scoreLocationSearchMatch } from 'src/common/helpers/room-query';
import { LocationDto } from './dto/location.dto';
import { UpdateLocationDto } from './dto/update-location.dto';
import { QueryLocationDto } from './dto/query-location.dto';

const publicLocationRoomWhere = {
  isDeleted: false,
  trang_thai: 'approved' as const,
  NguoiDung: {
    isDeleted: false,
    roleId: 3,
  },
};

@Injectable()
export class LocationService {
  private readonly logger = new Logger(LocationService.name);

  constructor(private readonly prisma: PrismaService) {}

  async createLocation(body: LocationDto, file?: Express.Multer.File) {
    const { ten_vi_tri, tinh_thanh, quoc_gia } = body;

    if (!ten_vi_tri || !tinh_thanh || !quoc_gia) {
      throw new BadRequestException(
        'Tên vị trí, tỉnh thành và quốc gia không được để trống',
      );
    }

    const existingLocation = await this.prisma.viTri.findFirst({
      where: {
        ten_vi_tri: ten_vi_tri,
        tinh_thanh: tinh_thanh,
        quoc_gia: quoc_gia,
        isDeleted: false,
      },
    });

    if (existingLocation) {
      throw new BadRequestException('Tên vị trí đã tồn tại');
    }

    if (file && !file.mimetype.startsWith('image/')) {
      throw new BadRequestException('File phải là hình ảnh');
    }

    const hinhAnh = file ? await uploadImageToCloudinary(file) : undefined;

    return this.prisma.viTri.create({
      data: {
        ten_vi_tri: ten_vi_tri,
        tinh_thanh: tinh_thanh,
        quoc_gia: quoc_gia,
        hinh_anh: hinhAnh,
        vi_do_trung_tam: body.vi_do_trung_tam,
        kinh_do_trung_tam: body.kinh_do_trung_tam,
      },
    });
  }

  async findAllLocation(query: QueryLocationDto) {
    const { skip, page, pageSize, where, hasPagination, take } =
      buildQueryPrismaLocation(query);
    const searchQuery = query.q?.trim();

    if (searchQuery) {
      const candidates = await this.prisma.viTri.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: {
          Phong: {
            where: publicLocationRoomWhere,
          },
        },
      });
      const ranked = candidates
        .map((location) => ({
          location,
          score: scoreLocationSearchMatch(location, searchQuery),
        }))
        .filter((entry) => entry.score > 0)
        .sort(
          (a, b) =>
            b.score - a.score ||
            b.location.Phong.length - a.location.Phong.length ||
            b.location.createdAt.getTime() - a.location.createdAt.getTime(),
        )
        .map((entry) => entry.location);

      const totalItem = ranked.length;
      const items = hasPagination ? ranked.slice(skip, skip + take) : ranked;
      const totalPage = hasPagination ? Math.ceil(totalItem / pageSize) : 1;

      return {
        message: 'Lấy danh sách vị trí thành công',
        totalItem,
        totalPage,
        page: hasPagination ? page : 1,
        pageSize: hasPagination ? pageSize : totalItem,
        items,
      };
    }

    if (query.sort === 'popular') {
      return this.findPopularLocations({
        where,
        skip,
        take,
        page,
        pageSize,
        hasPagination,
      });
    }

    const queryOptions: any = {
      where,
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        Phong: {
          where: publicLocationRoomWhere,
        },
      },
    };

    if (hasPagination) {
      queryOptions.skip = skip;
      queryOptions.take = take;
    }

    const [items, totalItem] = await Promise.all([
      this.prisma.viTri.findMany(queryOptions),
      this.prisma.viTri.count({ where }),
    ]);

    const totalPage = hasPagination ? Math.ceil(totalItem / pageSize) : 1;

    return {
      message: 'Lấy danh sách vị trí thành công',
      totalItem,
      totalPage,
      page: hasPagination ? page : 1,
      pageSize: hasPagination ? pageSize : totalItem,
      items,
    };
  }

  private async findPopularLocations({
    where,
    skip,
    take,
    page,
    pageSize,
    hasPagination,
  }: {
    where: Record<string, unknown>;
    skip: number;
    take: number;
    page: number;
    pageSize: number;
    hasPagination: boolean;
  }) {
    const locations = await this.prisma.viTri.findMany({
      where,
      include: {
        Phong: {
          where: publicLocationRoomWhere,
        },
      },
    });

    const activeRoomIds = locations.flatMap((location) =>
      location.Phong.filter((room) => !room.isDeleted).map((room) => room.id),
    );

    const bookingCountsByRoom = activeRoomIds.length
      ? await this.prisma.datPhong.groupBy({
          by: ['ma_phong'],
          where: {
            ma_phong: { in: activeRoomIds },
            isDeleted: false,
            trang_thai: { in: ['confirmed', 'checked_in', 'completed'] },
          },
          _count: { _all: true },
        })
      : [];
    const bookingCountByRoomId = new Map(
      bookingCountsByRoom.map((item) => [item.ma_phong, item._count._all]),
    );

    const rankedLocations = locations
      .map((location) => ({
        ...location,
        bookingCount: location.Phong.reduce(
          (total, room) => total + (bookingCountByRoomId.get(room.id) ?? 0),
          0,
        ),
      }))
      .sort(
        (first, second) =>
          second.bookingCount - first.bookingCount ||
          second.createdAt.getTime() - first.createdAt.getTime(),
      );

    const totalItem = rankedLocations.length;
    const items = hasPagination
      ? rankedLocations.slice(skip, skip + take)
      : rankedLocations;

    return {
      message: 'Lấy danh sách vị trí thịnh hành thành công',
      totalItem,
      totalPage: hasPagination ? Math.ceil(totalItem / pageSize) : 1,
      page: hasPagination ? page : 1,
      pageSize: hasPagination ? pageSize : totalItem,
      items,
    };
  }

  async findByIdLocation(id: number) {
    const item = await this.prisma.viTri.findFirst({
      where: {
        id: id,
        isDeleted: false,
      },
      include: {
        Phong: {
          where: publicLocationRoomWhere,
        },
      },
    });

    if (!item) {
      throw new BadRequestException('không tìm thấy vị trí');
    }

    return {
      message: 'Lấy chi tiết vị trí thành công',
      item,
    };
  }

  async updateLocation(
    body: UpdateLocationDto,
    id: number,
    file?: Express.Multer.File,
  ) {
    const existingLocation = await this.prisma.viTri.findFirst({
      where: {
        id: id,
        isDeleted: false,
      },
    });

    if (!existingLocation) {
      throw new BadRequestException('Không tìm thấy vị trí');
    }

    if (file && !file.mimetype.startsWith('image/')) {
      throw new BadRequestException('File phải là hình ảnh');
    }

    const updateData = Object.fromEntries(
      Object.entries({
        ten_vi_tri: body.ten_vi_tri,
        tinh_thanh: body.tinh_thanh,
        quoc_gia: body.quoc_gia,
        vi_do_trung_tam: body.vi_do_trung_tam,
        kinh_do_trung_tam: body.kinh_do_trung_tam,
      }).filter(([, value]) => value !== undefined),
    ) as Partial<
      Pick<
        UpdateLocationDto,
        | 'ten_vi_tri'
        | 'tinh_thanh'
        | 'quoc_gia'
        | 'vi_do_trung_tam'
        | 'kinh_do_trung_tam'
      >
    >;

    if (!Object.keys(updateData).length && !file) {
      throw new BadRequestException(
        'vui lòng gửi ít nhất 1 thông tin để cập nhật',
      );
    }

    const nextLocation = {
      ten_vi_tri: updateData.ten_vi_tri ?? existingLocation.ten_vi_tri,
      tinh_thanh: updateData.tinh_thanh ?? existingLocation.tinh_thanh,
      quoc_gia: updateData.quoc_gia ?? existingLocation.quoc_gia,
    };

    const duplicateLocation = await this.prisma.viTri.findFirst({
      where: {
        ten_vi_tri: nextLocation.ten_vi_tri,
        tinh_thanh: nextLocation.tinh_thanh,
        quoc_gia: nextLocation.quoc_gia,
        isDeleted: false,
        id: { not: id },
      },
    });

    if (duplicateLocation) {
      throw new BadRequestException('Tên vị trí đã tồn tại');
    }

    const oldImageUrl = existingLocation.hinh_anh;
    const hinhAnh = file ? await uploadImageToCloudinary(file) : undefined;

    const item = await this.prisma.viTri.update({
      where: { id: id },
      data: {
        ...updateData,
        ...(hinhAnh && { hinh_anh: hinhAnh }),
      },
    });

    if (hinhAnh && oldImageUrl && oldImageUrl !== hinhAnh) {
      try {
        await deleteImageFromCloudinary(oldImageUrl);
      } catch (error) {
        this.logger.error('Delete old location image failed:', error);
      }
    }

    return {
      message: 'Cập nhật vị trí thành công',
      item,
    };
  }

  async uploadImageLocation(id: number, file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('Vui lòng chọn file');
    }

    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException('File phải là hình ảnh');
    }

    const location = await this.prisma.viTri.findFirst({
      where: {
        id: id,
        isDeleted: false,
      },
    });

    if (!location) {
      throw new BadRequestException('Vị trí không tồn tại');
    }

    const hinhAnh = await uploadImageToCloudinary(file);

    return this.prisma.viTri.update({
      where: { id },
      data: {
        hinh_anh: hinhAnh,
      },
    });
  }

  async deleteLocation(id: number, userId = 0) {
    const existingLocation = await this.prisma.viTri.findFirst({
      where: {
        id: id,
        isDeleted: false,
      },
    });

    if (!existingLocation) {
      throw new BadRequestException('không tìm thấy id vị trí');
    }

    const activeRoomInLocation = await this.prisma.phong.findFirst({
      where: {
        vi_tri_Id: id,
        isDeleted: false,
      },
      select: { id: true },
    });

    if (activeRoomInLocation) {
      throw new BadRequestException(
        'Vị trí đang có phòng sử dụng, không thể xóa',
      );
    }

    const deletedLocation = await this.prisma.viTri.update({
      where: {
        id: id,
      },
      data: {
        isDeleted: true,
        deletedBy: userId,
        deletedAt: new Date(),
      },
    });

    return {
      message: 'Xóa vị trí thành công',
      item: deletedLocation,
    };
  }
}
