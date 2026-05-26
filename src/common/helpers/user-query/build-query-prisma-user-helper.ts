import type { QueryUserDto } from 'src/modules-api/users/dto/query-user.dto';
import { buildUserWhere, normalizeUserPagination } from './utils';

export const buildQueryPrismaUser = (query: QueryUserDto) => {
  const { page, pageSize, skip, take, hasPagination } =
    normalizeUserPagination(query);

  return {
    page,
    pageSize,
    skip,
    take,
    where: buildUserWhere(query),
    hasPagination,
  };
};
