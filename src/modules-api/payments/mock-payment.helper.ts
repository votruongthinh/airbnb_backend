import * as crypto from 'node:crypto';

export const MOCK_PAYMENT_METHODS = [
  'SIMULATED',
  'MOCK_WALLET',
  'MOCK_BANK',
] as const;

// MOCK_CARD, VNPAY, SEPAY_VA đã ngừng hỗ trợ: không cho chọn mới nhưng vẫn là giá trị enum DB của giao dịch cũ.
export type MockPaymentMethod =
  | (typeof MOCK_PAYMENT_METHODS)[number]
  | 'MOCK_CARD'
  | 'VNPAY'
  | 'SEPAY_VA';

const MOCK_PAYMENT_METHOD_LABELS: Record<string, string> = {
  SIMULATED: 'Thanh toán trực tuyến',
  MOCK_WALLET: 'Ví điện tử',
  MOCK_BANK: 'Chuyển khoản ngân hàng',
  // Đã ngừng hỗ trợ Thẻ, VNPay, SePay; giữ nhãn để hiển thị giao dịch cũ (enum DB vẫn còn).
  MOCK_CARD: 'Thẻ thanh toán',
  VNPAY: 'VNPay',
  SEPAY_VA: 'Chuyển khoản ngân hàng (SePay)',
};

/**
 * Chuẩn hóa tên phương thức thanh toán về đúng ENUM trong MySQL.
 */
export function normalizeMockPaymentMethod(
  rawMethod?: unknown,
  fallback: MockPaymentMethod = 'SIMULATED',
): MockPaymentMethod {
  if (typeof rawMethod !== 'string') {
    return fallback;
  }

  const normalized = rawMethod.trim().toUpperCase();
  return (MOCK_PAYMENT_METHODS as readonly string[]).includes(normalized)
    ? (normalized as MockPaymentMethod)
    : fallback;
}

/**
 * Trả về tên hiển thị tiếng Việt của phương thức thanh toán.
 */
export function getMockPaymentMethodLabel(rawMethod?: unknown): string {
  const method =
    typeof rawMethod === 'string' ? rawMethod.trim().toUpperCase() : '';
  return (
    MOCK_PAYMENT_METHOD_LABELS[method] ?? MOCK_PAYMENT_METHOD_LABELS.SIMULATED
  );
}

/**
 * Sinh mã phiên thanh toán duy nhất cho bảng ThanhToan.order_id.
 */
export function buildMockOrderId(bookingId: number): string {
  const ts = Date.now().toString(36).toUpperCase();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `MOCKPAY-${bookingId}-${ts}-${suffix}`;
}

/**
 * Sinh mã giao dịch duy nhất cho bảng ThanhToan.trans_id khi PAID.
 */
export function buildMockTransId(paymentId: number): string {
  const ts = Date.now().toString(36).toUpperCase();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `MOCKTX-${paymentId}-${ts}-${suffix}`;
}

/**
 * Tính thời điểm hết hạn của phiên thanh toán.
 */
export function computeMockPaymentExpiry(
  now: Date,
  expireMinutes: number,
): Date {
  const safeMinutes = Number.isFinite(expireMinutes)
    ? Math.max(1, Math.floor(expireMinutes))
    : 15;
  return new Date(now.getTime() + safeMinutes * 60 * 1000);
}

export interface VietQrConfig {
  bankId?: string | null;
  accountNo?: string | null;
  accountName?: string | null;
}

/**
 * Sinh nội dung chuyển khoản chuẩn cho phương thức MOCK_BANK.
 */
export function buildVietQrTransferContent(bookingId: number): string {
  return `STAYLY DP${bookingId}`;
}

/**
 * Sinh ghi chú chuẩn cho bản ghi ThanhToan khi phương thức là MOCK_BANK.
 */
export function buildMockBankNote(bookingId: number): string {
  return `Chuyển khoản ${buildVietQrTransferContent(bookingId)}`;
}

/**
 * Đọc cấu hình VietQR từ biến môi trường (ưu tiên process.env để hỗ trợ runtime/test override).
 */
export function getVietQrConfigFromEnv(): {
  bankId: string;
  accountNo: string;
  accountName: string;
} {
  return {
    bankId: (process.env.VIETQR_BANK_ID ?? '').trim(),
    accountNo: (process.env.VIETQR_ACCOUNT_NO ?? '').trim(),
    accountName: (process.env.VIETQR_ACCOUNT_NAME ?? '').trim(),
  };
}

/**
 * Kiểm tra cấu hình VietQR có đầy đủ để tạo QR hợp lệ hay không.
 */
export function hasCompleteVietQrConfig(config?: VietQrConfig): boolean {
  const bankId = (config?.bankId ?? '').trim();
  const accountNo = (config?.accountNo ?? '').trim();
  const accountName = (config?.accountName ?? '').trim();
  return bankId.length > 0 && accountNo.length > 0 && accountName.length > 0;
}

