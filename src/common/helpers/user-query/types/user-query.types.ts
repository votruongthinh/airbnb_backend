import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';

export const userSearchFields = ['name', 'email', 'phone'] as const;

export type UserSearchField = (typeof userSearchFields)[number];

export type UserContainsFilter = {
  contains: string;
};

export type UserTextFiltersMap = Partial<
  Record<UserSearchField, UserContainsFilter>
>;

export type UserQueryInput = {
  page?: number;
  pageSize?: number;
  filters?: Record<string, unknown> | string;
  search?: string;
  name?: string;
  email?: string;
  phone?: string;
  gender?: boolean;
  roleId?: number;
};

export type UserWhereInput = Prisma.NguoiDungWhereInput;

export type PaginationState = {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  hasPagination: boolean;
};
