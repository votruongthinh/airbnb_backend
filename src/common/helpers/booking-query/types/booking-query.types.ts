import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';

export const BOOKING_STATUSES = [
  'pending',
  'confirmed',
  'checked_in',
  'completed',
  'expired',
  'cancelled',
  'no_show',
] as const;

export const BOOKING_EDITABLE_STATUSES = ['pending'] as const;

export const BOOKING_CANCELLABLE_STATUSES = [
  'pending',
  'confirmed',
] as const;

export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export type BookingEditableStatus = (typeof BOOKING_EDITABLE_STATUSES)[number];

export type BookingCancellableStatus =
  (typeof BOOKING_CANCELLABLE_STATUSES)[number];

export type BookingQueryInput = {
  page?: number;
  pageSize?: number;
  search?: string;
  trang_thai?: BookingStatus;
  ma_nguoi_dat?: number;
  ma_phong?: number;
  host_id?: number;
  ngay_den_from?: string;
  ngay_den_to?: string;
  created_from?: string;
  created_to?: string;
};

export type BookingWhereInput = Prisma.DatPhongWhereInput;

export type PaginationState = {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  hasPagination: boolean;
};
