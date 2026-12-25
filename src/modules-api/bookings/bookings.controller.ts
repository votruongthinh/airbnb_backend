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
import { BookingsService } from './bookings.service';
import { PaymentsService } from '../payments/payments.service';
import { BookingBodyDto } from './dto/bookingBody.dto';
import { QueryBookingDto } from './dto/query-booking.dto';
import { CancelBookingDto, UpdateBookingDto } from './dto/update-booking.dto';

@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookingsService: BookingsService,
    private readonly paymentsService: PaymentsService,
  ) {}

  @Post()
  @Roles(2)
  createBooking(@Body() body: BookingBodyDto, @User() user: AuthUser) {
    // D6: dùng chung luồng checkout (giá, VIP/voucher, phiên thanh toán) để không có hai cách tạo đơn.
    return this.paymentsService.checkoutBooking(body, user.userId);
  }

  // tạo booking mới(user và host)
  // lấy danh sách booking(admin)
  @Get()
  @Roles(1)
  findAllBookings(@Query() query: QueryBookingDto) {
    return this.bookingsService.findAllBookings(query);
  }

  // lấy danh sách booking(admin)
  @Get('admin')
  @Roles(1)
  findAllAdminBookings(@Query() query: QueryBookingDto) {
    return this.bookingsService.findAllBookings(query);
  }

  // user lấy danh sách booking của bản thân và host lấy danh sách booking của mình
  @Get('my-bookings')
  @Roles(2)
  getMyBookings(@User() user: AuthUser, @Query() query: QueryBookingDto) {
    return this.bookingsService.getMyBookings(user.userId, query);
  }

  // host lấy danh sách booking
  @Get('host')
  @Roles(3)
  getHostBooking(@User() user: AuthUser, @Query() query: QueryBookingDto) {
    return this.bookingsService.getHostBooking(user.userId, query);
  }

  @Get('host/calendar')
  @Roles(3)
  getHostBookingCalendar(
    @User() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('ma_phong') roomId?: string,
  ) {
    return this.bookingsService.getHostBookingCalendar(
      user.userId,
      from,
      to,
      roomId,
    );
  }

  // host lấy chi tiết booking
  @Get('host/analytics')
  @Roles(3)
  getHostAnalytics(@User() user: AuthUser) {
    return this.bookingsService.getHostAnalytics(user.userId);
  }

  @Get('admin/analytics')
  @Roles(1)
  getAdminAnalytics() {
    return this.bookingsService.getAdminAnalytics();
  }

  @Get('host/:id')
  @Roles(3)
  getHostBookingDetail(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.getHostBookingDetail(id, user.userId);
  }

  // admin lấy chi tiết booking
  @Get('admin/:id')
  @Roles(1)
  getAdminBookingDetail(@Param('id', ParseIntPipe) id: number) {
    return this.bookingsService.getAdminBookingDetail(id);
  }

  @Patch('host/confirm/:id')
  @Roles(3)
  confirmBookingByHost(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.confirmBookingByHost(id, user.userId);
  }

  @Patch('host/cancel/:id')
  @Roles(3)
  cancelBookingByHost(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
    @Body() body?: CancelBookingDto,
  ) {
    return this.bookingsService.cancelBookingByHost(
      id,
      user.userId,
      body?.ly_do_huy,
    );
  }

  @Patch('host/check-in/:id')
  @Roles(3)
  checkInBookingByHost(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.checkInBookingByHost(id, user.userId);
  }

  @Patch('host/check-out/:id')
  @Roles(3)
  checkOutBookingByHost(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.checkOutBookingByHost(id, user.userId);
  }

  @Patch('host/no-show/:id')
  @Roles(3)
  markNoShowBookingByHost(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.markNoShowBookingByHost(id, user.userId);
  }

  // admin xác nhận booking
  @Patch('admin/confirm/:id')
  @Roles(1)
  confirmBookingByAdmin(@Param('id', ParseIntPipe) id: number) {
    return this.bookingsService.confirmBookingByAdmin(id);
  }

  // admin hủy booking
  @Patch('admin/cancel/:id')
  @Roles(1)
  cancelBookingByAdmin(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
    @Body() body?: CancelBookingDto,
  ) {
    return this.bookingsService.cancelBookingByAdmin(
      id,
      user.userId,
      body?.ly_do_huy,
    );
  }

  @Patch('admin/check-in/:id')
  @Roles(1)
  checkInBookingByAdmin(@Param('id', ParseIntPipe) id: number) {
    return this.bookingsService.checkInBookingByAdmin(id);
  }

  @Patch('admin/check-out/:id')
  @Roles(1)
  checkOutBookingByAdmin(@Param('id', ParseIntPipe) id: number) {
    return this.bookingsService.checkOutBookingByAdmin(id);
  }

  @Patch('admin/no-show/:id')
  @Roles(1)
  markNoShowBookingByAdmin(@Param('id', ParseIntPipe) id: number) {
    return this.bookingsService.markNoShowBookingByAdmin(id);
  }

  @Get(':id/refund-preview')
  @Roles(2)
  getRefundPreview(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.getRefundPreview(id, user.userId);
  }

  // user và host lấy chi tiết booking
  @Get(':id')
  @Roles(2)
  findOneBookings(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.findOneBookings(id, user.userId);
  }

  // user và host cập nhật booking
  @Patch(':id')
  @Roles(2)
  updateBookings(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateBookingDto,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.updateBookings(id, body, user.userId);
  }

  // user và host hủy booking
  @Delete(':id')
  @Roles(2)
  deleteBookings(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
    @Body() body?: CancelBookingDto,
  ) {
    return this.bookingsService.deleteBookings(
      id,
      user.userId,
      body?.ly_do_huy,
    );
  }
}
