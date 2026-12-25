import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { QueryRoomDto } from 'src/modules-api/room/dto/query-room.dto';
import {
  buildRoomWhere,
  normalizeRoomPagination,
  resolveAndValidateRoomPetPolicy,
} from './utils';

describe('public room search khớp cách app mobile gọi', () => {
  const keywordOr = (keyword: string) =>
    (buildRoomWhere({ ten_phong: keyword }).AND as Array<{ OR: unknown[] }>)[0]
      .OR;

  it('gõ không dấu "da lat" tìm thêm biến thể "đa lat" để khớp "Đà Lạt"', () => {
    const or = keywordOr('da lat');
    expect(or).toEqual(
      expect.arrayContaining([
        { ten_phong: { contains: 'da lat' } },
        { ten_phong: { contains: 'đa lat' } },
        { ViTri: { ten_vi_tri: { contains: 'đa lat' } } },
        { ViTri: { tinh_thanh: { contains: 'đa lat' } } },
      ]),
    );
  });

  it('không thêm biến thể khi từ khóa không có chữ d', () => {
    expect(keywordOr('Phu Quoc')).toHaveLength(4);
  });

  it('API công khai: mặc định trang 1 × 10 phòng, pageSize tối đa 100, luôn phân trang', () => {
    expect(normalizeRoomPagination({}, { publicList: true })).toEqual({
      page: 1,
      pageSize: 10,
      skip: 0,
      take: 10,
      hasPagination: true,
    });
    expect(
      normalizeRoomPagination(
        { page: 2, pageSize: 100000 },
        { publicList: true },
      ),
    ).toMatchObject({ page: 2, pageSize: 100, skip: 100, take: 100 });
  });

  it('API admin/host giữ nguyên hành vi cũ (mặc định 5, không gửi page thì không phân trang)', () => {
    expect(normalizeRoomPagination({})).toMatchObject({
      pageSize: 5,
      hasPagination: false,
    });
    expect(normalizeRoomPagination({ pageSize: 500 })).toMatchObject({
      pageSize: 500,
    });
  });
});

describe('room query location filter', () => {
  it('builds the location filter from the legacy vi_tri_Id query param', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
    });

    const query = await pipe.transform(
      { vi_tri_Id: '1' },
      {
        type: 'query',
        metatype: QueryRoomDto,
        data: '',
      },
    );

    expect(query).toEqual(
      expect.objectContaining({
        vi_tri_Id: 1,
      }),
    );
    expect(buildRoomWhere(query)).toMatchObject({
      isDeleted: false,
      vi_tri_Id: 1,
    });
  });

  it('prefers id_vi_tri when both query params are provided', () => {
    expect(
      buildRoomWhere({
        id_vi_tri: 1,
        vi_tri_Id: 2,
      }),
    ).toMatchObject({
      isDeleted: false,
      vi_tri_Id: 1,
    });
  });

  it('builds optional loai_hinh_id and trang_thai filters from query params', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
    });

    const query = await pipe.transform(
      { loai_hinh_id: '4', trang_thai: 'pending' },
      {
        type: 'query',
        metatype: QueryRoomDto,
        data: '',
      },
    );

    expect(buildRoomWhere(query)).toMatchObject({
      isDeleted: false,
      loai_hinh_id: 4,
      trang_thai: 'pending',
    });
  });

  it('filters cho_phep_thu_cung and enforces room pet policy invariants', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
    });

    const query = await pipe.transform(
      { cho_phep_thu_cung: 'true' },
      { type: 'query', metatype: QueryRoomDto, data: '' },
    );

    expect(buildRoomWhere(query)).toMatchObject({
      isDeleted: false,
      cho_phep_thu_cung: true,
    });

    expect(
      resolveAndValidateRoomPetPolicy({ cho_phep_thu_cung: false }),
    ).toEqual({ cho_phep_thu_cung: false, so_thu_cung_toi_da: 0 });

    expect(
      resolveAndValidateRoomPetPolicy({
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 2,
      }),
    ).toEqual({ cho_phep_thu_cung: true, so_thu_cung_toi_da: 2 });

    expect(
      resolveAndValidateRoomPetPolicy({
        so_thu_cung_toi_da: 3,
      }),
    ).toEqual({ cho_phep_thu_cung: true, so_thu_cung_toi_da: 3 });

    expect(
      resolveAndValidateRoomPetPolicy({
        so_thu_cung_toi_da: 0,
      }),
    ).toEqual({ cho_phep_thu_cung: false, so_thu_cung_toi_da: 0 });

    expect(() =>
      resolveAndValidateRoomPetPolicy({
        cho_phep_thu_cung: true,
        so_thu_cung_toi_da: 0,
      }),
    ).toThrow(BadRequestException);
  });

  it('builds keyword OR filter, so_thu_cung policy filter, and date availability filter with active holds', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
    });

    const query = await pipe.transform(
      {
        ten_phong: 'Đà Lạt',
        so_thu_cung: '2',
        checkIn: '2026-12-20',
        checkOut: '2026-12-22',
        sort: 'price_asc',
      },
      { type: 'query', metatype: QueryRoomDto, data: '' },
    );

    const where = buildRoomWhere(query, new Date('2026-11-18T10:00:00.000Z'));
    expect(where.cho_phep_thu_cung).toBe(true);
    expect(Array.isArray(where.AND)).toBe(true);
    expect(where.AND).toHaveLength(3);
    expect(where.AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          OR: expect.arrayContaining([{ so_thu_cung_toi_da: { gte: 2 } }]),
        }),
      ]),
    );
    expect(() => buildRoomWhere({ checkIn: '2026-12-20' })).toThrow(
      BadRequestException,
    );
    expect(() =>
      buildRoomWhere({ checkIn: '2026-12-22', checkOut: '2026-12-20' }),
    ).toThrow(BadRequestException);
  });

  it('allows multi-room hotels to pass SQL khach filter into post-filtering', () => {
    const where = buildRoomWhere({ khach: 6 });
    expect(where.khach).toBeUndefined();
    expect(where.AND).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          OR: expect.arrayContaining([
            { khach: { gte: 6 } },
            expect.objectContaining({
              LoaiHinhKinhDoanh: { ho_tro_loai_phong: true },
            }),
          ]),
        }),
      ]),
    );
  });
});
