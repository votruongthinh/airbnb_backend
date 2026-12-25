import { Body, Controller, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from 'src/common/decorator/public.decorator';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login-auth.dto';
import { TokenDto } from './dto/refresh-token.dto';
import { registerDTO } from './dto/register-auth.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) { }

  private readonly cookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };

  @Post('register')
  @Public()
  register(@Body() body: registerDTO) {
    return this.authService.register(body);
  }

  @Post('login')
  @Public()
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(body);
    this.setSessionCookies(res, result);
    return result;
  }

  @Post('refresh-token')
  @Public()
  async refreshToken(
    @Body() body: TokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.refreshToken(body, req);
    this.setSessionCookies(res, result);
    return result;
  }

  @Post('logout')
  @Public()
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie('accessToken', this.cookieOptions);
    res.clearCookie('refreshToken', this.cookieOptions);
    return true;
  }

  private setSessionCookies(
    res: Response,
    session: { accessToken: string; refreshToken: string },
  ) {
    res.cookie('accessToken', session.accessToken, this.cookieOptions);
    res.cookie('refreshToken', session.refreshToken, this.cookieOptions);
  }
}
