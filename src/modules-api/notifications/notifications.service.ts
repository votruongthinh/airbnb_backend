import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';

export type NotificationInput = {
  userId: number;
  type: string;
  title: string;
  content: string;
  path?: string;
};

type BroadcastNotificationInput = Omit<NotificationInput, 'userId'>;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Thông báo được gửi sau khi nghiệp vụ chính đã lưu; lỗi ở đây chỉ ghi log để không trả lỗi giả cho người dùng.
  private logFailure(input: { type: string }, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error(`Không gửi được thông báo "${input.type}": ${message}`);
  }

  async create(input: NotificationInput) {
    try {
      return await this.prisma.thongBao.create({
        data: {
          nguoi_dung_id: input.userId,
          loai: input.type,
          tieu_de: input.title,
          noi_dung: input.content,
          duong_dan: input.path,
        },
      });
    } catch (error) {
      this.logFailure(input, error);
      return null;
    }
  }

  async notifyUsers(userIds: number[], input: BroadcastNotificationInput) {
    const recipients = [...new Set(userIds)].filter(
      (userId) => Number.isInteger(userId) && userId > 0,
    );

    if (!recipients.length) {
      return { count: 0 };
    }

    try {
      return await this.prisma.thongBao.createMany({
        data: recipients.map((userId) => ({
          nguoi_dung_id: userId,
          loai: input.type,
          tieu_de: input.title,
          noi_dung: input.content,
          duong_dan: input.path,
        })),
      });
    } catch (error) {
      this.logFailure(input, error);
      return { count: 0 };
    }
  }

  async notifyAdmins(input: BroadcastNotificationInput) {
    try {
      const admins = await this.prisma.nguoiDung.findMany({
        where: {
          roleId: 1,
          isDeleted: false,
        },
        select: { id: true },
      });

      return await this.notifyUsers(
        admins.map((admin) => admin.id),
        input,
      );
    } catch (error) {
      this.logFailure(input, error);
      return { count: 0 };
    }
  }

  async getMyNotifications(userId: number, requestedLimit?: number) {
    const safeRequestedLimit = Number.isFinite(requestedLimit)
      ? (requestedLimit as number)
      : 20;
    const limit = Math.min(Math.max(safeRequestedLimit, 1), 50);
    const where = { nguoi_dung_id: userId };

    const [items, unreadCount] = await Promise.all([
      this.prisma.thongBao.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      this.prisma.thongBao.count({
        where: {
          ...where,
          da_doc: false,
        },
      }),
    ]);

    return { items, unreadCount };
  }

  async markAsRead(id: number, userId: number) {
    const notification = await this.prisma.thongBao.findFirst({
      where: {
        id,
        nguoi_dung_id: userId,
      },
      select: { id: true, da_doc: true },
    });

    if (!notification) {
      throw new BadRequestException('Không tìm thấy thông báo');
    }

    if (notification.da_doc) {
      return notification;
    }

    return this.prisma.thongBao.update({
      where: { id },
      data: {
        da_doc: true,
        da_doc_luc: new Date(),
      },
    });
  }

  async markAllAsRead(userId: number) {
    return this.prisma.thongBao.updateMany({
      where: {
        nguoi_dung_id: userId,
        da_doc: false,
      },
      data: {
        da_doc: true,
        da_doc_luc: new Date(),
      },
    });
  }
}
