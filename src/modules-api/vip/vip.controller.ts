import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Public } from 'src/common/decorator/public.decorator';
import { Roles } from 'src/common/decorator/role.decorator';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import {
  AdjustMemberVipDto,
  CreateHangVipDto,
  QueryVipMembersDto,
  UpdateHangVipDto,
} from './dto/vip.dto';
import { VipService } from './vip.service';

@Controller('vip')
export class VipController {
  constructor(private readonly vipService: VipService) {}

  @Get('tiers')
  @Public()
  listActiveTiers() {
    return this.vipService.listActiveTiers();
  }

  @Get('me')
  @Roles(2)
  getMyVipStatus(@User() user: AuthUser) {
    return this.vipService.getMyVipStatus(user.userId);
  }

  @Get('me/history')
  @Roles(2)
  getMyVipHistory(
    @User() user: AuthUser,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.vipService.getMyVipHistory(
      user.userId,
      Number(page) || 1,
      Number(pageSize) || 20,
    );
  }

  @Get('admin/tiers')
  @Roles(1)
  findAllTiersAdmin() {
    return this.vipService.findAllTiersAdmin();
  }

  @Post('admin/tiers')
  @Roles(1)
  createTierAdmin(@Body() dto: CreateHangVipDto) {
    return this.vipService.createTierAdmin(dto);
  }

  @Patch('admin/tiers/:id')
  @Roles(1)
  updateTierAdmin(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateHangVipDto,
  ) {
    return this.vipService.updateTierAdmin(id, dto);
  }

  @Delete('admin/tiers/:id')
  @Roles(1)
  deleteTierAdmin(
    @Param('id', ParseIntPipe) id: number,
    @User() admin: AuthUser,
  ) {
    return this.vipService.deleteTierAdmin(id, admin.userId);
  }

  @Get('admin/members')
  @Roles(1)
  findAllMembersAdmin(@Query() query: QueryVipMembersDto) {
    return this.vipService.findAllMembersAdmin(query);
  }

  @Patch('admin/members/:userId')
  @Roles(1)
  adjustMemberVipAdmin(
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: AdjustMemberVipDto,
    @User() admin: AuthUser,
  ) {
    return this.vipService.adjustMemberVipAdmin(userId, dto, admin.userId);
  }

  @Get('admin/members/:userId/history')
  @Roles(1)
  getMemberHistoryAdmin(@Param('userId', ParseIntPipe) userId: number) {
    return this.vipService.getMemberHistoryAdmin(userId);
  }
}
