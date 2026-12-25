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
import { Roles } from 'src/common/decorator/role.decorator';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import {
  ClaimVoucherDto,
  CreateVoucherDto,
  GrantVoucherDto,
  PreviewCheckoutDiscountDto,
  QueryVoucherAdminDto,
  RevokeUserVoucherDto,
  UpdateVoucherDto,
} from './dto/voucher.dto';
import { VouchersService } from './vouchers.service';

@Controller('vouchers')
export class VouchersController {
  constructor(private readonly vouchersService: VouchersService) {}

  @Get('public')
  @Roles(2)
  listPublicVouchers(@User() user: AuthUser) {
    return this.vouchersService.listPublicVouchers(user.userId);
  }

  @Get('my')
  @Roles(2)
  getMyVoucherWallet(
    @User() user: AuthUser,
    @Query('trang_thai') trang_thai?: string,
  ) {
    return this.vouchersService.getMyVoucherWallet(user.userId, trang_thai);
  }

  @Post('claim')
  @Roles(2)
  claimVoucher(@Body() dto: ClaimVoucherDto, @User() user: AuthUser) {
    return this.vouchersService.claimVoucher(user.userId, dto);
  }

  @Post('preview')
  @Roles(2)
  previewBookingDiscount(
    @Body() dto: PreviewCheckoutDiscountDto,
    @User() user: AuthUser,
  ) {
    return this.vouchersService.previewBookingDiscount(dto, user.userId);
  }

  @Get('admin')
  @Roles(1)
  findAllVouchersAdmin(@Query() query: QueryVoucherAdminDto) {
    return this.vouchersService.findAllVouchersAdmin(query);
  }

  @Post('admin')
  @Roles(1)
  createVoucherAdmin(@Body() dto: CreateVoucherDto, @User() admin: AuthUser) {
    return this.vouchersService.createVoucherAdmin(dto, admin.userId);
  }

  @Patch('admin/:id')
  @Roles(1)
  updateVoucherAdmin(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateVoucherDto,
  ) {
    return this.vouchersService.updateVoucherAdmin(id, dto);
  }

  @Delete('admin/:id')
  @Roles(1)
  deleteVoucherAdmin(
    @Param('id', ParseIntPipe) id: number,
    @User() admin: AuthUser,
  ) {
    return this.vouchersService.deleteVoucherAdmin(id, admin.userId);
  }

  @Post('admin/:id/grant')
  @Roles(1)
  grantVoucherAdmin(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: GrantVoucherDto,
    @User() admin: AuthUser,
  ) {
    return this.vouchersService.grantVoucherAdmin(id, dto, admin.userId);
  }

  @Get('admin/:id/usages')
  @Roles(1)
  getVoucherUsagesAdmin(@Param('id', ParseIntPipe) id: number) {
    return this.vouchersService.getVoucherUsagesAdmin(id);
  }

  @Patch('admin/user-vouchers/:id/revoke')
  @Roles(1)
  revokeUserVoucherAdmin(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RevokeUserVoucherDto,
    @User() admin: AuthUser,
  ) {
    return this.vouchersService.revokeUserVoucherAdmin(id, dto, admin.userId);
  }
}
