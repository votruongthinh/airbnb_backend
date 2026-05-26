import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { BodyCommentDto } from './dto/body-comment.dto';
import { UpdateCommentDto } from './dto/update-comment.dto';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';


@Injectable()
export class CommentsService {
  constructor(private prisma: PrismaService) { }

  async createComments(body: BodyCommentDto, userId: number) {
    const { ma_phong, ngay_binh_luan, noi_dung, sao_binh_luan } = body;
    const roomExist = await this.prisma.phong.findFirst({
      where: {
        id: ma_phong
      }
    })
    if (!roomExist) {
      throw new BadRequestException('không tìm thấy mã phòng')
    }

    const userExist = await this.prisma.nguoiDung.findFirst({
      where: {
        id: userId,
      }
    })
    if (!userExist) {
      throw new BadRequestException('người dùng không tồn tại')
    }

    const bookingExist = await this.prisma.datPhong.findFirst({
      where: {
        ma_phong,
        ma_nguoi_dat: userId,
      }
    })
    if (!bookingExist) {
      throw new BadRequestException('Bạn chưa đặt phòng nên không thể bình luận')
    }

    const newComment = await this.prisma.binhLuan.create({
      data: {
        ma_phong,
        ma_nguoi_binh_luan: userId,
        ngay_binh_luan: new Date(ngay_binh_luan),
        noi_dung,
        sao_binh_luan
      }
    })

    return {
      message: 'tạo bình luận thành công',
      newComment
    };
  }

  async findAllComments() {
    const findAllComment = await this.prisma.binhLuan.findMany({
      orderBy: {
        id: 'desc'
      },
      include: {
        NguoiDung: {
          select: {
            id: true,
            name: true,
            email: true,
            avatar: true
          }
        },
        Phong: true
      }

    })
    return {
      message: 'lấy tất cả bình luận thành công',
      findAllComment
    };
  }


  async update(id: number, body: UpdateCommentDto, userId: number) {
    const { noi_dung, sao_binh_luan } = body
    const contentExist = await this.prisma.binhLuan.findFirst({
      where: {
        id: id,
        isDeleted: false
      }
    })
    if (!contentExist) {
      throw new BadRequestException('không tồn tại id bình luận này')
    }

    if (contentExist.ma_nguoi_binh_luan !== userId) {
      throw new ForbiddenException('bạn không có quyền sửa bình luận này')
    }

    if (!noi_dung && sao_binh_luan === undefined) {
      throw new BadRequestException('không có dữ liệu để cập nhật')
    }

    const updateComment = await this.prisma.binhLuan.update({
      where: {
        id
      },
      data: {
        noi_dung,
        sao_binh_luan
      }
    })

    return {
      message: 'cập nhật bình luận thành công',
      updateComment
    }
  }

  async deleteComments(id: number, userId: number) {
    const commentExist = await this.prisma.binhLuan.findFirst({
      where: {
        id,
        isDeleted: false
      }
    })
    if (!commentExist) {
      throw new BadRequestException('không tìm thấy id bình luận này')
    }
    if (commentExist.ma_nguoi_binh_luan !== userId) {
      throw new ForbiddenException('bạn không quyền xóa bình luận này')
    }
    const hardDelete = await this.prisma.binhLuan.delete({
      where: {
        id
      }
    })
    return {
      message: "xóa bình luận thành công",
      hardDelete
    }
  }

  async getCommentsByRoom(id: number) {
    const roomExits = await this.prisma.phong.findFirst({
      where: {
        id,
        isDeleted: false,
      }
    })
    if (!roomExits) {
      throw new BadRequestException('không tồn tại phòng')
    }
    const comment = await this.prisma.binhLuan.findMany({
      where: {
        ma_phong: id,
        isDeleted: false
      }
    })
    return {
      message: 'lấy bình thuận theo mã phòng thành công',
      comment
    }

  }
}
