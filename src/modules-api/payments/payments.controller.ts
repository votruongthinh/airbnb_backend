import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { Roles } from 'src/common/decorator/role.decorator';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import {
  CheckoutBookingDto,
  ConfirmMockPaymentDto,
  FailMockPaymentDto,
  RetryMockPaymentDto,
} from './dto/mock-payment.dto';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get('admin')
  @Roles(1)
  findAllPaymentsAdmin(
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('trang_thai') trang_thai?: string,
    @Query('search') search?: string,
  ) {
    return this.paymentsService.findAllPaymentsAdmin({
      page,
      pageSize,
      trang_thai,
      search,
    });
  }

  @Post('checkout')
  @Roles(2)
  checkoutBooking(@Body() body: CheckoutBookingDto, @User() user: AuthUser) {
    return this.paymentsService.checkoutBooking(body, user.userId);
  }

  @Get('bookings/:bookingId')
  @Roles(2)
  getBookingPayment(
    @Param('bookingId', ParseIntPipe) bookingId: number,
    @User() user: AuthUser,
  ) {
    return this.paymentsService.getBookingPayment(bookingId, user.userId);
  }

  @Post('bookings/:bookingId/confirm')
  @Roles(2)
  confirmMockPayment(
    @Param('bookingId', ParseIntPipe) bookingId: number,
    @Body() dto: ConfirmMockPaymentDto,
    @User() user: AuthUser,
  ) {
    return this.paymentsService.confirmMockPayment(bookingId, dto, user.userId);
  }

  @Post('bookings/:bookingId/fail')
  @Roles(2)
  failMockPayment(
    @Param('bookingId', ParseIntPipe) bookingId: number,
    @Body() dto: FailMockPaymentDto,
    @User() user: AuthUser,
  ) {
    return this.paymentsService.failMockPayment(bookingId, dto, user.userId);
  }

  @Post('bookings/:bookingId/retry')
  @Roles(2)
  retryMockPayment(
    @Param('bookingId', ParseIntPipe) bookingId: number,
    @Body() dto: RetryMockPaymentDto,
    @User() user: AuthUser,
  ) {
    return this.paymentsService.retryMockPayment(bookingId, dto, user.userId);
  }

  @Post('bookings/:bookingId/cancel')
  @Roles(2)
  cancelBookingPayment(
    @Param('bookingId', ParseIntPipe) bookingId: number,
    @User() user: AuthUser,
  ) {
    return this.paymentsService.cancelBookingPayment(bookingId, user.userId);
  }
}
