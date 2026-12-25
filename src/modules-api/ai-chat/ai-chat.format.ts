import {
  CHILD_SURCHARGE_MAX_AGE,
  CHILD_SURCHARGE_MIN_AGE,
} from 'src/common/helpers/booking-query/utils/booking-query.utils';
import {
  AMENITY_LABELS,
  Amenity,
  BOOKING_STATUS_LABELS,
  CHECK_TIMES,
  ESTIMATE_NOTE,
  FOOTER,
  INTENT_RULES,
  MESSAGE_MAX_LENGTH,
  RECENT_ROOMS_TAG,
  SORTS,
  REFUND_STATUS_LABELS,
  USER_TAG,
} from './ai-chat.prompt';

import { QueryRoomDto } from '../room/dto/query-room.dto';

// Hàm thuần của Trợ lý Stayly: chuẩn hóa dữ liệu vào và ghép câu trả lời từ dữ liệu DB (không gọi DB, không gọi Gemini).

export type RoomItem = Record<string, any>;
// minRating không có trong QueryRoomDto: service tự lọc sau khi lấy dữ liệu.
export type SearchQuery = QueryRoomDto & { minRating?: number };

// priority = thứ tự bỏ khi gợi ý gần đúng: nhỏ bỏ trước; giá bỏ sau cùng vì ngân sách quan trọng nhất.
export const PRIORITY = {
  amenities: 1,
  rating: 2,
  type: 6,
  pets: 7,
  guests: 8,
  price: 9,
};
const COUNT_FIELDS = [
  { field: 'phong_ngu', unit: 'phòng ngủ', priority: 5 },
  { field: 'phong_tam', unit: 'phòng tắm', priority: 4 },
  { field: 'giuong', unit: 'giường', priority: 3 },
] as const;
export type RecentRoom = { ten_phong: string; line: string };
export type ReplyOptions = { hasDates: boolean; nights?: number };
// Điều kiện có thể nới khi không có phòng khớp đủ.
export type SoftFilter<Q> = {
  label: string;
  priority: number;
  remove: (query: Q) => void;
  // Giá trị thực của phòng cho điều kiện bị nới, ví dụ "4 khách".
  actual: (room: RoomItem) => string | undefined;
  // Càng nhỏ càng gần yêu cầu; dùng để sắp xếp gợi ý.
  distance?: (room: RoomItem) => number;
};

const DAY_MS = 24 * 60 * 60 * 1000;
export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const MONTH_ONLY = /^\d{4}-(0[1-9]|1[0-2])$/;

// ---------- Chuẩn hóa dữ liệu vào ----------

export function normalizeMessage(text: string) {
  return text
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MESSAGE_MAX_LENGTH);
}

// Bản không dấu, viết thường: "Đà Lạt" và "da lat" so khớp được với nhau.
export function toUnaccented(text: string) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Bỏ < > để người dùng (hoặc tên phòng do host đặt) không tự đóng thẻ và chèn nội dung như lời của hệ thống.
const stripTags = (text: string) => text.replace(/[<>]/g, '');

export const wrapUserMessage = (text: string) =>
  `<${USER_TAG}>${stripTags(text)}</${USER_TAG}>`;

export function recentRoomsContext(rooms: RecentRoom[]) {
  const lines = rooms.map((room, index) => `${index + 1}. ${room.line}`);
  return `<${RECENT_ROOMS_TAG}>\n${lines.join('\n')}\n</${RECENT_ROOMS_TAG}>`;
}

export function toRecentRoom(room: RoomItem): RecentRoom {
  return {
    ten_phong: roomTitle(room),
    line: stripTags(roomLine(room)).slice(0, 200),
  };
}

export function findByUnaccented(names: string[], input: string) {
  const key = toUnaccented(input);
  const pairs = names.map((name) => ({ name, plain: toUnaccented(name) }));
  return (
    pairs.find((p) => p.plain === key) ??
    pairs.find((p) => p.plain.includes(key) || key.includes(p.plain))
  )?.name;
}

export function parseJsonObject(text?: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text ?? '');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function toText(value: unknown, maxLength = 100) {
  if (typeof value !== 'string') return undefined;
  return normalizeMessage(value).slice(0, maxLength) || undefined;
}

export function toTextList(value: unknown, max: number) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => toText(item))
    .filter((item): item is string => Boolean(item))
    .slice(0, max);
}

export function toPositiveInt(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : undefined;
}

