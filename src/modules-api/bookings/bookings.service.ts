import { BadRequestException, Injectable } from '@nestjs/common';
import { BookingBodyDto } from './dto/bookingBody.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';

@Injectable()
export class BookingsService {
  constructor(private prisma: PrismaService) { }

  async createBooking(body: BookingBodyDto, userId: number) {
    const { ma_phong, ngay_den, ngay_di, so_luong_khach } = body;
    const checkIn = new Date(ngay_den);
    const checkOut = new Date(ngay_di);

    if (checkIn >= checkOut) {
      throw new BadRequestException('Ngày đi phải lớn hơn ngày đến');
    }

    const roomExist = await this.prisma.phong.findFirst({
      where: {
        id: ma_phong,
        isDeleted: false,
      },
    });

    if (!roomExist) {
      throw new BadRequestException(
        'không tìm thấy phòng',
      );
    }

    if (roomExist.khach !== null &&
      so_luong_khach > roomExist.khach) {
      throw new BadRequestException(
        'vượt quá số lượng khách cho phép'
      )
    }

    const isBooked = await this.prisma.datPhong.findFirst({
      where: {
        ma_phong,
        isDeleted: false,
        AND: [
          { ngay_den: { lt: checkOut } },
          { ngay_di: { gt: checkIn } },
        ],
      },
    });

    if (isBooked) {
      throw new BadRequestException(
        'Phòng đã được đặt trong khoảng thời gian này',
      );
    }

    const createNewBooking = await this.prisma.datPhong.create({
      data: {
        ma_phong,
        ngay_den: checkIn,
        ngay_di: checkOut,
        so_luong_khach,
        ma_nguoi_dat: userId,
      },
    });
    return {
      message: "tạo mới đặt phòng thành công ",
      createNewBooking
    }
  }

  async findAllBookings() {
    const findAll = await this.prisma.datPhong.findMany({
      orderBy: {
        id: 'desc',
      },
      include: {
        Phong: true,
      },
    });

    return findAll;
  }

  async findOneBookings(id: number, userId: number) {
    const checkBooking = await this.prisma.datPhong.findFirst({
      where: {
        id,
        isDeleted: false,
      },
      include: {
        Phong: true,
      },
    });

    if (!checkBooking) {
      throw new BadRequestException('không tìm thấy id của phòng đã đặt');
    }
    if (checkBooking.ma_nguoi_dat !== userId) {
      throw new BadRequestException(
        'bạn không có quyền xem booking này',
      );
    }
    return {
      message: `lấy thành công id: ${id} của phòng đã đặt`,
      checkBooking,
    };
  }

  async updateBookings(
    id: number,
    body: UpdateBookingDto,
    userId: number,
  ) {
    const bookingExist = await this.prisma.datPhong.findFirst({
      where: {
        id,
        isDeleted: false,
      },
    });

    if (!bookingExist) {
      throw new BadRequestException(
        'Không tìm thấy booking',
      );
    }

    // kiểm tra quyền
    if (bookingExist.ma_nguoi_dat !== userId) {
      throw new BadRequestException(
        'Bạn không có quyền cập nhật booking này',
      );
    }

    // xử lý ngày
    const ngayDen = body.ngay_den
      ? new Date(body.ngay_den)
      : bookingExist.ngay_den;

    const ngayDi = body.ngay_di
      ? new Date(body.ngay_di)
      : bookingExist.ngay_di;

    // validate ngày
    if (ngayDi <= ngayDen) {
      throw new BadRequestException(
        'Ngày đi phải lớn hơn ngày đến',
      );
    }

    // data update
    const updateData = {
      ...(body.ma_phong !== undefined && {
        ma_phong: body.ma_phong,
      }),

      ...(body.ngay_den !== undefined && {
        ngay_den: ngayDen,
      }),

      ...(body.ngay_di !== undefined && {
        ngay_di: ngayDi,
      }),

      ...(body.so_luong_khach !== undefined && {
        so_luong_khach: body.so_luong_khach,
      }),
    };

    // kiểm tra có data update không
    if (Object.keys(updateData).length === 0) {
      throw new BadRequestException(
        'Không có dữ liệu cần cập nhật',
      );
    }

    const updatedBooking = await this.prisma.datPhong.update({
      where: { id },
      data: updateData,
    });

    return {
      message: 'Cập nhật đặt phòng thành công',
      data: updatedBooking,
    };
  }

  async deleteBookings(id: number, userId: number) {

    const booking = await this.prisma.datPhong.findFirst({
      where: {
        id,
      },
    });

    if (!booking) {
      throw new BadRequestException(
        'không tìm thấy booking',
      );
    }

    if (booking.ma_nguoi_dat !== userId) {
      throw new BadRequestException(
        'bạn không có quyền xoá booking này',
      );
    }

    const deleteBooking = await this.prisma.datPhong.delete({
      where: {
        id,
      },
    });

    return {
      message: 'xoá booking thành công',
      deleteBooking
    };
  }


  async getMyBookings(userId: number) {

    const bookings = await this.prisma.datPhong.findMany({
      where: {
        ma_nguoi_dat: userId,
        isDeleted: false,
      },
      include: {
        Phong: true,
      },
      orderBy: {
        id: 'desc',
      },
    });

    return {
      message: 'lấy danh sách booking của mình thành công',
      bookings,
    };
  }
}
