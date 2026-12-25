import type { QueryRoomDto } from 'src/modules-api/room/dto/query-room.dto';
import { buildRoomWhere, normalizeRoomPagination } from './utils';

export const buildQueryPrismaRoom = (
  query: QueryRoomDto,
  options: { publicList?: boolean; skipKeywordSqlFilter?: boolean } = {},
) => {
  const { page, pageSize, skip, take, hasPagination } = normalizeRoomPagination(
    query,
    options,
  );

  return {
    page,
    pageSize,
    skip,
    take,
    where: buildRoomWhere(query, new Date(), {
      skipKeywordSqlFilter: options.skipKeywordSqlFilter,
    }),
    hasPagination,
  };
};