export function toNonNegativeInt(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

export function toNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

// Không dùng `in`: "toString", "constructor"... cũng là key kế thừa của object.
export function isOwnKey<T extends object>(
  object: T,
  key: unknown,
): key is keyof T {
  return typeof key === 'string' && Object.hasOwn(object, key);
}

export function toAmenities(value: unknown): Amenity[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter((item): item is Amenity => isOwnKey(AMENITY_LABELS, item)),
    ),
  ];
}

export class GeminiTimeoutError extends Error {
  constructor(readonly ms: number) {
    super(`Gemini không phản hồi sau ${ms}ms`);
    this.name = 'GeminiTimeoutError';
  }
}

// Chạy lời gọi với giới hạn thời gian; quá hạn thì hủy request (abortSignal) và ném GeminiTimeoutError.
export async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new GeminiTimeoutError(ms));
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// Hết quota (429), quá tải (503) hoặc quá thời gian thì model khác vẫn có thể trả lời; lỗi khác (400...) thì không.
export function shouldTryFallback(error: unknown) {
  if (error instanceof GeminiTimeoutError) return true;
  const { status, message } = (error ?? {}) as {
    status?: number;
    message?: string;
  };
  return (
    status === 429 ||
    status === 503 ||
    /RESOURCE_EXHAUSTED|UNAVAILABLE/.test(String(message ?? ''))
  );
}

// Phân loại câu đơn giản bằng luật trên bản không dấu. strict: dùng trước Gemini; loose: thêm luật rộng khi Gemini lỗi.
export function classifyByRules(
  text: string,
  mode: 'strict' | 'loose',
): Record<string, unknown> | null {
  const plain = toUnaccented(text);
  for (const rule of INTENT_RULES) {
    const patterns =
      mode === 'loose' ? [...rule.strict, ...(rule.loose ?? [])] : rule.strict;
    if (patterns.some((pattern) => pattern.test(plain)))
      return { ...rule.data };
  }
  return null;
}

// ---------- Ngày tháng ----------

// en-CA cho định dạng YYYY-MM-DD.
export const toVietnamDate = (value: Date | string | number) =>
  new Date(value).toLocaleDateString('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
  });

export const todayInVietnam = () => toVietnamDate(Date.now());

export function nextDay(isoDate: string) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  // Ngày sai thì giữ nguyên để buildRoomWhere báo lỗi "Khoảng ngày tìm kiếm không hợp lệ".
  if (Number.isNaN(date.getTime())) return isoDate;
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function nightsBetween(checkIn: string, checkOut: string) {
  const nights =
    (Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) /
    DAY_MS;
  return Number.isInteger(nights) && nights >= 1 ? nights : undefined;
}

export const formatDate = (isoDate: string) =>
  isoDate.split('-').reverse().join('/');
export const formatPrice = (value: unknown) =>
  `${Number(value).toLocaleString('vi-VN')}đ`;
export const formatRating = (value: number) =>
  value.toLocaleString('vi-VN', { maximumFractionDigits: 1 });

// ---------- Phòng ----------

// Điểm trung bình từ các bình luận chưa xóa mềm mà findAllRooms đã kèm theo.
export function ratingStats(room: RoomItem) {
  const stars = ((room.BinhLuan ?? []) as { sao_binh_luan?: number | null }[])
    .map((comment) => Number(comment.sao_binh_luan))
    .filter((star) => star >= 1 && star <= 5);
  return {
    count: stars.length,
    average: stars.length
      ? stars.reduce((sum, star) => sum + star, 0) / stars.length
      : undefined,
  };
}

export function ratingText(room: RoomItem) {
  const { average, count } = ratingStats(room);
  return average === undefined
    ? 'chưa có đánh giá'
    : `${formatRating(average)}/5 sao (${count} lượt đánh giá)`;
}

export const roomTitle = (room: RoomItem) =>
  String(room.ten_phong ?? '').trim();

function roomLocation(room: RoomItem) {
  const viTri = room.ViTri as
    | { ten_vi_tri?: string; tinh_thanh?: string }
    | undefined;
  return [viTri?.ten_vi_tri, viTri?.tinh_thanh].filter(Boolean).join(', ');
}

const roomType = (room: RoomItem) =>
  (room.LoaiHinhKinhDoanh as { ten_loai?: string } | undefined)?.ten_loai;

