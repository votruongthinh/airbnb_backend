import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { BodyCommentDto } from './dto/body-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import type { AuthUser } from 'src/common/types/auth-user.type';
import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import { QueryHostCommentDto } from './dto/query-host-comment.dto';

const commentAuthorSelect = {
  id: true,
  name: true,
  avatar: true,
} as const;

@Injectable()
export class CommentsService {
  constructor(private prisma: PrismaService) { }

  async createComments(body: BodyCommentDto, userId: number) {
    const { ma_phong, dat_phong_id, noi_dung, sao_binh_luan } = body;
    const trimmedContent = noi_dung.trim();
    if (!trimmedContent) {
      throw new BadRequestException('Nội dung đánh giá không được để trống');
    }

    const roomExist = await this.prisma.phong.findFirst({
      where: {
        id: ma_phong,
        isDeleted: false,
        trang_thai: 'approved',
        NguoiDung: {
          isDeleted: false,
          roleId: 3,
        },
      },
      include: {
        NguoiDung: {
          select: commentAuthorSelect,
        },
      },
    });
    if (!roomExist) {
      throw new BadRequestException('không tìm thấy mã phòng');
    }

    const userExist = await this.prisma.nguoiDung.findFirst({
      where: {
        id: userId,
        isDeleted: false,
      },
    });
    if (!userExist) {
      throw new BadRequestException('người dùng không tồn tại');
    }

    if (!Number.isInteger(dat_phong_id) || dat_phong_id < 1) {
      throw new BadRequestException(
        'Vui lòng chọn đơn đặt phòng đã hoàn thành để đánh giá',
      );
    }

    const now = new Date();
    const targetBooking = await this.prisma.datPhong.findFirst({
      where: {
        id: dat_phong_id,
        ma_phong,
        ma_nguoi_dat: userId,
        isDeleted: false,
        trang_thai: 'completed',
        ThanhToan: {
          some: {
            isDeleted: false,
            trang_thai: 'PAID',
          },
        },
      },
      select: { id: true },
    });

    if (!targetBooking) {
      throw new BadRequestException(
        'Bạn chỉ có thể đánh giá đơn đặt phòng của mình đã hoàn thành lưu trú',
      );
    }

    const existingForBooking = await this.prisma.binhLuan.findFirst({
      where: {
        dat_phong_id,
        isDeleted: false,
      },
      select: { id: true },
    });

    if (existingForBooking) {
      throw new BadRequestException(
        'Bạn đã đánh giá cho đơn đặt phòng này rồi',
      );
    }

    let newComment;
    try {
      newComment = await this.prisma.binhLuan.create({
        data: {
          ma_phong,
          ma_nguoi_binh_luan: userId,
          dat_phong_id: targetBooking.id,
          ngay_binh_luan: now,
          noi_dung: trimmedContent,
          sao_binh_luan,
        },
        include: {
          NguoiDung: {
            select: commentAuthorSelect,
          },
        },
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: unknown }).code === 'P2002'
      ) {
        throw new BadRequestException(
          'Bạn đã đánh giá cho đơn đặt phòng này rồi',
        );
      }
      throw error;
    }

