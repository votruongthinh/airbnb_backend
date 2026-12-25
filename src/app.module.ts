import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './modules-api/auth/auth.module';
import { PrismaModule } from './modules-system/prisma/prisma.module';
import { TokenModule } from './modules-system/token/token.module';
import { ProtectGuard } from './common/guard/protect.guard';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { LoggingInterceptor } from './common/interceptor/logging.interceptor';
import { RolesGuard } from './common/guard/roles.guard';
import { ResponseSuccessInterceptor } from './common/interceptor/response-success.interceptor';
import { LocationModule } from './modules-api/location/location.module';
import { RoomModule } from './modules-api/room/room.module';
import { BookingsModule } from './modules-api/bookings/bookings.module';
import { CommentsModule } from './modules-api/comments/comments.module';
import { UsersModule } from './modules-api/users/users.module';
import { HostRequestModule } from './modules-api/host-request/host-request.module';
import { PaymentsModule } from './modules-api/payments/payments.module';
import { NotificationsModule } from './modules-api/notifications/notifications.module';
import { FavoriteModule } from './modules-api/favorite/favorite.module';
import { VipModule } from './modules-api/vip/vip.module';
import { VouchersModule } from './modules-api/vouchers/vouchers.module';
import { AiChatModule } from './modules-api/ai-chat/ai-chat.module';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    AuthModule,
    PrismaModule,
    TokenModule,
    LocationModule,
    RoomModule,
    BookingsModule,
    CommentsModule,
    UsersModule,
    HostRequestModule,
    PaymentsModule,
    NotificationsModule,
    FavoriteModule,
    VipModule,
    VouchersModule,
    AiChatModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ProtectGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: LoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ResponseSuccessInterceptor,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}
