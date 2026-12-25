/**
 * Tiện ích chuẩn hóa & khớp từ khóa tìm kiếm tiếng Việt (không phân biệt dấu,
 * đồng nhất đ/d, tách đa từ và ánh xạ song ngữ Việt ↔ Anh cho mô hình kinh doanh).
 */

const COMBINING_MARKS_REGEX = /[\u0300-\u036f]/g;
const PUNCTUATION_REGEX = /[,.\-_/\\()[\]{}|:;'"!?@#%^&*+=~`]+/g;
const WHITESPACE_REGEX = /\s+/g;

/** Chuẩn hóa chuỗi về chữ thường không dấu (đ/Đ → d), bỏ dấu câu và gom khoảng trắng. */
export const normalizeVietnameseText = (input?: string | null): string => {
  if (!input) return '';
  return input
    .trim()
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(COMBINING_MARKS_REGEX, '')
    .replace(PUNCTUATION_REGEX, ' ')
    .replace(WHITESPACE_REGEX, ' ')
    .trim();
};

/** Tách từ khóa tìm kiếm thành danh sách token duy nhất đã chuẩn hóa. */
export const tokenizeSearchQuery = (input?: string | null): string[] => {
  const normalized = normalizeVietnameseText(input);
  if (!normalized) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const part of normalized.split(' ')) {
    if (part && !seen.has(part)) {
      seen.add(part);
      tokens.push(part);
    }
  }
  return tokens;
};

/** Trả về các từ đồng nghĩa Việt ↔ Anh cho tên mô hình kinh doanh trong bảng `LoaiHinhKinhDoanh`. */
export const getBusinessTypeSearchAliases = (
  rawName?: string | null,
): string[] => {
  const normalized = normalizeVietnameseText(rawName);
  if (!normalized) return [];
  switch (normalized) {
    case 'hotel':
    case 'khach san':
      return ['hotel', 'khach san'];
    case 'apartment':
    case 'can ho':
      return ['apartment', 'can ho', 'chung cu'];
    case 'house':
    case 'nha rieng':
    case 'nha nguyen can':
      return ['house', 'nha rieng', 'nha nguyen can'];
    case 'villa':
    case 'biet thu':
      return ['villa', 'biet thu'];
    case 'homestay':
    case 'nha dan':
      return ['homestay', 'nha dan'];
    case 'resort':
    case 'nghi duong':
    case 'khu nghi duong':
      return ['resort', 'nghi duong', 'khu nghi duong'];
    default:
      return [normalized];
  }
};

/**
 * Kiểm tra mọi token trong [query] đều xuất hiện trong tổ hợp các trường [searchableFields].
 * Hỗ trợ tìm kiếm tự nhiên như "da lat, lam dong", "khach san boston", "biet thu phu quoc", "bo fifa", "my".
 */
export const matchesAllSearchTokens = (
  query: string | null | undefined,
  searchableFields: Array<string | null | undefined>,
): boolean => {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) return true;

  const haystack = searchableFields
    .map((field) => normalizeVietnameseText(field))
    .filter(Boolean)
    .join(' ');
  if (!haystack) return false;

  return tokens.every((token) => haystack.includes(token));
};

/**
 * Tính điểm độ phù hợp địa điểm (0 = không khớp; càng cao càng ưu tiên lên đầu gợi ý).
 */
export const scoreLocationSearchMatch = (
  location: {
    ten_vi_tri?: string | null;
    tinh_thanh?: string | null;
    quoc_gia?: string | null;
  },
  query?: string | null,
): number => {
  const normalizedQuery = normalizeVietnameseText(query);
  if (!normalizedQuery) return 1;

  const name = normalizeVietnameseText(location.ten_vi_tri);
  const province = normalizeVietnameseText(location.tinh_thanh);
  const country = normalizeVietnameseText(location.quoc_gia);
  const display = [name, province].filter(Boolean).join(' ');
  const combined = [name, province, country].filter(Boolean).join(' ');

  if (
    !matchesAllSearchTokens(normalizedQuery, [name, province, country])
  ) {
    return 0;
  }

  if (name === normalizedQuery || display === normalizedQuery) return 100;
  if (province === normalizedQuery) return 95;
  if (name.startsWith(normalizedQuery)) return 90;
  if (display.startsWith(normalizedQuery)) return 85;
  if (province.startsWith(normalizedQuery)) return 80;
  if (name.includes(normalizedQuery)) return 70;
  if (province.includes(normalizedQuery)) return 60;
  if (country === normalizedQuery || country.startsWith(normalizedQuery)) {
    return 50;
  }
  if (combined.includes(normalizedQuery)) return 45;
  return 35;
};
