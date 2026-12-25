import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { TokenExpiredError } from 'jsonwebtoken';
import { Reflector } from '@nestjs/core';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { TokenService } from 'src/modules-system/token/token.service';
import { IS_PUBLIC_KEY } from '../decorator/public.decorator';
import { AccessTokenPayload } from 'src/modules-system/token/dto/token-dto';

@Injectable()
export class ProtectGuard implements CanActivate {
  constructor(
    private tokenService: TokenService,
    private prisma: PrismaService,
    private reflector: Reflector,
  ) { }
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      const isPublic = this.reflector.getAllAndOverride<boolean>(
        IS_PUBLIC_KEY,
        [context.getHandler(), context.getClass()],
      );
      if (isPublic) {
        return true;
      }

      const req = context.switchToHttp().getRequest();

      const authorization = req.headers.authorization;
      const bearerToken = authorization?.startsWith('Bearer ')
        ? authorization.substring('Bearer '.length).trim()
        : undefined;
      const accessToken = bearerToken ?? req.cookies?.accessToken;
      if (!accessToken) {
        throw new UnauthorizedException(`không có token`);
      }

      const decode: AccessTokenPayload =
        await this.tokenService.verifyAccessToken(accessToken);
      const userExist = await this.prisma.nguoiDung.findFirst({
        where: {
          id: decode.userId,
          isDeleted: false,
        },
      });
      if (!userExist) {
        throw new UnauthorizedException(
          'Tài khoản không tồn tại hoặc đã bị vô hiệu hóa',
        );
      }

      req.user = {
        userId: userExist.id,
        roleId: userExist.roleId,
      };

      return true;
    } catch (error: any) {
      if (error instanceof TokenExpiredError) {
        throw new ForbiddenException(error.message);
      }
      if (error instanceof UnauthorizedException) {
        throw error;
      }

      throw new UnauthorizedException();
    }
  }
}
