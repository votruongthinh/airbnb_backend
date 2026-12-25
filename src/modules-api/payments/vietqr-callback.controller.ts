import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { Public } from 'src/common/decorator/public.decorator';
import { RawResponse } from 'src/common/decorator/raw-response.decorator';
import { VietQrTransactionSyncDto } from './dto/vietqr-transaction-sync.dto';
import { PaymentsService } from './payments.service';

/**
 * Hai endpoint VietQR gọi vào theo chuẩn Transaction Sync.
 * Không dùng JWT người dùng: xác thực bằng Basic Auth (lấy token) và Bearer token riêng.
 */
@Controller('vietqr')
@Public()
@RawResponse()
export class VietQrCallbackController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('api/token_generate')
  @HttpCode(200)
  generateToken(@Headers('authorization') authorization?: string) {
    return this.paymentsService.generateVietQrToken(authorization);
  }

  @Post('bank/api/transaction-sync')
  @HttpCode(200)
  syncTransaction(
    @Headers('authorization') authorization: string | undefined,
    @Body() dto: VietQrTransactionSyncDto,
  ) {
    return this.paymentsService.handleVietQrTransactionSync(authorization, dto);
  }
}
