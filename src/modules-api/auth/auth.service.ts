import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import bcrypt from 'bcrypt';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { TokenService } from 'src/modules-system/token/token.service';
import {
  AccessTokenPayload,
  RefreshTokenPayload,
} from 'src/modules-system/token/dto/token-dto';
import { LoginDto } from './dto/login-auth.dto';
import { TokenDto } from './dto/refresh-token.dto';
import { registerDTO } from './dto/register-auth.dto';
import type { Request } from 'express';
@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private tokenService: TokenService,
  ) {}

  async register(body: registerDTO) {
    const { name, email, pass_word, phone, birth_day, gender } = body;
    const birthDayValue =
      birth_day instanceof Date ? birth_day : new Date(birth_day);

    if (Number.isNaN(birthDayValue.getTime())) {
      throw new BadRequestException('Ngày sinh không hợp lệ');
    }

    const userExist = await this.prisma.nguoiDung.findUnique({
      where: { email },
      select: { id: true, isDeleted: true },
    });
    if (userExist) {
      if (userExist.isDeleted) {
        throw new BadRequestException(
          'Email này thuộc tài khoản đã bị vô hiệu hóa, vui lòng liên hệ hỗ trợ',
        );
      }
      throw new BadRequestException(
        'Người dùng đã tồn tại, vui lòng đăng nhập',
      );
    }

    await this.prisma.nguoiDung.create({
      data: {
        name,
        email,
        pass_word: bcrypt.hashSync(pass_word, 10),
        phone,
        birth_day: birthDayValue,
        gender,
      },
    });
    return true;
  }

  async login(body: LoginDto) {
    const { email, pass_word } = body;

    const userExist = await this.prisma.nguoiDung.findFirst({
      where: {
        email: email,
        isDeleted: false,
      },
      omit: { pass_word: false },
    });
    if (!userExist) {
      throw new BadRequestException('Tài khoản chưa tồn tại, vui lòng đăng ký');
    }
    const isPassword = bcrypt.compareSync(pass_word, userExist.pass_word);

    if (!isPassword) {
      throw new BadRequestException('Email và mật khẩu không chính xác');
    }
    const accessToken = this.tokenService.createAccessToken(userExist.id);
    const refreshToken = this.tokenService.createRefreshToken(userExist.id);

    return {
      accessToken,
      refreshToken,
      user: this.toAuthUser(userExist),
    };
  }

  async refreshToken(body: TokenDto, req: Request) {
    const accessToken = body.accessToken ?? req.cookies?.accessToken;
    const refreshToken = body.refreshToken ?? req.cookies?.refreshToken;

    //kiểm tra AT & RT có tồn tại trong cookie không
    if (!accessToken) {
      throw new UnauthorizedException('không có accesstoken để kiểm tra');
    }
    if (!refreshToken) {
      throw new UnauthorizedException('không có refreshToken để kiểm tra');
    }

    // Lỗi jwt (hết hạn/sai chữ ký) không phải HttpException nên Nest trả 500; quy về 401.
    let decodedAccessToken: AccessTokenPayload;
    let decodedRefreshToken: RefreshTokenPayload;
    try {
      decodedAccessToken = this.tokenService.verifyAccessToken(accessToken, {
        ignoreExpiration: true,
      });
      decodedRefreshToken = this.tokenService.verifyRefreshToken(refreshToken);
    } catch {
      throw new UnauthorizedException(
        'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.',
      );
    }

    if (decodedAccessToken.userId !== decodedRefreshToken.userId) {
      throw new UnauthorizedException('Token không hợp lệ');
    }

    const user = await this.prisma.nguoiDung.findFirst({
      where: {
        id: decodedAccessToken.userId,
        isDeleted: false,
      },
    });
    if (!user) {
      throw new UnauthorizedException('Người dùng không tồn tại');
    }
    const accessTokenNew = this.tokenService.createAccessToken(user.id);
    const refreshTokenNew = this.tokenService.createRefreshToken(user.id);

    return {
      accessToken: accessTokenNew,
      refreshToken: refreshTokenNew,
      user: this.toAuthUser(user),
    };
  }

  private toAuthUser(user: {
    id: number;
    name: string;
    email: string;
    roleId: number;
    avatar: string | null;
  }) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      roleId: user.roleId,
      avatar: user.avatar,
    };
  }
}
