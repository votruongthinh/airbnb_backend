jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
// Secret giả chỉ dùng trong test, không đọc .env thật.
jest.mock('src/common/constant/app.constant', () => ({
  ACCESS_TOKEN_SECRET: 'test-access-secret',
  REFRESH_TOKEN_SECRET: 'test-refresh-secret',
}));

import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { TokenService } from 'src/modules-system/token/token.service';
import { AuthService } from './auth.service';
import { registerDTO } from './dto/register-auth.dto';

type CreateUserArgs = { data: { pass_word: string } };

const PASSWORD = 'matkhau123';
const emptyReq = { cookies: {} } as Request;
const tokenService = new TokenService();

const registerBody: registerDTO = {
  name: 'Khách mới',
  email: 'moi@stayly.vn',
  pass_word: PASSWORD,
  phone: '0901234567',
  birth_day: new Date('2000-01-01'),
  gender: true,
};

const createService = () => {
  const prisma = {
    nguoiDung: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
    },
  };
  return {
    service: new AuthService(prisma as never, tokenService),
    prisma,
  };
};

// Đăng ký qua chính service rồi lấy mật khẩu đã hash mà service lưu xuống DB.
const registerAndGetSavedHash = async (): Promise<string> => {
  const { service, prisma } = createService();
  prisma.nguoiDung.findUnique.mockResolvedValue(null);
  await service.register(registerBody);
  const calls = prisma.nguoiDung.create.mock.calls as CreateUserArgs[][];
  return calls[0][0].data.pass_word;
};

afterEach(() => jest.restoreAllMocks());

describe('AuthService.register', () => {
  it('báo lỗi khi email đã tồn tại', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findUnique.mockResolvedValue({ id: 1, isDeleted: false });
    await expect(service.register(registerBody)).rejects.toThrow('đã tồn tại');
    expect(prisma.nguoiDung.create).not.toHaveBeenCalled();
  });

  it('báo lỗi riêng khi email thuộc tài khoản đã bị vô hiệu hóa', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findUnique.mockResolvedValue({ id: 1, isDeleted: true });
    await expect(service.register(registerBody)).rejects.toThrow('vô hiệu hóa');
  });

  it('báo lỗi khi ngày sinh không hợp lệ', async () => {
    const { service, prisma } = createService();
    await expect(
      service.register({ ...registerBody, birth_day: new Date('sai-ngay') }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.nguoiDung.findUnique).not.toHaveBeenCalled();
  });

  it('lưu mật khẩu đã hash và hash đó đăng nhập lại được', async () => {
    const savedHash = await registerAndGetSavedHash();
    expect(savedHash).not.toBe(PASSWORD);

    const { service, prisma } = createService();
    prisma.nguoiDung.findFirst.mockResolvedValue({
      id: 7,
      name: registerBody.name,
      email: registerBody.email,
      roleId: 2,
      avatar: null,
      pass_word: savedHash,
    });
    await expect(
      service.login({ email: registerBody.email, pass_word: PASSWORD }),
    ).resolves.toHaveProperty('accessToken');
  });
});

describe('AuthService.login', () => {
  let activeUser: {
    id: number;
    name: string;
    email: string;
    roleId: number;
    avatar: null;
    pass_word: string;
  };

  beforeAll(async () => {
    activeUser = {
      id: 7,
      name: 'Khách',
      email: 'khach@stayly.vn',
      roleId: 2,
      avatar: null,
      pass_word: await registerAndGetSavedHash(),
    };
  });

  it('báo lỗi khi email chưa đăng ký hoặc đã bị xóa mềm', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findFirst.mockResolvedValue(null);
    await expect(
      service.login({ email: 'x@stayly.vn', pass_word: PASSWORD }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.nguoiDung.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: 'x@stayly.vn', isDeleted: false },
      }),
    );
  });

  it('báo lỗi khi sai mật khẩu', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findFirst.mockResolvedValue(activeUser);
    await expect(
      service.login({ email: activeUser.email, pass_word: 'sai-mat-khau' }),
    ).rejects.toThrow('không chính xác');
  });

  it('đăng nhập đúng: trả cặp token hợp lệ và không trả mật khẩu', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findFirst.mockResolvedValue(activeUser);
    const result = await service.login({
      email: activeUser.email,
      pass_word: PASSWORD,
    });
    expect(tokenService.verifyAccessToken(result.accessToken).userId).toBe(7);
    expect(tokenService.verifyRefreshToken(result.refreshToken).userId).toBe(7);
    expect(result.user).toEqual({
      id: 7,
      name: activeUser.name,
      email: activeUser.email,
      roleId: 2,
      avatar: null,
    });
    expect(result.user).not.toHaveProperty('pass_word');
  });
});

describe('AuthService.refreshToken', () => {
  const activeUser = {
    id: 7,
    name: 'Khách',
    email: 'khach@stayly.vn',
    roleId: 2,
    avatar: null,
  };
  const access = () => tokenService.createAccessToken(7);
  const refresh = () => tokenService.createRefreshToken(7);

  it('trả 401 khi thiếu access token hoặc refresh token', async () => {
    const { service } = createService();
    await expect(
      service.refreshToken({ refreshToken: refresh() }, emptyReq),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.refreshToken({ accessToken: access() }, emptyReq),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('cấp token mới khi access token đã hết hạn nhưng refresh token còn hạn', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findFirst.mockResolvedValue(activeUser);
    const body = { accessToken: access(), refreshToken: refresh() };
    // Access token sống 3 phút, refresh 7 ngày; dời đồng hồ tới 4 phút sau.
    const later = Date.now() + 4 * 60_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    const result = await service.refreshToken(body, emptyReq);
    expect(result.user.id).toBe(7);
    expect(tokenService.verifyAccessToken(result.accessToken).userId).toBe(7);
  });

  it('đọc token từ cookie khi body rỗng', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findFirst.mockResolvedValue(activeUser);
    const req = {
      cookies: { accessToken: access(), refreshToken: refresh() },
    } as Request;
    await expect(service.refreshToken({}, req)).resolves.toHaveProperty(
      'refreshToken',
    );
  });

  it('trả 401 khi refresh token hết hạn', async () => {
    const { service } = createService();
    const body = { accessToken: access(), refreshToken: refresh() };
    const eightDaysLater = Date.now() + 8 * 24 * 60 * 60_000;
    jest.spyOn(Date, 'now').mockReturnValue(eightDaysLater);
    await expect(service.refreshToken(body, emptyReq)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('trả 401 khi gửi access token vào chỗ refresh token', async () => {
    const { service } = createService();
    await expect(
      service.refreshToken(
        { accessToken: access(), refreshToken: access() },
        emptyReq,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('trả 401 khi hai token thuộc hai user khác nhau', async () => {
    const { service } = createService();
    await expect(
      service.refreshToken(
        {
          accessToken: access(),
          refreshToken: tokenService.createRefreshToken(99),
        },
        emptyReq,
      ),
    ).rejects.toThrow('Token không hợp lệ');
  });

  it('trả 401 khi user đã bị xóa mềm', async () => {
    const { service, prisma } = createService();
    prisma.nguoiDung.findFirst.mockResolvedValue(null);
    await expect(
      service.refreshToken(
        { accessToken: access(), refreshToken: refresh() },
        emptyReq,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.nguoiDung.findFirst).toHaveBeenCalledWith({
      where: { id: 7, isDeleted: false },
    });
  });
});
