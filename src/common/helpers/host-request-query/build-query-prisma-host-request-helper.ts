import type { QueryHostRequestDto } from 'src/modules-api/host-request/dto/query-host-request.dto';
import {
  buildAdminHostRequestWhere,
  buildMyHostRequestWhere,
  normalizeHostRequestPagination,
} from './utils';

export const buildQueryPrismaHostRequest = (query: QueryHostRequestDto) => {
  const { page, pageSize, skip, take, hasPagination } =
    normalizeHostRequestPagination(query);

  return {
    page,
    pageSize,
    skip,
    take,
    where: buildAdminHostRequestWhere(query),
    hasPagination,
  };
};

export const buildQueryPrismaMyHostRequest = (
  userId: number,
  query: QueryHostRequestDto,
) => {
  const { page, pageSize, skip, take, hasPagination } =
    normalizeHostRequestPagination(query);

  return {
    page,
    pageSize,
    skip,
    take,
    where: buildMyHostRequestWhere(userId, query),
    hasPagination,
  };
};
