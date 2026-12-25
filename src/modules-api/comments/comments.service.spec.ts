jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));

import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { CommentsService } from './comments.service';
import { BodyCommentDto } from './dto/body-comment.dto';

describe('CommentsService admin listing & pagination', () => {
  let service: CommentsService;
  let prisma: {
    binhLuan: {
      findMany: jest.Mock;
      count: jest.Mock;
      aggregate: jest.Mock;
    };
  };

  beforeEach(() => {
    prisma = {
      binhLuan: {
        findMany: jest.fn(),
        count: jest.fn(),
        aggregate: jest.fn(),
      },
    };
    service = new CommentsService(prisma as never);
  });

  it('returns both legacy findAllComment array and paginated metadata when page/pageSize provided', async () => {
    const mockComments = [
      { id: 10, noi_dung: 'Phòng rất sạch', sao_binh_luan: 5 },
    ];
    prisma.binhLuan.findMany.mockResolvedValueOnce(mockComments);
    prisma.binhLuan.count.mockResolvedValueOnce(11);
    prisma.binhLuan.aggregate.mockResolvedValueOnce({
      _avg: { sao_binh_luan: 4.7 },
    });

    const result = await service.findAllComments({
      page: 2,
      pageSize: 5,
      sao_binh_luan: 5,
      search: 'sạch',
    });

    expect(result.items).toEqual(mockComments);
    expect(result.findAllComment).toEqual(mockComments);
    expect(result.totalItem).toBe(11);
    expect(result.totalPage).toBe(3);
    expect(result.page).toBe(2);
    expect(result.pageSize).toBe(5);
    expect(result.averageRating).toBe(4.7);
    expect(prisma.binhLuan.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 5,
        take: 5,
        where: expect.objectContaining({
          isDeleted: false,
          sao_binh_luan: 5,
          OR: expect.any(Array),
        }),
      }),
    );
  });

  it('preserves full list response when called without pagination params', async () => {
    const mockComments = [{ id: 1, noi_dung: 'Tốt', sao_binh_luan: 4 }];
    prisma.binhLuan.findMany.mockResolvedValueOnce(mockComments);
    prisma.binhLuan.count.mockResolvedValueOnce(1);
    prisma.binhLuan.aggregate.mockResolvedValueOnce({
      _avg: { sao_binh_luan: 4 },
    });

    const result = await service.findAllComments();

    expect(result.findAllComment).toEqual(mockComments);
    expect(result.totalPage).toBe(1);
    expect(result.page).toBe(1);
    expect(result.pageSize).toBe(1);
    const callArg = prisma.binhLuan.findMany.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(callArg.skip).toBeUndefined();
    expect(callArg.take).toBeUndefined();
  });

  it('links dat_phong_id on createComments for completed paid booking and clears dat_phong_id on soft delete', async () => {
    const extendedPrisma = {
      phong: { findFirst: jest.fn().mockResolvedValueOnce({ id: 5 }) },
      nguoiDung: { findFirst: jest.fn().mockResolvedValueOnce({ id: 7 }) },
      datPhong: { findFirst: jest.fn().mockResolvedValueOnce({ id: 88 }) },
      binhLuan: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null) // no existing review for booking 88
          .mockResolvedValueOnce({ id: 301, ma_nguoi_binh_luan: 7, dat_phong_id: 88 }),
        create: jest.fn().mockResolvedValueOnce({ id: 301, dat_phong_id: 88 }),
        update: jest.fn().mockResolvedValueOnce({ id: 301, isDeleted: true, dat_phong_id: null }),
      },
    };
    const svc = new CommentsService(extendedPrisma as never);

    const created = await svc.createComments(
      {
        ma_phong: 5,
        dat_phong_id: 88,
        ngay_binh_luan: '2026-12-10T10:00:00.000Z',
        noi_dung: 'Phòng sạch đẹp, chủ nhà nhiệt tình',
        sao_binh_luan: 5,
      },
      7,
    );
    expect(created.newComment.dat_phong_id).toBe(88);
    expect(extendedPrisma.binhLuan.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ dat_phong_id: 88 }),
      }),
    );

    await svc.deleteComments(301, { userId: 7, roleId: 2 } as never);
    expect(extendedPrisma.binhLuan.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isDeleted: true, dat_phong_id: null }),
      }),
    );
  });

  it('requires dat_phong_id in BodyCommentDto, enforces completed status, translates P2002 to 400, and displays legacy NULL reviews', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    await expect(
      pipe.transform(
        {
          ma_phong: 5,
          ngay_binh_luan: '2026-12-10T10:00:00.000Z',
          noi_dung: 'Thiếu mã đơn',
          sao_binh_luan: 5,
        },
        { type: 'body', metatype: BodyCommentDto, data: '' },
      ),
    ).rejects.toThrow(BadRequestException);

    // Non-completed / unauthorized booking rejected
    const p2002Error = Object.assign(new Error('Unique violation'), {
      code: 'P2002',
    });
    const strictPrisma = {
      phong: { findFirst: jest.fn().mockResolvedValue({ id: 5 }) },
      nguoiDung: { findFirst: jest.fn().mockResolvedValue({ id: 7 }) },
      datPhong: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null) // not completed / wrong owner
          .mockResolvedValueOnce({ id: 88 }), // valid completed
      },
      binhLuan: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockRejectedValueOnce(p2002Error),
        findMany: jest.fn().mockResolvedValueOnce([
          { id: 1, dat_phong_id: null, noi_dung: 'Review cũ', sao_binh_luan: 5 },
          { id: 2, dat_phong_id: 88, noi_dung: 'Review mới', sao_binh_luan: 4 },
        ]),
      },
    };
    const svc = new CommentsService(strictPrisma as never);

    await expect(
      svc.createComments(
        {
          ma_phong: 5,
          dat_phong_id: 77,
          ngay_binh_luan: '2026-12-10T10:00:00.000Z',
          noi_dung: 'Chưa hoàn thành',
          sao_binh_luan: 5,
        },
        7,
      ),
    ).rejects.toThrow('hoàn thành');

    expect(strictPrisma.datPhong.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 77,
          ma_phong: 5,
          ma_nguoi_dat: 7,
          trang_thai: 'completed',
        }),
      }),
    );

    // Concurrent P2002 -> 400 BadRequestException
    await expect(
      svc.createComments(
        {
          ma_phong: 5,
          dat_phong_id: 88,
          ngay_binh_luan: '2026-12-10T10:00:00.000Z',
          noi_dung: 'Double submit',
          sao_binh_luan: 5,
        },
        7,
      ),
    ).rejects.toThrow('đã đánh giá cho đơn đặt phòng này rồi');

    // Legacy comments with dat_phong_id = null still returned
    const roomComments = await svc.getCommentsByRoom(5);
    expect(roomComments.comment).toHaveLength(2);
    expect(roomComments.comment[0].dat_phong_id).toBeNull();
  });
});
