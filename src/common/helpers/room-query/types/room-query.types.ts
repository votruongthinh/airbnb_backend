import type { Prisma } from 'src/modules-system/prisma/generated/prisma/client.js';

export const roomBooleanFields = [
  'may_giat',
  'ban_la',
  'ti_vi',
  'dieu_hoa',
  'wifi',
  'bep',
  'do_xe',
  'ho_boi',
  'tu_lanh',
  'dung_cu_nau_an',
  'bbq',
  'khu_vui_choi_tre_em',
  'tien_ich_tre_em',
  'cho_phep_thu_cung',
] as const;

export type RoomBooleanField = (typeof roomBooleanFields)[number];

export type RoomQueryInput = {
  page?: number;
  pageSize?: number;
  ten_phong?: string;
  minPrice?: number;
  maxPrice?: number;
  khach?: number;
  so_phong?: number;
  phong_ngu?: number;
  phong_tam?: number;
  giuong?: number;
  id_vi_tri?: number;
  vi_tri_Id?: number;
  loai_hinh_id?: number;
  trang_thai?: 'pending' | 'approved' | 'rejected';
  may_giat?: boolean;
  ban_la?: boolean;
  ti_vi?: boolean;
  dieu_hoa?: boolean;
  wifi?: boolean;
  bep?: boolean;
  do_xe?: boolean;
  ho_boi?: boolean;
  cho_phep_thu_cung?: boolean;
  so_thu_cung?: number;
  checkIn?: string;
  checkOut?: string;
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'rating_desc';
};

export type RoomWhereInput = Prisma.PhongWhereInput;

export type PaginationState = {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
  hasPagination: boolean;
};
