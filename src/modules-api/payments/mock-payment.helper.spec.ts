import {
  buildMockBankNote,
  buildMockBankTransferPayload,
  buildMockOrderId,
  buildMockTransId,
  buildVietQrTransferContent,
  buildVietQrUrl,
  computeMockPaymentExpiry,
  createVietQrCallbackToken,
  getMockPaymentMethodLabel,
  isValidVietQrBasicAuth,
  isValidVietQrCallbackToken,
  normalizeMockPaymentMethod,
  parseVietQrBookingId,
} from './mock-payment.helper';

describe('VietQR Transaction Sync helpers', () => {
  it('đọc mã đơn từ nội dung chuyển khoản STAYLY DP{id}, kể cả khi ngân hàng chèn thêm ký tự', () => {
    expect(parseVietQrBookingId('STAYLY DP12')).toBe(12);
    expect(parseVietQrBookingId('MBVCB.123.stayly dp45.CT tu 0123')).toBe(45);
    expect(parseVietQrBookingId('STAYLYDP7')).toBe(7);
    expect(parseVietQrBookingId('DP12')).toBeNull();
    expect(parseVietQrBookingId('')).toBeNull();
    expect(parseVietQrBookingId('STAYLY DP0')).toBeNull();
    expect(parseVietQrBookingId('STAYLY DP99999999999')).toBeNull();
  });

  it('chỉ chấp nhận Basic Auth đúng username/password đã cấu hình', () => {
    const header = (value: string) =>
      `Basic ${Buffer.from(value).toString('base64')}`;

    expect(isValidVietQrBasicAuth(header('vqr:s3cret'), 'vqr', 's3cret')).toBe(
      true,
    );
    expect(isValidVietQrBasicAuth(header('vqr:wrong'), 'vqr', 's3cret')).toBe(
      false,
    );
    expect(isValidVietQrBasicAuth(undefined, 'vqr', 's3cret')).toBe(false);
    expect(isValidVietQrBasicAuth('Bearer abc', 'vqr', 's3cret')).toBe(false);
    expect(isValidVietQrBasicAuth(header(':'), '', '')).toBe(false);
  });

  it('token callback chỉ hợp lệ với đúng secret và trước thời điểm hết hạn', () => {
    const now = 1_700_000_000_000;
    const token = createVietQrCallbackToken('secret-a', now + 300_000);

    expect(isValidVietQrCallbackToken(token, 'secret-a', now)).toBe(true);
    expect(isValidVietQrCallbackToken(token, 'secret-a', now + 300_000)).toBe(
      false,
    );
    expect(isValidVietQrCallbackToken(token, 'secret-b', now)).toBe(false);
    expect(isValidVietQrCallbackToken(`${token}x`, 'secret-a', now)).toBe(
      false,
    );
    expect(isValidVietQrCallbackToken(token, '', now)).toBe(false);
    expect(isValidVietQrCallbackToken('', 'secret-a', now)).toBe(false);
  });
});

describe('mock-payment.helper', () => {
  it('normalizes supported mock payment methods and falls back safely', () => {
    expect(normalizeMockPaymentMethod('mock_wallet')).toBe('MOCK_WALLET');
    expect(normalizeMockPaymentMethod(' MOCK_BANK ')).toBe('MOCK_BANK');
    // Đã ngừng hỗ trợ: không còn được chọn khi tạo phiên mới.
    expect(normalizeMockPaymentMethod('mock_card')).toBe('SIMULATED');
    expect(normalizeMockPaymentMethod('VNPAY')).toBe('SIMULATED');
    expect(normalizeMockPaymentMethod('simulated')).toBe('SIMULATED');
    expect(normalizeMockPaymentMethod('SEPAY')).toBe('SIMULATED');
    expect(normalizeMockPaymentMethod(undefined, 'MOCK_BANK')).toBe(
      'MOCK_BANK',
    );
  });

  it('returns Vietnamese display labels for each mock payment method', () => {
    expect(getMockPaymentMethodLabel('MOCK_WALLET')).toBe('Ví điện tử');
    expect(getMockPaymentMethodLabel('MOCK_BANK')).toBe(
      'Chuyển khoản ngân hàng',
    );
    // Nhãn giữ lại để hiển thị giao dịch cũ.
    expect(getMockPaymentMethodLabel('MOCK_CARD')).toBe('Thẻ thanh toán');
    expect(getMockPaymentMethodLabel('VNPAY')).toBe('VNPay');
    expect(getMockPaymentMethodLabel('SIMULATED')).toBe(
      'Thanh toán trực tuyến',
    );
  });

  it('builds unique order_id and trans_id prefixes', () => {
    const order1 = buildMockOrderId(42);
    const order2 = buildMockOrderId(42);
    expect(order1).toMatch(/^MOCKPAY-42-[A-Z0-9]+-[A-F0-9]{6}$/);
    expect(order1).not.toBe(order2);

    const trans1 = buildMockTransId(99);
    const trans2 = buildMockTransId(99);
    expect(trans1).toMatch(/^MOCKTX-99-[A-Z0-9]+-[A-F0-9]{6}$/);
    expect(trans1).not.toBe(trans2);
  });

  it('computes payment expiry with at least 1 minute lifetime', () => {
    const base = new Date('2026-11-14T10:00:00.000Z');
    expect(computeMockPaymentExpiry(base, 15).toISOString()).toBe(
      '2026-11-14T10:15:00.000Z',
    );
    expect(computeMockPaymentExpiry(base, 0).toISOString()).toBe(
      '2026-11-14T10:01:00.000Z',
    );
  });

  it('builds VietQR transfer content, bank note, and encoded QR URL only when config and amount are valid', () => {
    expect(buildVietQrTransferContent(42)).toBe('STAYLY DP42');
    expect(buildMockBankNote(42)).toBe('Chuyển khoản STAYLY DP42');

    const qrUrl = buildVietQrUrl({
      bookingId: 42,
      amount: 1500000,
      bankId: 'MB',
      accountNo: '0123456789',
      accountName: 'NGUYEN VAN A',
    });
    expect(qrUrl).toBe(
      'https://img.vietqr.io/image/MB-0123456789-compact2.svg?amount=1500000&addInfo=STAYLY%20DP42&accountName=NGUYEN%20VAN%20A',
    );

    expect(
      buildVietQrUrl({
        bookingId: 42,
        amount: 1500000,
        bankId: '',
        accountNo: '0123456789',
        accountName: 'NGUYEN VAN A',
      }),
    ).toBeNull();

    expect(
      buildMockBankTransferPayload({
        bookingId: 42,
        amount: 1500000,
        config: { bankId: '', accountNo: '', accountName: '' },
      }),
    ).toEqual({
      noi_dung_chuyen_khoan: 'STAYLY DP42',
      qr_code_url: null,
      missingConfig: true,
    });
  });

  it('không cho chọn SEPAY_VA nữa nhưng vẫn giữ nhãn cho giao dịch cũ', () => {
    expect(normalizeMockPaymentMethod('sepay_va')).toBe('SIMULATED');
    expect(getMockPaymentMethodLabel('SEPAY_VA')).toBe(
      'Chuyển khoản ngân hàng (SePay)',
    );
  });
});
