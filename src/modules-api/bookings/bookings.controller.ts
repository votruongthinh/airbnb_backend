import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseInterceptors,
} from '@nestjs/common';
import { NoFilesInterceptor } from '@nestjs/platform-express';
import { BookingsService } from './bookings.service';
import { BookingBodyDto } from './dto/bookingBody.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';
import { User } from 'src/common/decorator/user.decorator';
import { Roles } from 'src/common/decorator/role.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';

@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) { }


  @Post()
  @Roles(2)
  createBooking(@Body() body: BookingBodyDto, @User() user: AuthUser) {
    const result = this.bookingsService.createBooking(body, user.userId);
    return result;
  }


  @Get()
  @Roles(1)
  findAllBookings(
  ) {
    const result = this.bookingsService.findAllBookings()
    return result;
  }


  @Get('my-bookings')
  getMyBookings(
    @User() user: AuthUser,
  ) {
    const result = this.bookingsService.getMyBookings(
      user.userId,
    );
    return result
  }


  @Get(':id')
  findOneBookings(@Param('id', ParseIntPipe) id: number, @User() user: AuthUser,) {
    const result = this.bookingsService.findOneBookings(id, user.userId);
    return result;
  }


  @Patch(':id')
  @UseInterceptors(NoFilesInterceptor())
  updateBookings(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateBookingDto,
    @User() user: AuthUser,
  ) {
    const result = this.bookingsService.updateBookings(id, body, user.userId)
    return result;
  }


  @Delete(':id')
  deleteBookings(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.bookingsService.deleteBookings(id, user.userId);
  }
}
