import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';

export const HOST_REQUEST_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'revoked',
] as const;

export type HostRequestStatus = (typeof HOST_REQUEST_STATUSES)[number];

export type HostRequestQueryInput = {
  page?: number;
  pageSize?: number;
  search?: string;
  trang_thai?: HostRequestStatus;
  user_id?: number;
};

export type HostRequestWhereInput = Prisma.DangKyChuPhongWhereInput;

export type PaginationState = {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  hasPagination: boolean;
};
