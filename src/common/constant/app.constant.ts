import * as fs from 'node:fs';
import * as path from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { Logger } from '@nestjs/common';

// Ưu tiên .env trong airbnb_backend/ bất kể thư mục chạy lệnh (cwd), rồi mới fallback sang .env gốc.
const envCandidates = [
  path.resolve(__dirname, '../../../.env'),
  path.resolve(process.cwd(), 'airbnb_backend/.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../.env'),
];
const seenEnvPaths = new Set<string>();
for (const envPath of envCandidates) {
  const normalized = path.normalize(envPath);
  if (seenEnvPaths.has(normalized)) continue;
  seenEnvPaths.add(normalized);
  if (fs.existsSync(normalized)) {
    loadDotenv({ path: normalized });
  }
}

export const PORT = process.env.PORT;
export const DATABASE_URL = process.env.DATABASE_URL;
export const ACCESS_TOKEN_SECRET = process.env.ACCESS_TOKEN_SECRET;
export const REFRESH_TOKEN_SECRET = process.env.REFRESH_TOKEN_SECRET;
export const CLOUDINARY_URL = process.env.CLOUDINARY_URL;

export const GEMINI_API_KEY = (process.env.GEMINI_API_KEY ?? '').trim();
export const GEMINI_MODEL =
  (process.env.GEMINI_MODEL ?? '').trim() || 'gemini-3.5-flash';

export const MOCK_PAYMENT_EXPIRE_MINUTES = Math.max(
  1,
  Number(process.env.MOCK_PAYMENT_EXPIRE_MINUTES || 15) || 15,
);

export const BOOKING_AUTO_COMPLETE_GRACE_HOURS = Math.max(
  1,
  Number(process.env.BOOKING_AUTO_COMPLETE_GRACE_HOURS || 24) || 24,
);

export const VIETQR_BANK_ID = (process.env.VIETQR_BANK_ID ?? '').trim();
export const VIETQR_ACCOUNT_NO = (process.env.VIETQR_ACCOUNT_NO ?? '').trim();
export const VIETQR_ACCOUNT_NAME = (
  process.env.VIETQR_ACCOUNT_NAME ?? ''
).trim();

const missingVietQrKeys = [
  !VIETQR_BANK_ID ? 'VIETQR_BANK_ID' : null,
  !VIETQR_ACCOUNT_NO ? 'VIETQR_ACCOUNT_NO' : null,
  !VIETQR_ACCOUNT_NAME ? 'VIETQR_ACCOUNT_NAME' : null,
].filter((key): key is string => Boolean(key));

// Thông tin xác thực do Stayly tự đặt rồi khai báo với VietQR khi đăng ký Transaction Sync.
export const VIETQR_CALLBACK_USERNAME = (
  process.env.VIETQR_CALLBACK_USERNAME ?? ''
).trim();
export const VIETQR_CALLBACK_PASSWORD =
  process.env.VIETQR_CALLBACK_PASSWORD ?? '';
export const VIETQR_CALLBACK_TOKEN_SECRET =
  process.env.VIETQR_CALLBACK_TOKEN_SECRET ?? '';

const missingVietQrCallbackKeys = [
  !VIETQR_CALLBACK_USERNAME ? 'VIETQR_CALLBACK_USERNAME' : null,
  !VIETQR_CALLBACK_PASSWORD ? 'VIETQR_CALLBACK_PASSWORD' : null,
  !VIETQR_CALLBACK_TOKEN_SECRET ? 'VIETQR_CALLBACK_TOKEN_SECRET' : null,
].filter((key): key is string => Boolean(key));

new Logger('Config').log({
  PORT,
  DATABASE_URL: DATABASE_URL ? 'SET' : 'MISSING',
  ACCESS_TOKEN_SECRET: ACCESS_TOKEN_SECRET ? 'SET' : 'MISSING',
  REFRESH_TOKEN_SECRET: REFRESH_TOKEN_SECRET ? 'SET' : 'MISSING',
  CLOUDINARY_URL: CLOUDINARY_URL ? 'SET' : 'MISSING',
  GEMINI_API_KEY: GEMINI_API_KEY ? 'SET' : 'MISSING',
  GEMINI_MODEL,
  MOCK_PAYMENT_EXPIRE_MINUTES,
  BOOKING_AUTO_COMPLETE_GRACE_HOURS,
  VIETQR_CONFIG:
    missingVietQrKeys.length === 0
      ? 'SET'
      : `MISSING (${missingVietQrKeys.join(', ')})`,
  VIETQR_CALLBACK:
    missingVietQrCallbackKeys.length === 0
      ? 'SET'
      : `MISSING (${missingVietQrCallbackKeys.join(', ')})`,
});