export function roomLine(room: RoomItem, extras: string[] = []) {
  return [
    roomTitle(room),
    `${formatPrice(room.gia_tien)}/đêm`,
    roomLocation(room),
    ...extras,
  ]
    .filter(Boolean)
    .join(' – ');
}

// Tạm tính = giá mỗi đêm × số đêm, giống cách tính tiền phòng khi đặt (chưa gồm phụ thu, giảm giá).
const estimate = (room: RoomItem, nights?: number) =>
  nights
    ? [`tạm tính ${nights} đêm ${formatPrice(Number(room.gia_tien) * nights)}`]
    : [];

export function roomsReply(
  rooms: RoomItem[],
  total: number,
  { hasDates, nights }: ReplyOptions,
) {
  const kind = hasDates ? 'còn trống' : 'phù hợp';
  const header =
    total > rooms.length
      ? `Mình tìm được ${total} phòng ${kind}, đây là ${rooms.length} phòng đầu tiên:`
      : `Mình tìm được ${rooms.length} phòng ${kind}:`;
  return [
    header,
    ...rooms.map((room) => `• ${roomLine(room, estimate(room, nights))}`),
    ...(nights ? [ESTIMATE_NOTE] : []),
    FOOTER,
  ].join('\n');
}

export function relaxedReply<Q>(
  rooms: RoomItem[],
  dropped: SoftFilter<Q>[],
  { hasDates, nights }: ReplyOptions,
) {
  const labels = dropped.map((filter) => `"${filter.label}"`).join(', ');
  const header = `Hiện chưa có phòng đáp ứng đủ các điều kiện trên. Nếu bỏ điều kiện ${labels}, có ${rooms.length} phòng ${hasDates ? 'còn trống ' : ''}gần với yêu cầu nhất:`;
  const lines = rooms.map((room) => {
    const extras = dropped
      .map((filter) => filter.actual(room))
      .filter((text): text is string => Boolean(text));
    return `• ${roomLine(room, [...extras, ...estimate(room, nights)])}`;
  });
  return [header, ...lines, ...(nights ? [ESTIMATE_NOTE] : []), FOOTER].join(
    '\n',
  );
}

function roomAddress(room: RoomItem) {
  return [
    typeof room.dia_chi_chi_tiet === 'string'
      ? room.dia_chi_chi_tiet.trim()
      : '',
    roomLocation(room),
  ]
    .filter(Boolean)
    .join(', ');
}

