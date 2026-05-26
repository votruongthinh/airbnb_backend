import { ValidationPipe } from '@nestjs/common';
import { QueryRoomDto } from 'src/modules-api/room/dto/query-room.dto';
import { buildRoomWhere } from './utils';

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
});
