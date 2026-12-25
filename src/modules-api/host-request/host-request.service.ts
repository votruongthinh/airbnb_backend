import { BadRequestException, Injectable } from '@nestjs/common';
import { MOCK_PAYMENT_EXPIRE_MINUTES } from 'src/common/constant/app.constant';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { CreateHostRequestDto } from './dto/create-host-request.dto';
import { RevokeHostDto } from './dto/RevokeHostDto';
import { QueryHostRequestDto } from './dto/query-host-request.dto';
import {
  buildQueryPrismaHostRequest,
  buildQueryPrismaMyHostRequest,
  hostRequestUserSelect,
} from 'src/common/helpers/host-request-query';
import { buildActiveBookingHoldWhere } from 'src/common/helpers/booking-query';
import { NotificationsService } from '../notifications/notifications.service';

type RawQueryClient = {
  $queryRaw?: (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
};

const lockUserForHostMutation = async (tx: unknown, userId: number) => {
  const runner = tx as RawQueryClient;
  if (typeof runner.$queryRaw === 'function') {
    await runner.$queryRaw`SELECT id FROM NguoiDung WHERE id = ${userId} AND isDeleted = 0 FOR UPDATE`;
  }
};

const lockHostRequestForMutation = async (tx: unknown, requestId: number) => {
  const runner = tx as RawQueryClient;
  if (typeof runner.$queryRaw === 'function') {
    await runner.$queryRaw`SELECT id FROM DangKyChuPhong WHERE id = ${requestId} AND isDeleted = 0 FOR UPDATE`;
  }
};

const lockHostRoomsForRevoke = async (tx: unknown, hostId: number) => {
  const runner = tx as RawQueryClient;
  if (typeof runner.$queryRaw === 'function') {
    await runner.$queryRaw`SELECT id FROM Phong WHERE host_id = ${hostId} AND isDeleted = 0 ORDER BY id ASC FOR UPDATE`;
  }
};

@Injectable()
export class HostRequestService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationsService,
  ) {}

  async createHostRequest(userId: number, body: CreateHostRequestDto) {
    const { existingUser, hostRequest } = await this.prisma.$transaction(
      async (tx) => {
        await lockUserForHostMutation(tx, userId);

        const existingUser = await tx.nguoiDung.findFirst({
          where: {
            id: userId,
            isDeleted: false,
          },
        });

        if (!existingUser) {
          throw new BadRequestException('Người dùng không tồn tại');
        }

        if (existingUser.roleId === 3) {
          throw new BadRequestException('Bạn đã là chủ nhà');
        }

        const request = await tx.dangKyChuPhong.findFirst({
          where: {
            user_id: userId,
            trang_thai: 'pending',
            isDeleted: false,
          },
        });

        if (request) {
          throw new BadRequestException(
            'Bạn đã gửi yêu cầu, vui lòng chờ admin duyệt',
          );
        }

        const hostRequest = await tx.dangKyChuPhong.create({
          data: {
            user_id: userId,
            cccd: body.cccd,
            so_dien_thoai: body.so_dien_thoai,
            ly_do_dang_ky: body.ly_do_dang_ky,
            trang_thai: 'pending',
          },
        });

        return { existingUser, hostRequest };
      },
    );

    await Promise.all([
      this.notifications.create({
        userId,
        type: 'host_request_created',
        title: 'Đã gửi yêu cầu trở thành Host',
        content: 'Yêu cầu của bạn đang chờ quản trị viên xem xét.',
        path: '/app/host/requests',
      }),
      this.notifications.notifyAdmins({
        type: 'host_request_created',
        title: 'Có yêu cầu Host mới',
        content: `${existingUser.name} vừa gửi yêu cầu trở thành Host.`,
        path: '/app/admin/host-requests',
      }),
    ]);

    return {
      message: 'Đăng ký host thành công, vui lòng chờ admin duyệt',
      item: hostRequest,
    };
  }

  async findAllHostRequests(query: QueryHostRequestDto) {
    const { page, pageSize, skip, take, where } =
      buildQueryPrismaHostRequest(query);

    const queryOptions = {
      where,
      orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
      include: {
        NguoiDung: {
          select: hostRequestUserSelect,
        },
      },
      skip,
      take,
    };

    const [items, totalItem] = await Promise.all([
      this.prisma.dangKyChuPhong.findMany(queryOptions),
      this.prisma.dangKyChuPhong.count({ where }),
    ]);

    return {
      message: 'Lấy danh sách yêu cầu đăng ký host thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items,
    };
  }

  async findHostRequestById(id: number) {
    const item = await this.prisma.dangKyChuPhong.findFirst({
      where: {
        id,
        isDeleted: false,
      },
      include: {
        NguoiDung: {
          select: hostRequestUserSelect,
        },
      },
    });

    if (!item) {
      throw new BadRequestException('Không tìm thấy yêu cầu host');
    }

    return {
      message: 'Lấy chi tiết yêu cầu host thành công',
      item,
    };
  }

  async findMyHostRequests(userId: number, query: QueryHostRequestDto) {
    const { page, pageSize, skip, take, where } =
      buildQueryPrismaMyHostRequest(userId, query);

    const queryOptions = {
      where,
      orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }],
      include: {
        NguoiDung: {
          select: hostRequestUserSelect,
        },
      },
      skip,
      take,
    };

    const [items, totalItem] = await Promise.all([
      this.prisma.dangKyChuPhong.findMany(queryOptions),
      this.prisma.dangKyChuPhong.count({ where }),
    ]);

    return {
      message: 'Lấy trạng thái yêu cầu host của bạn thành công',
      totalItem,
      totalPage: Math.ceil(totalItem / pageSize),
      page,
      pageSize,
      items,
    };
  }

  async approveHostRequest(id: number) {
    const existingRequest = await this.prisma.$transaction(async (tx) => {
      await lockHostRequestForMutation(tx, id);

      const request = await tx.dangKyChuPhong.findFirst({
        where: {
          id,
          trang_thai: 'pending',
          isDeleted: false,
        },
      });

      if (!request) {
        throw new BadRequestException('Không tìm thấy người yêu cầu');
      }

      await lockUserForHostMutation(tx, request.user_id);

      const applicant = await tx.nguoiDung.findFirst({
        where: {
          id: request.user_id,
          isDeleted: false,
        },
        select: { id: true },
      });

      if (!applicant) {
        throw new BadRequestException('Người dùng không tồn tại');
      }

      const now = new Date();
      const updatedReq = await tx.dangKyChuPhong.updateMany({
        where: {
          id,
          trang_thai: 'pending',
          isDeleted: false,
        },
        data: {
          trang_thai: 'approved',
          ghi_chu_admin: 'Đã xác minh thành công, chúc mừng bạn',
          updatedAt: now,
        },
      });

      if (updatedReq.count !== 1) {
        throw new BadRequestException('Không tìm thấy người yêu cầu');
      }

      const updatedUser = await tx.nguoiDung.updateMany({
        where: {
          id: request.user_id,
          isDeleted: false,
        },
        data: {
          roleId: 3,
          updatedAt: now,
        },
      });

      if (updatedUser.count !== 1) {
        throw new BadRequestException('Người dùng không tồn tại');
      }

      return request;
    });

    await this.notifications.create({
      userId: existingRequest.user_id,
      type: 'host_request_approved',
      title: 'Yêu cầu Host đã được duyệt',
      content: 'Chúc mừng! Bạn đã trở thành Host và có thể bắt đầu tạo phòng.',
      path: '/app/host',
    });

    return {
      message: 'Duyệt đăng ký host thành công',
    };
  }

  async rejectHostRequest(id: number) {
    const existingHostRequest = await this.prisma.$transaction(async (tx) => {
      await lockHostRequestForMutation(tx, id);

      const request = await tx.dangKyChuPhong.findFirst({
        where: {
          id,
          trang_thai: 'pending',
          isDeleted: false,
        },
      });

      if (!request) {
        throw new BadRequestException('Không tìm thấy yêu cầu');
      }

      const updated = await tx.dangKyChuPhong.updateMany({
        where: {
          id,
          trang_thai: 'pending',
          isDeleted: false,
        },
        data: {
          trang_thai: 'rejected',
          updatedAt: new Date(),
        },
      });

      if (updated.count !== 1) {
        throw new BadRequestException('Không tìm thấy yêu cầu');
      }

      return request;
    });

    await this.notifications.create({
      userId: existingHostRequest.user_id,
      type: 'host_request_rejected',
      title: 'Yêu cầu Host chưa được duyệt',
      content: 'Yêu cầu trở thành Host của bạn đã bị từ chối. Bạn có thể liên hệ quản trị viên để biết thêm thông tin.',
      path: '/app/host/requests',
    });

    return {
      message: 'Đã từ chối yêu cầu host',
    };
  }

  async revokeHostRequest(id: number, _userId: number, body: RevokeHostDto) {
    const note = body.ghi_chu_admin?.trim();
    if (!note) {
      throw new BadRequestException(
        'Vui lòng nhập lý do thu hồi quyền chủ nhà',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await lockUserForHostMutation(tx, id);
      await lockHostRoomsForRevoke(tx, id);

      const existingUser = await tx.nguoiDung.findFirst({
        where: {
          id,
          isDeleted: false,
        },
      });

      if (!existingUser) {
        throw new BadRequestException('Người dùng không tồn tại');
      }

      if (existingUser.roleId !== 3) {
        throw new BadRequestException('Người dùng không có quyền host');
      }

      const activeBooking = await tx.datPhong.findFirst({
        where: {
          isDeleted: false,
          Phong: {
            host_id: id,
            isDeleted: false,
          },
          OR: [
            { trang_thai: 'checked_in' },
            {
              AND: [
                buildActiveBookingHoldWhere(now, MOCK_PAYMENT_EXPIRE_MINUTES),
                { ngay_di: { gt: now } },
              ],
            },
          ],
        },
        select: { id: true },
      });

      if (activeBooking) {
        throw new BadRequestException(
          'Host vẫn còn đơn đặt phòng đang giữ chỗ hoặc sắp diễn ra, không thể thu hồi quyền chủ nhà',
        );
      }

      const hostRequest = await tx.dangKyChuPhong.findFirst({
        where: {
          user_id: id,
          trang_thai: 'approved',
          isDeleted: false,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });

      if (!hostRequest) {
        throw new BadRequestException(
          'Không tìm thấy thông tin đăng ký host đã phê duyệt',
        );
      }

      const userRevoked = await tx.nguoiDung.updateMany({
        where: {
          id,
          isDeleted: false,
          roleId: 3,
        },
        data: {
          roleId: 2,
          updatedAt: now,
        },
      });

      if (userRevoked.count !== 1) {
        throw new BadRequestException('Người dùng không có quyền host');
      }

      const reqRevoked = await tx.dangKyChuPhong.updateMany({
        where: {
          id: hostRequest.id,
          trang_thai: 'approved',
          isDeleted: false,
        },
        data: {
          trang_thai: 'revoked',
          ghi_chu_admin: note,
          updatedAt: now,
        },
      });

      if (reqRevoked.count !== 1) {
        throw new BadRequestException('Trạng thái đăng ký host đã thay đổi');
      }

      // Hạ trạng thái các phòng đang hiển thị của Host bị thu hồi quyền để không còn đặt công khai.
      await tx.phong.updateMany({
        where: {
          host_id: id,
          isDeleted: false,
          trang_thai: { in: ['pending', 'approved'] },
        },
        data: {
          trang_thai: 'rejected',
          updatedAt: now,
        },
      });

      return tx.nguoiDung.findFirstOrThrow({
        where: { id, isDeleted: false },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          birth_day: true,
          gender: true,
          roleId: true,
          createdAt: true,
          updatedAt: true,
        },
      });
    });

    await this.notifications.create({
      userId: id,
      type: 'host_request_revoked',
      title: 'Quyền Host đã bị thu hồi',
      content: note,
      path: '/app/host/requests',
    });

    return {
      message: 'Thu hồi quyền host thành công',
      item: result,
    };
  }
}
