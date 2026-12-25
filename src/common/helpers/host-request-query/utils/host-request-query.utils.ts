import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';
import {
  type HostRequestQueryInput,
  type HostRequestWhereInput,
  type PaginationState,
} from '../types';

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 5;

export const hostRequestUserSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  avatar: true,
  roleId: true,
  createdAt: true,
  updatedAt: true,
} as const;

const buildContainsFilter = (value?: string) => {
  const normalizedValue = value?.trim();

  return normalizedValue ? { contains: normalizedValue } : undefined;
};

const hasWhereKeys = (
  value: HostRequestWhereInput | undefined,
): value is HostRequestWhereInput =>
  value !== undefined && Object.keys(value).length > 0;

const buildHostRequestSearchWhere = (
  search?: string,
): HostRequestWhereInput | undefined => {
  const normalizedSearch = search?.trim();

  if (!normalizedSearch) {
    return undefined;
  }

  const orConditions: Prisma.DangKyChuPhongWhereInput[] = [
    {
      cccd: buildContainsFilter(normalizedSearch),
    },
    {
      so_dien_thoai: buildContainsFilter(normalizedSearch),
    },
    {
      ly_do_dang_ky: buildContainsFilter(normalizedSearch),
    },
    {
      ghi_chu_admin: buildContainsFilter(normalizedSearch),
    },
    {
      NguoiDung: {
        name: buildContainsFilter(normalizedSearch),
      },
    },
    {
      NguoiDung: {
        email: buildContainsFilter(normalizedSearch),
      },
    },
    {
      NguoiDung: {
        phone: buildContainsFilter(normalizedSearch),
      },
    },
  ];

  const numericSearch = Number(normalizedSearch);

  if (Number.isFinite(numericSearch)) {
    orConditions.push(
      {
        id: numericSearch,
      },
      {
        user_id: numericSearch,
      },
    );
  }

  return {
    OR: orConditions,
  };
};

export const normalizeHostRequestPagination = (
  query: Pick<HostRequestQueryInput, 'page' | 'pageSize'>,
): PaginationState => {
  let page = Number(query.page ?? DEFAULT_PAGE);
  let pageSize = Number(query.pageSize ?? DEFAULT_PAGE_SIZE);

  if (!Number.isFinite(page) || page < 1) {
    page = DEFAULT_PAGE;
  }

  if (!Number.isFinite(pageSize) || pageSize < 1) {
    pageSize = DEFAULT_PAGE_SIZE;
  }

  return {
    page,
    pageSize,
    skip: (page - 1) * pageSize,
    take: pageSize,
    hasPagination: query.page !== undefined || query.pageSize !== undefined,
  };
};

export const buildAdminHostRequestWhere = (
  query: HostRequestQueryInput,
): HostRequestWhereInput => {
  const conditions: HostRequestWhereInput[] = [
    {
      isDeleted: false,
    },
  ];

  if (query.user_id !== undefined) {
    conditions.push({
      user_id: query.user_id,
    });
  }

  if (query.trang_thai) {
    conditions.push({
      trang_thai: query.trang_thai,
    });
  }

  const searchWhere = buildHostRequestSearchWhere(query.search);

  if (hasWhereKeys(searchWhere)) {
    conditions.push(searchWhere);
  }

  return conditions.length === 1 ? conditions[0] : { AND: conditions };
};

export const buildMyHostRequestWhere = (
  userId: number,
  query: Pick<HostRequestQueryInput, 'search' | 'trang_thai'>,
): HostRequestWhereInput => {
  const conditions: HostRequestWhereInput[] = [
    {
      isDeleted: false,
    },
    {
      user_id: userId,
    },
  ];

  if (query.trang_thai) {
    conditions.push({
      trang_thai: query.trang_thai,
    });
  }

  const searchWhere = buildHostRequestSearchWhere(query.search);

  if (hasWhereKeys(searchWhere)) {
    conditions.push(searchWhere);
  }

  return conditions.length === 1 ? conditions[0] : { AND: conditions };
};