function roomCapacity(room: RoomItem) {
  return [
    `tối đa ${room.khach} khách`,
    room.phong_ngu && `${room.phong_ngu} phòng ngủ`,
    room.giuong && `${room.giuong} giường`,
    room.phong_tam && `${room.phong_tam} phòng tắm`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function roomAmenities(room: RoomItem) {
  const list = (Object.keys(AMENITY_LABELS) as Amenity[])
    .filter((field) => field !== 'cho_phep_thu_cung' && room[field] === true)
    .map((field) => AMENITY_LABELS[field]);
  return list.length ? list.join(', ') : 'chưa cập nhật';
}

function roomPets(room: RoomItem) {
  if (!room.cho_phep_thu_cung) return 'không nhận';
  const fee = Number(room.phu_thu_thu_cung ?? 0);
  return `nhận tối đa ${room.so_thu_cung_toi_da} con${fee ? `, phụ thu ${formatPrice(fee)}/con/đêm` : ', không phụ thu'}`;
}

function roomChildFee(room: RoomItem) {
  const fee = Number(room.phu_thu_tre_em ?? 0);
  return fee ? `phụ thu ${formatPrice(fee)}/trẻ/đêm` : 'không phụ thu';
}

export function roomDetailLines(room: RoomItem) {
  const address = roomAddress(room);
  const type = roomType(room);
  return [
    `• Giá: ${formatPrice(room.gia_tien)}/đêm`,
    address && `• Địa chỉ: ${address}`,
    type && `• Loại hình: ${type}`,
    `• Sức chứa: ${roomCapacity(room)}`,
    `• Tiện ích: ${roomAmenities(room)}`,
    `• Thú cưng: ${roomPets(room)}`,
    `• Trẻ em ${CHILD_SURCHARGE_MIN_AGE}–${CHILD_SURCHARGE_MAX_AGE} tuổi: ${roomChildFee(room)}`,
    `• Đánh giá: ${ratingText(room)}`,
    `• ${CHECK_TIMES}`,
  ].filter((line): line is string => Boolean(line));
}

// Nhiều phòng cùng khớp tên mà không có phòng trùng hẳn: liệt kê để người dùng chọn, không tự đoán.
export function ambiguousRoomsReply(name: string, rooms: RoomItem[]) {
  return [
    `Có ${rooms.length} phòng khớp với "${name}":`,
    ...rooms.map((room, index) => `${index + 1}. ${roomLine(room)}`),
    'Bạn muốn chọn phòng nào? Bạn có thể trả lời "phòng thứ 1", "phòng thứ 2"…',
  ].join('\n');
}

export function compareReply(rooms: RoomItem[]) {
  const row = (label: string, value: (room: RoomItem) => string) =>
    `• ${label}: ${rooms.map((room) => `${roomTitle(room)}: ${value(room)}`).join(' | ')}`;
  const cheapest = [...rooms].sort(
    (a, b) => Number(a.gia_tien) - Number(b.gia_tien),
  )[0];
  const rated = rooms.filter((room) => ratingStats(room).average !== undefined);
  const bestRated = [...rated].sort(
    (a, b) => (ratingStats(b).average ?? 0) - (ratingStats(a).average ?? 0),
  )[0];
  return [
    `So sánh ${rooms.map((room) => `"${roomTitle(room)}"`).join(' và ')}:`,
    row('Giá', (room) => `${formatPrice(room.gia_tien)}/đêm`),
    row('Vị trí', (room) => roomLocation(room) || 'chưa cập nhật'),
    row('Loại hình', (room) => roomType(room) ?? 'chưa cập nhật'),
    row('Sức chứa', roomCapacity),
    row('Tiện ích', roomAmenities),
    row('Thú cưng', roomPets),
    row('Đánh giá', ratingText),
    `Rẻ nhất: ${roomTitle(cheapest)}.${bestRated ? ` Đánh giá cao nhất: ${roomTitle(bestRated)}.` : ''}`,
    FOOTER,
  ].join('\n');
}

// Gộp các ngày liên tiếp: ["2026-12-01","2026-12-02","2026-12-05"] → "01–02/12, 05/12".
export function compressDates(dates: string[]) {
  const ranges: string[][] = [];
  for (const date of dates) {
    const last = ranges[ranges.length - 1];
    if (last && nextDay(last[last.length - 1]) === date) last.push(date);
    else ranges.push([date]);
  }
  return ranges
    .map((range) => {
      const [, startMonth, startDay] = range[0].split('-');
      const [, endMonth, endDay] = range[range.length - 1].split('-');
      return range.length === 1
        ? `${startDay}/${startMonth}`
        : `${startDay}–${endDay}/${endMonth}`;
    })
    .join(', ');
}

export function freeNightsReply(
  room: RoomItem,
  month: string,
  free: string[],
  booked: string[],
  fromToday: boolean,
) {
  const [year, monthNumber] = month.split('-');
  const header = `Lịch trống của phòng "${roomTitle(room)}" trong tháng ${monthNumber}/${year} (tính theo đêm${fromToday ? ', từ hôm nay' : ''}):`;
  const body = !booked.length
    ? ['• Còn trống tất cả các đêm.']
    : !free.length
      ? ['• Đã kín lịch tất cả các đêm.']
      : [
          `• Còn trống: ${compressDates(free)}`,
          `• Đã có khách: ${compressDates(booked)}`,
        ];
  return [header, ...body, FOOTER].join('\n');
}

// ---------- Dữ liệu của chính người dùng ----------

const bookingStatus = (status: unknown) =>
  isOwnKey(BOOKING_STATUS_LABELS, status)
    ? BOOKING_STATUS_LABELS[status]
    : typeof status === 'string'
      ? status
      : '';

const roomOf = (item: RoomItem) =>
  String(
    (item.Phong as { ten_phong?: string } | undefined)?.ten_phong ?? '',
  ).trim();

export function myBookingsReply(items: RoomItem[], total: number) {
  if (!items.length) return 'Bạn chưa có đơn đặt phòng nào phù hợp.';
  const header =
    total > items.length
      ? `Bạn có ${total} đơn đặt phòng, đây là ${items.length} đơn gần nhất:`
      : `Bạn có ${items.length} đơn đặt phòng:`;
  const lines = items.map((item) => {
    const range = `${formatDate(toVietnamDate(item.ngay_den as string))} → ${formatDate(toVietnamDate(item.ngay_di as string))}`;
    const total = Number(item.tong_tien ?? item.tam_tinh ?? 0);
    return `• #${item.id} ${roomOf(item)} – ${range} – ${bookingStatus(item.trang_thai)}${total ? ` – ${formatPrice(total)}` : ''}`;
  });
  return [header, ...lines, 'Xem chi tiết ở mục Chuyến đi.'].join('\n');
}

export function myRefundsReply(items: RoomItem[]) {
  const refunds = items.filter((item) => item.HoanTien);
  if (!refunds.length) return 'Bạn chưa có khoản hoàn tiền nào.';
  const lines = refunds.map((item) => {
    const refund = item.HoanTien as {
      ty_le_hoan?: number;
      so_tien_hoan?: number;
      trang_thai?: string;
    };
    return `• #${item.id} ${roomOf(item)} – hoàn ${refund.ty_le_hoan ?? 0}% = ${formatPrice(refund.so_tien_hoan ?? 0)} – ${REFUND_STATUS_LABELS[refund.trang_thai ?? ''] ?? refund.trang_thai}`;
  });
  return ['Các khoản hoàn tiền của bạn:', ...lines].join('\n');
}

export function myVouchersReply(items: RoomItem[]) {
  if (!items.length) return 'Bạn chưa có voucher nào còn dùng được.';
  const lines = items.map((item) => {
    const voucher = (item.Voucher ?? {}) as {
      ma_voucher?: string;
      ten_voucher?: string;
      loai_giam_gia?: string;
      gia_tri_giam?: number;
      giam_toi_da?: number | null;
      don_toi_thieu?: number;
    };
    const discount =
      voucher.loai_giam_gia === 'PERCENT'
        ? `giảm ${voucher.gia_tri_giam}%${voucher.giam_toi_da ? ` (tối đa ${formatPrice(voucher.giam_toi_da)})` : ''}`
        : `giảm ${formatPrice(voucher.gia_tri_giam ?? 0)}`;
    const minOrder = Number(voucher.don_toi_thieu ?? 0);
    return `• ${voucher.ma_voucher} – ${voucher.ten_voucher} – ${discount}${minOrder ? ` – đơn từ ${formatPrice(minOrder)}` : ''} – hạn dùng ${formatDate(toVietnamDate(item.ngay_het_han as string))}`;
  });
  return ['Voucher còn dùng được của bạn:', ...lines].join('\n');
}

export function myVipReply(item: RoomItem) {
  const tier = (item.member as { HangVip?: RoomItem } | null)?.HangVip;
  if (!tier) return 'Hệ thống chưa có thông tin hạng VIP của bạn.';
  const maxDiscount = Number(tier.giam_toi_da_moi_don ?? 0);
  const lines = [
    `Hạng VIP của bạn: ${tier.ten_hang} – giảm ${tier.ty_le_giam_gia}% mỗi đơn${maxDiscount ? ` (tối đa ${formatPrice(maxDiscount)})` : ''}.`,
  ];
  const next = item.next_tier as { ten_hang?: string } | null;
  const progress = item.progress as {
    missing_spend?: number;
    missing_orders?: number;
  } | null;
  if (next && progress) {
    const missing = [
      progress.missing_spend &&
        `chi tiêu thêm ${formatPrice(progress.missing_spend)}`,
      progress.missing_orders &&
        `hoàn thành thêm ${progress.missing_orders} đơn`,
    ].filter(Boolean);
    lines.push(
      missing.length
        ? `Để lên hạng ${next.ten_hang}: ${missing.join(' và ')}.`
        : `Bạn đã đủ điều kiện lên hạng ${next.ten_hang}.`,
    );
  } else {
    lines.push('Bạn đang ở hạng cao nhất.');
  }
  return lines.join('\n');
}

export function myFavoritesReply(items: RoomItem[]) {
  if (!items.length) return 'Bạn chưa lưu phòng nào vào Yêu thích.';
  const lines = items
    .slice(0, 10)
    .map((item) => `• ${roomLine((item.Phong ?? {}) as RoomItem)}`);
  return [
    `Bạn đã lưu ${items.length} phòng:`,
    ...lines,
    'Xem đầy đủ ở mục Yêu thích.',
  ].join('\n');
}

// Bộ lọc theo thuộc tính phòng (khách, số phòng, thú cưng, giá, sao, tiện ích, sắp xếp) từ JSON Gemini; ghi vào query và criteria.
export function addAttributeFilters(
  data: Record<string, unknown>,
  nights: number | undefined,
  query: SearchQuery,
  addSoft: (filter: SoftFilter<SearchQuery>) => void,
  criteria: string[],
): { children: number; needsDates?: boolean } {
  // Sức chứa phòng tính cả trẻ em (giống kiểm tra khi đặt phòng).
  const adults = toPositiveInt(data.nguoi_lon);
  const children = toNonNegativeInt(data.tre_em) ?? 0;
  const guests = adults ? adults + children : toPositiveInt(data.khach);
  if (guests) {
    query.khach = guests;
    addSoft({
      label: `${guests} khách${children ? ` (${children} trẻ em)` : ''}`,
      priority: PRIORITY.guests,
      remove: (q) => delete q.khach,
      actual: (room) => `tối đa ${room.khach} khách`,
      distance: (room) => Math.abs(Number(room.khach) - guests),
    });
  }

  for (const { field, unit, priority } of COUNT_FIELDS) {
    const value = toPositiveInt(data[field]);
    if (!value) continue;
    query[field] = value;
    addSoft({
      label: `${value} ${unit}`,
      priority,
      remove: (q) => delete q[field],
      actual: (room) => `${room[field] ?? 0} ${unit}`,
      distance: (room) => Math.abs(Number(room[field] ?? 0) - value),
    });
  }

  const pets = toPositiveInt(data.so_thu_cung);
  if (pets) {
    query.so_thu_cung = pets;
    addSoft({
      label: `${pets} thú cưng`,
      priority: PRIORITY.pets,
      remove: (q) => delete q.so_thu_cung,
      actual: (room) =>
        room.cho_phep_thu_cung
          ? `nhận tối đa ${room.so_thu_cung_toi_da} thú cưng`
          : 'không nhận thú cưng',
    });
  }

  const budget = toNonNegativeNumber(data.ngan_sach_tong) || undefined;
  if (budget && !nights) return { children, needsDates: true };
  const minPrice = toNonNegativeNumber(data.gia_toi_thieu) || undefined;
  const budgetPerNight = budget && Math.floor(budget / nights!);
  const givenMax = toNonNegativeNumber(data.gia_toi_da) || undefined;
  const maxPrice =
    budgetPerNight && givenMax
      ? Math.min(budgetPerNight, givenMax)
      : (budgetPerNight ?? givenMax);
  if (minPrice || maxPrice) {
    if (minPrice) query.minPrice = minPrice;
    if (maxPrice) query.maxPrice = maxPrice;
    addSoft({
      label: [
        budget && `tổng ngân sách ${formatPrice(budget)} cho ${nights} đêm`,
        minPrice && `giá từ ${formatPrice(minPrice)}`,
        maxPrice && `giá đến ${formatPrice(maxPrice)}/đêm`,
      ]
        .filter(Boolean)
        .join(', '),
      priority: PRIORITY.price,
      remove: (q) => {
        delete q.minPrice;
        delete q.maxPrice;
      },
      // Giá đã có sẵn trong mỗi dòng phòng.
      actual: () => undefined,
      distance: (room) => {
        const price = Number(room.gia_tien);
        if (minPrice && price < minPrice) return minPrice - price;
        if (maxPrice && price > maxPrice) return price - maxPrice;
        return 0;
      },
    });
  }

  const minRating = toNonNegativeNumber(data.so_sao_toi_thieu);
  if (minRating && minRating <= 5) {
    query.minRating = minRating;
    addSoft({
      label: `từ ${formatRating(minRating)} sao`,
      priority: PRIORITY.rating,
      remove: (q) => delete q.minRating,
      actual: (room) => ratingText(room),
      distance: (room) => minRating - (ratingStats(room).average ?? 0),
    });
  }

  const amenities = toAmenities(data.tien_ich);
  if (amenities.length) {
    for (const field of amenities) query[field] = true;
    addSoft({
      label: amenities.map((field) => AMENITY_LABELS[field]).join(', '),
      priority: PRIORITY.amenities,
      remove: (q) => amenities.forEach((field) => delete q[field]),
      actual: (room) => {
        const missing = amenities.filter((field) => room[field] !== true);
        return missing.length
          ? `không có ${missing.map((field) => AMENITY_LABELS[field]).join(', ')}`
          : undefined;
      },
    });
  }

  const sort = isOwnKey(SORTS, data.sap_xep) ? SORTS[data.sap_xep] : null;
  if (sort) {
    query.sort = sort.value;
    criteria.push(sort.label);
  }

  return { children };
}
