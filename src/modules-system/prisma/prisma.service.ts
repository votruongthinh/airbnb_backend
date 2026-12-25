import { Injectable, Logger } from '@nestjs/common';
import { PrismaClient } from './generated/prisma/client.js';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { DATABASE_URL } from 'src/common/constant/app.constant';

@Injectable()
export class PrismaService extends PrismaClient {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    const url = new URL(DATABASE_URL as string);
    Logger.log(
      `Database: ${url.hostname}:${url.port}/${url.pathname.substring(1)}`,
      PrismaService.name,
    );

    const adapter = new PrismaMariaDb({
      user: url.username,
      password: url.password,
      host: url.hostname,
      port: Number(url.port),
      database: url.pathname.substring(1),
    });
    super({ adapter });
  }
  async onModuleInit() {
    try {
      await this.$queryRaw`SELECT 1+1 AS result`;
      this.logger.log('Connection has been established successfully.');
    } catch (error) {
      this.logger.error('Unable to connect to the database', error);
      // Dừng khởi động thay vì chạy tiếp mà không có DB.
      throw error;
    }
  }
}
