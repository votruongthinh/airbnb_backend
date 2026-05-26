import {
  userSearchFields,
  type PaginationState,
  type UserQueryInput,
  type UserTextFiltersMap,
  type UserWhereInput,
} from '../types/user-query.types';

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 5;

const buildContainsFilter = (value?: string) => {
  const normalizedValue = value?.trim();

  return normalizedValue ? { contains: normalizedValue } : undefined;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const safeParseJsonObject = (
  value: string,
): Record<string, unknown> | undefined => {
  try {
    const parsed = JSON.parse(value);

    return isPlainObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const parseFilterObject = (
  filters: UserQueryInput['filters'],
): Record<string, unknown> | undefined => {
  if (!filters) {
    return undefined;
  }

  if (typeof filters === 'string') {
    return safeParseJsonObject(filters);
  }

  return isPlainObject(filters) ? filters : undefined;
};

const parseBooleanValue = (value: unknown): boolean | undefined => {
  if (typeof value === 'boolean') {
    return value;
  }

  if (value === 'true') {
    return true;
  }

  if (value === 'false') {
    return false;
  }

  return undefined;
};

const parseNumberValue = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
};

const buildTextFilters = (query: UserQueryInput): UserTextFiltersMap =>
  (
    [
      ['name', query.name],
      ['email', query.email],
      ['phone', query.phone],
    ] as const
  ).reduce<UserTextFiltersMap>((acc, [field, value]) => {
    const filter = buildContainsFilter(value);

    if (filter) {
      acc[field] = filter;
    }

    return acc;
  }, {});

const buildObjectTextFilters = (
  filters: UserQueryInput['filters'],
): UserTextFiltersMap => {
  const parsedFilters = parseFilterObject(filters);

  if (!parsedFilters) {
    return {};
  }

  return userSearchFields.reduce<UserTextFiltersMap>((acc, field) => {
    const value = parsedFilters[field];
    const filter = buildContainsFilter(typeof value === 'string' ? value : undefined);

    if (filter) {
      acc[field] = filter;
    }

    return acc;
  }, {});
};

const buildScalarFilters = (query: UserQueryInput): UserWhereInput => {
  const where: UserWhereInput = {};

  if (query.gender !== undefined) {
    where.gender = query.gender;
  }

  if (query.roleId !== undefined) {
    where.roleId = query.roleId;
  }

  return where;
};

const buildObjectScalarFilters = (
  filters: UserQueryInput['filters'],
): UserWhereInput => {
  const parsedFilters = parseFilterObject(filters);

  if (!parsedFilters) {
    return {};
  }

  const where: UserWhereInput = {};
  const gender = parseBooleanValue(parsedFilters.gender);
  const roleId = parseNumberValue(parsedFilters.roleId);

  if (gender !== undefined) {
    where.gender = gender;
  }

  if (roleId !== undefined) {
    where.roleId = roleId;
  }

  return where;
};

const buildSearchWhere = (search?: string): UserWhereInput | undefined => {
  const normalizedSearch = search?.trim();

  if (!normalizedSearch) {
    return undefined;
  }

  return {
    OR: userSearchFields.map((field) => ({
      [field]: {
        contains: normalizedSearch,
      },
    })),
  };
};

const hasWhereKeys = (
  value: UserWhereInput | undefined,
): value is UserWhereInput => value !== undefined && Object.keys(value).length > 0;

export const normalizeUserPagination = (
  query: Pick<UserQueryInput, 'page' | 'pageSize'>,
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

export const buildUserWhere = (query: UserQueryInput): UserWhereInput => {
  const conditions: UserWhereInput[] = [{ isDeleted: false }];
  const textFilters = {
    ...buildObjectTextFilters(query.filters),
    ...buildTextFilters(query),
  };
  const scalarFilters = {
    ...buildObjectScalarFilters(query.filters),
    ...buildScalarFilters(query),
  };
  const searchWhere = buildSearchWhere(query.search);

  if (hasWhereKeys(textFilters)) {
    conditions.push(textFilters);
  }

  if (hasWhereKeys(scalarFilters)) {
    conditions.push(scalarFilters);
  }

  if (searchWhere) {
    conditions.push(searchWhere);
  }

  return conditions.length === 1 ? conditions[0] : { AND: conditions };
};
