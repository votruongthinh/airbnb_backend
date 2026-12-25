import { Body, Controller, Post } from '@nestjs/common';
import { Roles } from 'src/common/decorator/role.decorator';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import { AiChatService } from './ai-chat.service';
import { ChatDto } from './dto/chat.dto';

@Controller('ai')
export class AiChatController {
  constructor(private readonly aiChatService: AiChatService) {}

  // Chỉ người dùng đặt phòng (role 2) được dùng trợ lý AI.
  @Post('chat')
  @Roles(2)
  chat(@Body() body: ChatDto, @User() user: AuthUser) {
    return this.aiChatService.chat(user.userId, body);
  }
}
