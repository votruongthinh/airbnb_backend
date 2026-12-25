import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';

jest.mock('src/modules-system/prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { AppModule } from './../src/app.module';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { TokenService } from 'src/modules-system/token/token.service';
import { createInMemoryPrisma } from './in-memory-prisma';

describe('AppController (e2e - isolated)', () => {
  let app: INestApplication<App>;
  let tokenService: TokenService;

  beforeEach(async () => {
    const prismaMock = createInMemoryPrisma();
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
    tokenService = moduleFixture.get(TokenService);
  });

  it('/ (GET) enforces ProtectGuard and returns standard success envelope when authenticated', async () => {
    await request(app.getHttpServer()).get('/').expect(401);

    const token = tokenService.createAccessToken(2);
    const res = await request(app.getHttpServer())
      .get('/')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(res.body).toEqual({
      status: 'success',
      statusCode: 200,
      data: 'Hello World!',
    });
  });

  afterEach(async () => {
    await app.close();
  });
});
