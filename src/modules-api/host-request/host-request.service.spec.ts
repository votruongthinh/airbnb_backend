import { BadRequestException, ValidationPipe } from '@nestjs/common';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

jest.mock('../notifications/notifications.service', () => ({
  NotificationsService: class NotificationsService {},
}));

import { HostRequestService } from './host-request.service';
import { RevokeHostDto } from './dto/RevokeHostDto';

describe('HostRequestService & RevokeHostDto (Phase 1 P3-13)', () => {
  let service: HostRequestService;
  let prisma: {
    $queryRaw: jest.Mock;
    $transaction: jest.Mock;
    nguoiDung: {
      findFirst: jest.Mock;
      findFirstOrThrow: jest.Mock;
      updateMany: jest.Mock;
    };
    dangKyChuPhong: {
      findFirst: jest.Mock;
      findMany: jest.Mock;
      count: jest.Mock;
      create: jest.Mock;
      updateMany: jest.Mock;
    };
    datPhong: { findFirst: jest.Mock };
    phong: { updateMany: jest.Mock };
  };
  let notifications: {
    create: jest.Mock;
    notifyAdmins: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: 1 }]),
      $transaction: jest.fn(),
      nguoiDung: {
        findFirst: jest.fn(),
        findFirstOrThrow: jest.fn(),
        updateMany: jest.fn(),
      },
      dangKyChuPhong: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
      datPhong: { findFirst: jest.fn() },
      phong: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    prisma.$transaction.mockImplementation((cb) => cb(prisma));
    notifications = {
      create: jest.fn().mockResolvedValue(undefined),
      notifyAdmins: jest.fn().mockResolvedValue(undefined),
    };
    service = new HostRequestService(prisma as never, notifications as never);
  });

  it('rejects blank ghi_chu_admin and trims valid revocation reason in RevokeHostDto', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });

    await expect(
      pipe.transform(
        { ghi_chu_admin: '   ' },
        { type: 'body', metatype: RevokeHostDto, data: '' },
      ),
    ).rejects.toThrow(BadRequestException);

    const valid = await pipe.transform(
      { ghi_chu_admin: '  Vi phạm quy định chỗ nghỉ  ' },
      { type: 'body', metatype: RevokeHostDto, data: '' },
    );
    expect(valid.ghi_chu_admin).toBe('Vi phạm quy định chỗ nghỉ');
  });

  it('orders host requests with createdAt desc + id desc tie-breaker', async () => {
    prisma.dangKyChuPhong.findMany.mockResolvedValue([]);
    prisma.dangKyChuPhong.count.mockResolvedValue(0);

    await service.findAllHostRequests({});
    expect(prisma.dangKyChuPhong.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );

    await service.findMyHostRequests(7, {});
    expect(prisma.dangKyChuPhong.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('approves and rejects pending host requests conditionally inside $transaction', async () => {
    prisma.dangKyChuPhong.findFirst.mockResolvedValueOnce({
      id: 10,
      user_id: 7,
      trang_thai: 'pending',
    });
    prisma.nguoiDung.findFirst.mockResolvedValueOnce({ id: 7, roleId: 2 });
    prisma.dangKyChuPhong.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.nguoiDung.updateMany.mockResolvedValueOnce({ count: 1 });

    const approved = await service.approveHostRequest(10);
    expect(approved.message).toContain('Duyệt');
    expect(prisma.dangKyChuPhong.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 10, trang_thai: 'pending', isDeleted: false },
        data: expect.objectContaining({ trang_thai: 'approved' }),
      }),
    );

    prisma.dangKyChuPhong.findFirst.mockResolvedValueOnce({
      id: 11,
      user_id: 8,
      trang_thai: 'pending',
    });
    prisma.dangKyChuPhong.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(service.rejectHostRequest(11)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('blocks revoking host when an active confirmed or valid pending booking exists', async () => {
    prisma.nguoiDung.findFirst.mockResolvedValueOnce({
      id: 3,
      roleId: 3,
      isDeleted: false,
    });
    prisma.datPhong.findFirst.mockResolvedValueOnce({ id: 99 });

    await expect(
      service.revokeHostRequest(3, 1, { ghi_chu_admin: 'Thu hồi kiểm tra' }),
    ).rejects.toThrow('không thể thu hồi quyền chủ nhà');

    expect(prisma.nguoiDung.updateMany).not.toHaveBeenCalled();
    expect(prisma.phong.updateMany).not.toHaveBeenCalled();
  });

  it('revokes host when no active holds remain, downgrades roleId=2, keeps isDeleted=false, and lowers rooms', async () => {
    prisma.nguoiDung.findFirst.mockResolvedValueOnce({
      id: 3,
      roleId: 3,
      isDeleted: false,
    });
    prisma.datPhong.findFirst.mockResolvedValueOnce(null);
    prisma.dangKyChuPhong.findFirst.mockResolvedValueOnce({
      id: 42,
      user_id: 3,
      trang_thai: 'approved',
      isDeleted: false,
    });
    prisma.nguoiDung.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.dangKyChuPhong.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.nguoiDung.findFirstOrThrow.mockResolvedValueOnce({
      id: 3,
      name: 'Host 3',
      email: 'host3@stayly.vn',
      roleId: 2,
    });

    const result = await service.revokeHostRequest(3, 1, {
      ghi_chu_admin: 'Tạm dừng hoạt động',
    });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prisma.nguoiDung.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 3, isDeleted: false, roleId: 3 },
        data: expect.objectContaining({ roleId: 2 }),
      }),
    );
    expect(prisma.dangKyChuPhong.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 42, trang_thai: 'approved', isDeleted: false },
        data: expect.objectContaining({
          trang_thai: 'revoked',
          ghi_chu_admin: 'Tạm dừng hoạt động',
        }),
      }),
    );
    expect(prisma.phong.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          host_id: 3,
          isDeleted: false,
          trang_thai: { in: ['pending', 'approved'] },
        },
        data: expect.objectContaining({ trang_thai: 'rejected' }),
      }),
    );
    expect(result.item.roleId).toBe(2);
    expect(notifications.create).toHaveBeenCalledTimes(1);
  });

  it('allows user to re-apply as host after previous request was revoked', async () => {
    prisma.nguoiDung.findFirst.mockResolvedValueOnce({
      id: 3,
      name: 'Host 3',
      roleId: 2,
      isDeleted: false,
    });
    prisma.dangKyChuPhong.findFirst.mockResolvedValueOnce(null);
    prisma.dangKyChuPhong.create.mockResolvedValueOnce({
      id: 50,
      user_id: 3,
      trang_thai: 'pending',
    });

    const res = await service.createHostRequest(3, {
      cccd: '079099001234',
      so_dien_thoai: '0912345678',
      ly_do_dang_ky: 'Đăng ký lại sau khi khắc phục',
    });

    expect(res.item.trang_thai).toBe('pending');
  });
});
