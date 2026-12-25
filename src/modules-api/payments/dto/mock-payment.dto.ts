import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { BookingBodyDto } from '../../bookings/dto/bookingBody.dto';
import {
  MOCK_PAYMENT_METHODS,
  type MockPaymentMethod,
} from '../mock-payment.helper';

const toTrimmedUpperCase = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim().toUpperCase();
  return trimmed.length > 0 ? trimmed : undefined;
};

const toOptionalTrimmedString = ({ value }: { value: unknown }) => {
  if (value === null || value === undefined) {
    return undefined;
  }
  const str = String(value).trim();
  return str.length > 0 ? str : undefined;
};

export class CheckoutBookingDto extends BookingBodyDto {
  @IsOptional()
  @Transform(toTrimmedUpperCase)
  @IsIn(MOCK_PAYMENT_METHODS)
  paymentMethod?: MockPaymentMethod;

  @IsOptional()
  @Transform(toTrimmedUpperCase)
  @IsString()
  @MaxLength(50)
  voucher_code?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  voucher_khach_hang_id?: number;
}

export class ConfirmMockPaymentDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  paymentId?: number;

  @IsOptional()
  @Transform(toTrimmedUpperCase)
  @IsIn(MOCK_PAYMENT_METHODS)
  paymentMethod?: MockPaymentMethod;
}

export class FailMockPaymentDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  paymentId?: number;

  @IsOptional()
  @Transform(toOptionalTrimmedString)
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class RetryMockPaymentDto {
  @IsOptional()
  @Transform(toTrimmedUpperCase)
  @IsIn(MOCK_PAYMENT_METHODS)
  paymentMethod?: MockPaymentMethod;
}
