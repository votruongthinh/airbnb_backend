import { Module } from '@nestjs/common';
import { GoogleGenAI } from '@google/genai';
import { GEMINI_API_KEY } from 'src/common/constant/app.constant';
import { BookingsModule } from '../bookings/bookings.module';
import { FavoriteModule } from '../favorite/favorite.module';
import { RoomModule } from '../room/room.module';
import { VipModule } from '../vip/vip.module';
import { VouchersModule } from '../vouchers/vouchers.module';
import { AiChatController } from './ai-chat.controller';
import { AiChatService, GEMINI_CLIENT } from './ai-chat.service';

@Module({
  imports: [
    RoomModule,
    BookingsModule,
    VipModule,
    VouchersModule,
    FavoriteModule,
  ],
  controllers: [AiChatController],
  providers: [
    AiChatService,
    {
      provide: GEMINI_CLIENT,
      // Thiếu key thì trả null: chat báo bận, các chức năng khác vẫn chạy và test không gọi mạng.
      useFactory: () =>
        GEMINI_API_KEY ? new GoogleGenAI({ apiKey: GEMINI_API_KEY }) : null,
    },
  ],
})
export class AiChatModule {}
