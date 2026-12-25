import { NotificationsService } from './notifications.service';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

describe('NotificationsService - lỗi ghi thông báo không làm hỏng nghiệp vụ chính', () => {
  const dbError = new Error('DB down');
  const input = { type: 'booking_created', title: 'T', content: 'C' };

  it('create/notifyUsers/notifyAdmins nuốt lỗi DB thay vì ném ra', async () => {
    const prisma = {
      thongBao: {
        create: jest.fn().mockRejectedValue(dbError),
        createMany: jest.fn().mockRejectedValue(dbError),
      },
      nguoiDung: { findMany: jest.fn().mockRejectedValue(dbError) },
    };
    const service = new NotificationsService(prisma as never);

    await expect(service.create({ ...input, userId: 7 })).resolves.toBeNull();
    await expect(service.notifyUsers([7, 8], input)).resolves.toEqual({
      count: 0,
    });
    await expect(service.notifyAdmins(input)).resolves.toEqual({ count: 0 });
  });
});
