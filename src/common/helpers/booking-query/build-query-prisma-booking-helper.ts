import type { QueryBookingDto } from 'src/modules-api/bookings/dto/query-booking.dto';
import {
  buildAdminBookingWhere,
  buildHostBookingWhere,
  buildMyBookingWhere,
  normalizeBookingPagination,
} from './utils';

export const buildQueryPrismaBooking = (query: QueryBookingDto) => {
  const { page, pageSize, skip, take, hasPagination } =
    normalizeBookingPagination(query);

  return {
    page,
    pageSize,
    skip,
    take,
    where: buildAdminBookingWhere(query),
    hasPagination,
  };
};

export const buildQueryPrismaMyBooking = (
  userId: number,
  query: QueryBookingDto,
) => {
  const { page, pageSize, skip, take, hasPagination } =
    normalizeBookingPagination(query);

  return {
    page,
    pageSize,
    skip,
    take,
    where: buildMyBookingWhere(userId, query),
    hasPagination,
  };
};

export const buildQueryPrismaHostBooking = (
  hostId: number,
  query: QueryBookingDto,
) => {
  const { page, pageSize, skip, take, hasPagination } =
    normalizeBookingPagination(query);

  return {
    page,
    pageSize,
    skip,
    take,
    where: buildHostBookingWhere(hostId, query),
    hasPagination,
  };
};
