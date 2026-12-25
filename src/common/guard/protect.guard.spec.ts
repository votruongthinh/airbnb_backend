jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
// Secret giả chỉ dùng trong test, không đọc .env thật.
jest.mock('src/common/constant/app.constant', () => ({
  ACCESS_TOKEN_SECRET: 'test-access-secret',
  REFRESH_TOKEN_SECRET: 'test-refresh-secret',
}));

import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TokenService } from 'src/modules-system/token/token.service';
import { ProtectGuard } from './protect.guard';
import { RolesGuard } from './roles.guard';

type TestRequest = {
  headers: { authorization?: string };
  cookies?: { accessToken?: string };
  user?: { userId: number; roleId: number };
};

const tokenService = new TokenService();

const createContext = (req: TestRequest): ExecutionContext =>
  ({
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => req }),
  }) as unknown as ExecutionContext;

const createReflector = (metadata: unknown) =>
  ({
    getAllAndOverride: jest.fn().mockReturnValue(metadata),
  }) as unknown as Reflector;

const bearer = (token: string): TestRequest => ({
  headers: { authorization: `Bearer ${token}` },
});

afterEach(() => jest.restoreAllMocks());

describe('ProtectGuard', () => {
  const createGuard = (isPublic = false) => {
    const prisma = { nguoiDung: { findFirst: jest.fn() } };
    prisma.nguoiDung.findFirst.mockResolvedValue({ id: 7, roleId: 2 });
    const guard = new ProtectGuard(
      tokenService,
      prisma as never,
      createReflector(isPublic),
    );
    return { guard, prisma };
  };

  it('cho qua route @Public mà không cần token', async () => {
    const { guard, prisma } = createGuard(true);
    await expect(
      guard.canActivate(createContext({ headers: {} })),
    ).resolves.toBe(true);
    expect(prisma.nguoiDung.findFirst).not.toHaveBeenCalled();
  });

  it('trả 401 khi không có token', async () => {
    const { guard } = createGuard();
    await expect(
      guard.canActivate(createContext({ headers: {} })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('trả 401 khi header không phải Bearer và không có cookie', async () => {
    const { guard } = createGuard();
    const token = tokenService.createAccessToken(7);
    await expect(
      guard.canActivate(
        createContext({ headers: { authorization: `Basic ${token}` } }),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('token Bearer hợp lệ: gán req.user và chỉ tìm user chưa bị xóa', async () => {
    const { guard, prisma } = createGuard();
    const req = bearer(tokenService.createAccessToken(7));
    await expect(guard.canActivate(createContext(req))).resolves.toBe(true);
    expect(req.user).toEqual({ userId: 7, roleId: 2 });
    expect(prisma.nguoiDung.findFirst).toHaveBeenCalledWith({
      where: { id: 7, isDeleted: false },
    });
  });

  it('đọc access token từ cookie khi không có header', async () => {
    const { guard } = createGuard();
    const req: TestRequest = {
      headers: {},
      cookies: { accessToken: tokenService.createAccessToken(7) },
    };
    await expect(guard.canActivate(createContext(req))).resolves.toBe(true);
    expect(req.user).toEqual({ userId: 7, roleId: 2 });
  });

  it('trả 403 khi access token hết hạn (để client gọi refresh)', async () => {
    const { guard } = createGuard();
    const token = tokenService.createAccessToken(7);
    // Access token sống 3 phút; dời đồng hồ tới 4 phút sau.
    const later = Date.now() + 4 * 60_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    await expect(
      guard.canActivate(createContext(bearer(token))),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('trả 401 khi token sai chữ ký', async () => {
    const { guard } = createGuard();
    const [header, payload] = tokenService.createAccessToken(7).split('.');
    await expect(
      guard.canActivate(createContext(bearer(`${header}.${payload}.forged`))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('trả 401 khi dùng refresh token thay cho access token', async () => {
    const { guard } = createGuard();
    const refresh = tokenService.createRefreshToken(7);
    await expect(
      guard.canActivate(createContext(bearer(refresh))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('trả 401 khi user đã bị xóa mềm hoặc không tồn tại', async () => {
    const { guard, prisma } = createGuard();
    prisma.nguoiDung.findFirst.mockResolvedValue(null);
    await expect(
      guard.canActivate(
        createContext(bearer(tokenService.createAccessToken(7))),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('RolesGuard', () => {
  it('cho qua khi route không khai báo @Roles', () => {
    const guard = new RolesGuard(createReflector(undefined));
    expect(guard.canActivate(createContext({ headers: {} }))).toBe(true);
  });

  it('cho qua khi roleId nằm trong danh sách @Roles', () => {
    const guard = new RolesGuard(createReflector([1, 3]));
    const req: TestRequest = { headers: {}, user: { userId: 7, roleId: 3 } };
    expect(guard.canActivate(createContext(req))).toBe(true);
  });

  it('trả 403 khi sai vai trò', () => {
    const guard = new RolesGuard(createReflector([1]));
    const req: TestRequest = { headers: {}, user: { userId: 7, roleId: 2 } };
    expect(() => guard.canActivate(createContext(req))).toThrow(
      ForbiddenException,
    );
  });

  it('trả 403 khi route yêu cầu vai trò nhưng chưa có req.user', () => {
    const guard = new RolesGuard(createReflector([2]));
    expect(() => guard.canActivate(createContext({ headers: {} }))).toThrow(
      ForbiddenException,
    );
  });
});
