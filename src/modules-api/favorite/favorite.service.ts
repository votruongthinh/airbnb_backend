import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { BodyFavoriteDto } from './dto/create-favorite.dto';
import { PrismaService } from "src/modules-system/prisma/prisma.service";
const activePublicFavoriteRoomWhere = {
  isDeleted: false,
  trang_thai: 'approved' as const,
  NguoiDung: {
    isDeleted: false,
    roleId: 3,
  },
};

const favoriteRoomInclude = {
  ViTri: true,
  LoaiHinhKinhDoanh: true,
  BinhLuan: {
    where: { isDeleted: false },
    select: {
      sao_binh_luan: true,
      isDeleted: true,
    },
  },
  HinhAnhPhong: {
    include: {
      HinhAnh: true,
    },
    orderBy: {
      thu_tu: 'asc' as const,
    },
  },
  LoaiPhong: {
    where: {
      isDeleted: false,
      trang_thai: 'ACTIVE' as const,
    },
    include: {
      HinhAnhLoaiPhong: {
        include: {
          HinhAnh: true,
        },
        orderBy: {
          thu_tu: 'asc' as const,
        },
      },
    },
    orderBy: [{ thu_tu: 'asc' as const }, { gia_tien: 'asc' as const }],
  },
};

@Injectable()
export class FavoriteService {
  constructor(private prisma: PrismaService) { }

  async create(body: BodyFavoriteDto, user: number) {

    const userExist = await this.prisma.nguoiDung.findFirst({
      where: {
        id: user,
        isDeleted: false,
      }

    })
    if (!userExist) {
      throw new NotFoundException(
        "Người dùng không tồn tại"
      )
    }
    // kiểm tra phòng có tồn tại và đang hiển thị công khai không
    const roomExist = await this.prisma.phong.findFirst({
      where: {
        id: body.ma_phong,
        ...activePublicFavoriteRoomWhere,
      }
    })
    if (!roomExist) {
      throw new NotFoundException("Phòng không tồn tại");
    }
    //kiểm tra phòng có được yêu thích chưa
    const favoriteExist = await this.prisma.yeuThich.findFirst({
      where: { ma_nguoi_dung: user, ma_phong: body.ma_phong }
    })

    if (favoriteExist) {
      throw new ConflictException("Phòng đã có trong danh sách yêu thích");
    }
    //4/ thêm vào danh sách yêu thích
    return await this.prisma.yeuThich.create({
      data: {
        ma_nguoi_dung: user, ma_phong: body.ma_phong
      }
    })
  }

  async findAllFavorite(user: number) {
    const userExist = await this.prisma.nguoiDung.findFirst({
      where: {
        id: user,
        isDeleted: false,
      }
    })
    if (!userExist) {
      throw new NotFoundException("Người dùng không tồn tại");
    }
    const favorite = await this.prisma.yeuThich.findMany({
      where: {
        ma_nguoi_dung: user,
        Phong: activePublicFavoriteRoomWhere,
      },
      include: {
        Phong: {
          include: favoriteRoomInclude,
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
    return favorite;
  }

  async findOneFavorite(id: number, user: number) {
    const userExist = await this.prisma.nguoiDung.findFirst({
      where: {
        id: user,
        isDeleted: false,
      }
    })
    if (!userExist) {
      throw new NotFoundException("người dùng không tồn tại");
    }
    const favoriteExist = await this.prisma.yeuThich.findFirst({
      where: {
        id: id,
        ma_nguoi_dung: user,
        Phong: activePublicFavoriteRoomWhere,
      },
      include: {
        Phong: {
          include: favoriteRoomInclude,
        },
      },
    });
    if (!favoriteExist) {
      throw new NotFoundException("không tìm thấy phòng yêu thích");
    }
    return favoriteExist;
  }



  async deleteFavorite(id: number, user: number) {
    const favoriteExist = await this.prisma.yeuThich.findFirst({
      where: {
        id: id,
        ma_nguoi_dung: user
      }
    })
    if (!favoriteExist) {
      throw new NotFoundException("không tìm thấy phòng yêu thích");
    }
    const deleteFavorite = await this.prisma.yeuThich.delete({
      where: {
        id: id
      }
    })
    return deleteFavorite
  }
}
