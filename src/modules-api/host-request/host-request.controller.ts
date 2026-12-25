import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  ParseIntPipe,
  Query,
} from '@nestjs/common';
import { HostRequestService } from './host-request.service';
import { CreateHostRequestDto } from './dto/create-host-request.dto';
import { Roles } from 'src/common/decorator/role.decorator';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import { RevokeHostDto } from './dto/RevokeHostDto';
import { QueryHostRequestDto } from './dto/query-host-request.dto';

@Controller('host')
export class HostRequestController {
  constructor(private readonly hostRequestService: HostRequestService) { }

  //tạo yêu cầu đăng ký host
  @Post()
  @Roles(2)
  createHostRequest(
    @User() user: AuthUser,
    @Body() body: CreateHostRequestDto,
  ) {
    const result = this.hostRequestService.createHostRequest(
      user.userId,
      body,
    );
    return result;
  }

  //lấy tất cả yêu cầu đăng ký host
  @Get('requests')
  @Roles(1)
  findAllHostRequests(@Query() query: QueryHostRequestDto) {
    const result = this.hostRequestService.findAllHostRequests(query);
    return result;
  }

  //lấy yêu cầu đăng ký host theo id
  @Get('requests/:id')
  @Roles(1)
  findHostRequestById(@Param('id', ParseIntPipe) id: number) {
    const result = this.hostRequestService.findHostRequestById(id);
    return result;
  }

  //lấy tất cả yêu cầu đăng ký host của user
  @Get('my-requests')
  @Roles(2, 3)
  findMyHostRequests(
    @User() user: AuthUser,
    @Query() query: QueryHostRequestDto,
  ) {
    const result = this.hostRequestService.findMyHostRequests(
      user.userId,
      query,
    );
    return result;
  }

  //duyệt yêu cầu đăng ký host
  @Patch('approve/:id')
  @Roles(1)
  approveHostRequest(@Param('id', ParseIntPipe) id: number) {
    const result = this.hostRequestService.approveHostRequest(id);
    return result;
  }

  //từ chối yêu cầu đăng ký host
  @Patch('reject/:id')
  @Roles(1)
  rejectHostRequest(@Param('id', ParseIntPipe) id: number) {
    const result = this.hostRequestService.rejectHostRequest(id);
    return result;
  }


  //thu hồi yêu cầu đăng ký host
  @Patch('revoke/:id')
  @Roles(1)
  revokeHostRequest(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
    @Body() body: RevokeHostDto,
  ) {
    const result = this.hostRequestService.revokeHostRequest(
      id,
      user.userId,
      body,
    );
    return result;
  }
}