/**
 * Sinh URL ảnh VietQR compact2 (.svg — khớp định dạng trực tiếp của img.vietqr.io,
 * tránh redirect 301 thiếu CORS header) khi đủ cấu hình và số tiền dương; trả null nếu thiếu cấu hình.
 */
export function buildVietQrUrl(params: {
  bookingId: number;
  amount: number;
  bankId?: string | null;
  accountNo?: string | null;
  accountName?: string | null;
  transferContent?: string;
}): string | null {
  const bankId = (params.bankId ?? '').trim();
  const accountNo = (params.accountNo ?? '').trim();
  const accountName = (params.accountName ?? '').trim();
  const roundedAmount = Math.round(Number(params.amount));

  if (
    !bankId ||
    !accountNo ||
    !accountName ||
    !Number.isFinite(roundedAmount) ||
    roundedAmount <= 0
  ) {
    return null;
  }

  const addInfo =
    params.transferContent?.trim() ||
    buildVietQrTransferContent(params.bookingId);

  return `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNo)}-compact2.svg?amount=${roundedAmount}&addInfo=${encodeURIComponent(addInfo)}&accountName=${encodeURIComponent(accountName)}`;
}

/**
 * Tạo payload chuyển khoản MOCK_BANK (noi_dung_chuyen_khoan & qr_code_url) an toàn.
 */
export function buildMockBankTransferPayload(params: {
  bookingId: number;
  amount: number;
  config?: VietQrConfig;
}): {
  noi_dung_chuyen_khoan: string;
  qr_code_url: string | null;
  missingConfig: boolean;
} {
  const config = params.config ?? getVietQrConfigFromEnv();
  const noi_dung_chuyen_khoan = buildVietQrTransferContent(params.bookingId);
  const qr_code_url = buildVietQrUrl({
    bookingId: params.bookingId,
    amount: params.amount,
    bankId: config.bankId,
    accountNo: config.accountNo,
    accountName: config.accountName,
    transferContent: noi_dung_chuyen_khoan,
  });

  return {
    noi_dung_chuyen_khoan,
    qr_code_url,
    missingConfig: !hasCompleteVietQrConfig(config),
  };
}

const MAX_INT_ID = 2_147_483_647;

/**
 * Đọc mã đơn từ nội dung chuyển khoản ngân hàng gửi về
 * (ngân hàng có thể chèn tiền tố/hậu tố, đổi hoa/thường hoặc bỏ khoảng trắng).
 */
export function parseVietQrBookingId(content: string): number | null {
  const match = /STAYLY\s*DP(\d+)/i.exec(content ?? '');
  const bookingId = match ? Number(match[1]) : NaN;
  return Number.isInteger(bookingId) && bookingId > 0 && bookingId <= MAX_INT_ID
    ? bookingId
    : null;
}

// So sánh hằng thời gian; băm trước để hai vế luôn cùng độ dài.
function safeEqual(a: string, b: string): boolean {
  const hash = (value: string) =>
    crypto.createHash('sha256').update(value).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}

/**
 * Kiểm tra header Basic Auth của API Get Token VietQR với thông tin đã cấu hình.
 */
export function isValidVietQrBasicAuth(
  authorization: string | undefined,
  username: string,
  password: string,
): boolean {
  if (!username || !password || !authorization?.startsWith('Basic ')) {
    return false;
  }
  const decoded = Buffer.from(
    authorization.slice('Basic '.length).trim(),
    'base64',
  ).toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) {
    return false;
  }
  const isUsernameValid = safeEqual(decoded.slice(0, separator), username);
  const isPasswordValid = safeEqual(decoded.slice(separator + 1), password);
  return isUsernameValid && isPasswordValid;
}

const signVietQrCallbackToken = (secret: string, expiresAtMs: number) =>
  crypto
    .createHmac('sha256', secret)
    .update(`vietqr-callback:${expiresAtMs}`)
    .digest('base64url');

/**
 * Tạo Bearer token cho VietQR gọi callback: `<hạn ms>.<HMAC-SHA256>`.
 */
export function createVietQrCallbackToken(
  secret: string,
  expiresAtMs: number,
): string {
  return `${expiresAtMs}.${signVietQrCallbackToken(secret, expiresAtMs)}`;
}

/**
 * Kiểm tra Bearer token callback: đúng chữ ký và chưa hết hạn.
 */
export function isValidVietQrCallbackToken(
  token: string,
  secret: string,
  nowMs: number,
): boolean {
  const [expiresPart, signature, ...rest] = (token ?? '').split('.');
  const expiresAtMs = Number(expiresPart);
  if (
    !secret ||
    !signature ||
    rest.length > 0 ||
    !Number.isSafeInteger(expiresAtMs)
  ) {
    return false;
  }
  return (
    safeEqual(signature, signVietQrCallbackToken(secret, expiresAtMs)) &&
    expiresAtMs > nowMs
  );
}