    return {
      message: 'tạo bình luận thành công',
      newComment,
    };
  }

  async findAllComments(query: QueryHostCommentDto = {}) {
    const hasPagination =
      query.page !== undefined || query.pageSize !== undefined;
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 15));
    const search = query.search?.trim();

    const where: Prisma.BinhLuanWhereInput = {
      isDeleted: false,
    };

    if (query.ma_phong !== undefined) {
      where.ma_phong = query.ma_phong;
    }

    if (query.sao_binh_luan !== undefined) {
      where.sao_binh_luan = query.sao_binh_luan;
    }

    if (search) {
      where.OR = [
        { noi_dung: { contains: search } },
        { NguoiDung: { name: { contains: search } } },
        { Phong: { ten_phong: { contains: search } } },
      ];
    }

    const orderBy: Prisma.BinhLuanOrderByWithRelationInput =
      query.sort === 'rating_desc'
        ? { sao_binh_luan: 'desc' }
        : query.sort === 'rating_asc'
          ? { sao_binh_luan: 'asc' }
          : { id: 'desc' };

    const [items, totalItem, aggregate] = await Promise.all([
      this.prisma.binhLuan.findMany({
        where,
        orderBy,
        ...(hasPagination
          ? { skip: (page - 1) * pageSize, take: pageSize }
          : {}),
        include: {
          NguoiDung: {
            select: {
              id: true,
              name: true,
              email: true,
              avatar: true,
            },
          },
          Phong: true,
        },
      }),
      this.prisma.binhLuan.count({ where }),
      this.prisma.binhLuan.aggregate({
        where,
        _avg: { sao_binh_luan: true },
      }),
    ]);

    return {
      message: 'Lấy tất cả bình luận thành công',
      totalItem,
      totalPage: hasPagination ? Math.ceil(totalItem / pageSize) : 1,
      page: hasPagination ? page : 1,
      pageSize: hasPagination ? pageSize : totalItem,
      averageRating: aggregate._avg.sao_binh_luan ?? 0,
      items,
      findAllComment: items,
    };
  }

  async findHostComments(hostId: number, query: QueryHostCommentDto) {
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, query.pageSize ?? 9));
    const search = query.search?.trim();
    const where: Prisma.BinhLuanWhereInput = {
      isDeleted: false,
      Phong: {
        host_id: hostId,
        isDeleted: false,
      },
    };

    if (query.ma_phong !== undefined) {
      where.ma_phong = query.ma_phong;
    }

    if (query.sao_binh_luan !== undefined) {
      where.sao_binh_luan = query.sao_binh_luan;
    }

    if (search) {
      where.OR = [
        { noi_dung: { contains: search } },
        { NguoiDung: { name: { contains: search } } },
        { Phong: { ten_phong: { contains: search } } },
      ];
    }

    const orderBy: Prisma.BinhLuanOrderByWithRelationInput =
      query.sort === 'rating_desc'
        ? { sao_binh_luan: 'desc' }
        : query.sort === 'rating_asc'
          ? { sao_binh_luan: 'asc' }
          : { ngay_binh_luan: 'desc' };

    const [items, totalItem, aggregate] = await Promise.all([
      this.prisma.binhLuan.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          NguoiDung: {
            select: {
              id: true,
              name: true,
              email: true,
              avatar: true,
            },
          },
          Phong: true,
        },
      }),
      this.prisma.binhLuan.count({ where }),
      this.prisma.binhLuan.aggregate({
        where,
        _avg: { sao_binh_luan: true },
      }),
    ]);

    return {
      message: 'Lấy đánh giá các phòng của host thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      averageRating: aggregate._avg.sao_binh_luan ?? 0,
      items,
    };
  }

  async update(id: number, body: UpdateCommentDto, user: AuthUser) {
    const { noi_dung, sao_binh_luan } = body;
    const contentExist = await this.prisma.binhLuan.findFirst({
      where: {
        id: id,
        isDeleted: false,
      },
    });
    if (!contentExist) {
      throw new BadRequestException('không tồn tại id bình luận này');
    }

    if (user.roleId !== 1 && contentExist.ma_nguoi_binh_luan !== user.userId) {
      throw new ForbiddenException('bạn không có quyền sửa bình luận này');
    }

    const trimmedContent = noi_dung?.trim();
    if (noi_dung !== undefined && !trimmedContent) {
      throw new BadRequestException('Nội dung bình luận không được để trống');
    }

    if (trimmedContent === undefined && sao_binh_luan === undefined) {
      throw new BadRequestException('không có dữ liệu để cập nhật');
    }

    const updateComment = await this.prisma.binhLuan.update({
      where: {
        id,
      },
      data: {
        noi_dung: trimmedContent,
        sao_binh_luan,
      },
      include: {
        NguoiDung: {
          select: commentAuthorSelect,
        },
      },
    });

    return {
      message: 'cập nhật bình luận thành công',
      updateComment,
    };
  }

  async deleteComments(id: number, user: AuthUser) {
    const commentExist = await this.prisma.binhLuan.findFirst({
      where: {
        id,
        isDeleted: false,
      },
    });
    if (!commentExist) {
      throw new BadRequestException('không tìm thấy id bình luận này');
    }
    if (user.roleId !== 1 && commentExist.ma_nguoi_binh_luan !== user.userId) {
      throw new ForbiddenException('bạn không quyền xóa bình luận này');
    }
    const deletedComment = await this.prisma.binhLuan.update({
      where: {
        id,
      },
      data: {
        isDeleted: true,
        deletedBy: user.userId,
        deletedAt: new Date(),
        dat_phong_id: null,
      },
    });
    return {
      message: 'xóa bình luận thành công',
      deletedComment,
    };
  }

  async getCommentsByRoom(id: number) {
    const roomExits = await this.prisma.phong.findFirst({
      where: {
        id,
        isDeleted: false,
      },
    });
    if (!roomExits) {
      throw new BadRequestException('không tồn tại phòng');
    }
    const comment = await this.prisma.binhLuan.findMany({
      where: {
        ma_phong: id,
        isDeleted: false,
      },
      orderBy: {
        id: 'desc',
      },
      include: {
        NguoiDung: {
          select: commentAuthorSelect,
        },
      },
    });
    return {
      message: 'lấy bình thuận theo mã phòng thành công',
      comment,
    };
  }
}
