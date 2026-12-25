import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Put,
  Param,
  Delete,
  UseInterceptors,
  UploadedFiles,
  Query,
  ParseIntPipe,
  BadRequestException,
} from '@nestjs/common';
import {
  AnyFilesInterceptor,
  FilesInterceptor,
} from '@nestjs/platform-express';
import { RoomService } from './room.service';
import { RoomDto } from './dto/room.dto';
import { QueryRoomDto } from './dto/query-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { UpdateImagesOrderDto } from './dto/update-images-order.dto';
import {
  CreateRoomTypeDto,
  QueryRoomAvailabilityDto,
  UpdateRoomTypeDto,
} from './dto/room-type.dto';
import { ReplaceSleepingAreasDto } from './dto/sleeping-area.dto';
import {
  MAX_ROOM_IMAGES,
  multerImageOptions,
} from 'src/common/multer/cloud.config';

const MAX_ROOM_TYPE_IMAGES = 5;
import { Roles } from 'src/common/decorator/role.decorator';
import { User } from 'src/common/decorator/user.decorator';
import type { AuthUser } from 'src/common/types/auth-user.type';
import { Public } from 'src/common/decorator/public.decorator';

@Controller('room')
export class RoomController {
  constructor(private readonly roomService: RoomService) {}

  @Post()
  @Roles(3)
  @UseInterceptors(
    FilesInterceptor('hinh_anh', MAX_ROOM_IMAGES, multerImageOptions),
  )
  createRoom(
    @Body() body: RoomDto,
    @User() user: AuthUser,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    return this.roomService.createRoom(body, user.userId, files);
  }

  @Get()
  @Public()
  findAllRooms(@Query() query: QueryRoomDto) {
    return this.roomService.findAllRooms(query);
  }

  @Get('featured-home')
  @Public()
  getFeaturedHomeRooms(@Query('limit') limit?: string) {
    return this.roomService.getFeaturedHomeRooms(
      limit !== undefined ? Number(limit) : undefined,
    );
  }

  @Get('search')
  @Public()
  findRoomsByName(@Query() query: QueryRoomDto) {
    return this.roomService.findRoomsByName(query);
  }

  @Get('location/:id_vi_tri')
  @Public()
  findRoomsByLocationId(@Param('id_vi_tri', ParseIntPipe) id_vi_tri: number) {
    return this.roomService.findRoomsByLocationId(id_vi_tri);
  }

  @Get('my-rooms')
  @Roles(3)
  getMyRooms(@User() user: AuthUser, @Query() query: QueryRoomDto) {
    return this.roomService.getMyRooms(user.userId, query);
  }

  @Get('admin')
  @Roles(1)
  findAllRoomsAdmin(@Query() query: QueryRoomDto) {
    return this.roomService.findAllRoomsAdmin(query);
  }

  @Get('admin/:id')
  @Roles(1)
  findRoomByIdAdmin(@Param('id', ParseIntPipe) id: number) {
    return this.roomService.findRoomsById(id, true);
  }

  @Get('business-types')
  @Public()
  getBusinessTypes() {
    return this.roomService.getBusinessTypes();
  }

  @Get(':id/availability')
  @Public()
  getRoomAvailability(
    @Param('id', ParseIntPipe) id: number,
    @Query() query: QueryRoomAvailabilityDto,
  ) {
    return this.roomService.getRoomAvailability(id, query);
  }

  /** Công khai: chỉ hạng phòng đang mở bán. Hạng tạm ngưng xem qua `/room-types/manage`. */
  @Get(':id/room-types')
  @Public()
  getRoomTypes(@Param('id', ParseIntPipe) id: number) {
    return this.roomService.getRoomTypes(id);
  }

  @Get(':id/room-types/manage')
  @Roles(1, 3)
  getManageableRoomTypes(
    @Param('id', ParseIntPipe) id: number,
    @User() user: AuthUser,
  ) {
    return this.roomService.getManageableRoomTypes(id, user);
  }

  @Post(':id/room-types')
  @Roles(3)
  @UseInterceptors(
    FilesInterceptor('hinh_anh', MAX_ROOM_TYPE_IMAGES, multerImageOptions),
  )
  createRoomType(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CreateRoomTypeDto,
    @User() user: AuthUser,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    return this.roomService.createRoomType(id, body, user.userId, files);
  }

  @Patch(':id/room-types/:typeId')
  @Roles(3)
  @UseInterceptors(AnyFilesInterceptor(multerImageOptions))
  updateRoomType(
    @Param('id', ParseIntPipe) id: number,
    @Param('typeId', ParseIntPipe) typeId: number,
    @Body() body: UpdateRoomTypeDto,
    @User() user: AuthUser,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    const matchedFiles =
      files?.filter(
        (item) => item.fieldname === 'hinh_anh' || item.fieldname === 'file',
      ) ?? [];
    const uploadFiles = matchedFiles.length ? matchedFiles : files;
    if (uploadFiles && uploadFiles.length > MAX_ROOM_TYPE_IMAGES) {
      throw new BadRequestException(
        `Số lượng ảnh tối đa cho mỗi hạng phòng trong một lần tải lên là ${MAX_ROOM_TYPE_IMAGES}`,
      );
    }
    return this.roomService.updateRoomType(
      id,
      typeId,
      body,
      user.userId,
      uploadFiles,
    );
  }

  @Patch(':id/room-types/:typeId/images/:imageId/primary')
  @Roles(1, 3)
  setPrimaryRoomTypeImage(
    @Param('id', ParseIntPipe) id: number,
    @Param('typeId', ParseIntPipe) typeId: number,
    @Param('imageId', ParseIntPipe) imageId: number,
    @User() user: AuthUser,
  ) {
    return this.roomService.setPrimaryRoomTypeImage(id, typeId, imageId, user);
  }

  @Delete(':id/room-types/:typeId/images/:imageId')
  @Roles(1, 3)
  deleteImageFromRoomType(
    @Param('id', ParseIntPipe) id: number,
    @Param('typeId', ParseIntPipe) typeId: number,
    @Param('imageId', ParseIntPipe) imageId: number,
    @User() user: AuthUser,
  ) {
    return this.roomService.deleteImageFromRoomType(id, typeId, imageId, user);
  }

  @Delete(':id/room-types/:typeId')
  @Roles(1, 3)
  deleteRoomType(
    @Param('id', ParseIntPipe) id: number,
    @Param('typeId', ParseIntPipe) typeId: number,
    @User() user: AuthUser,
  ) {
    return this.roomService.deleteRoomType(id, typeId, user);
  }

  @Get(':id/images')
  @Public()
  getRoomImages(@Param('id', ParseIntPipe) id: number) {
    return this.roomService.getRoomImages(id);
  }

  @Post(':id/images')
  @Roles(3)
  @UseInterceptors(
    FilesInterceptor('hinh_anh', MAX_ROOM_IMAGES, multerImageOptions),
  )
  addImagesToRoom(
    @User() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    if (!files || !files.length) {
      throw new BadRequestException('Vui lòng chọn ít nhất 1 file hình ảnh');
    }
    return this.roomService.addImagesToRoom(id, files, user.userId);
  }

  @Patch(':id/images/order')
  @Roles(1, 3)
  updateImagesOrder(
    @User() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateImagesOrderDto,
  ) {
    return this.roomService.updateImagesOrder(id, body, user);
  }

  @Patch(':id/images/:imageId/primary')
  @Roles(1, 3)
  setPrimaryImage(
    @User() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('imageId', ParseIntPipe) imageId: number,
  ) {
    return this.roomService.setPrimaryImage(id, imageId, user);
  }

  @Delete(':id/images/:imageId')
  @Roles(1, 3)
  deleteImageFromRoom(
    @User() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Param('imageId', ParseIntPipe) imageId: number,
  ) {
    return this.roomService.deleteImageFromRoom(id, imageId, user);
  }

  /** Thay toàn bộ bố trí chỗ ngủ (chỉ chỗ nghỉ thuê nguyên căn, chủ sở hữu). */
  @Put(':id/sleeping-areas')
  @Roles(3)
  replaceSleepingAreas(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ReplaceSleepingAreasDto,
    @User() user: AuthUser,
  ) {
    return this.roomService.replaceSleepingAreas(id, body, user);
  }

  @Get(':id')
  @Public()
  findRoomsById(@Param('id', ParseIntPipe) id: number) {
    return this.roomService.findRoomsById(id);
  }

  @Patch(':id')
  @Roles(3)
  @UseInterceptors(AnyFilesInterceptor(multerImageOptions))
  updateRooms(
    @Body() body: UpdateRoomDto,
    @User() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    const matchedFiles =
      files?.filter(
        (item) => item.fieldname === 'hinh_anh' || item.fieldname === 'file',
      ) ?? [];
    const uploadFiles = matchedFiles.length ? matchedFiles : files;
    if (uploadFiles && uploadFiles.length > MAX_ROOM_IMAGES) {
      throw new BadRequestException(
        `Số lượng ảnh tối đa trong một lần tải lên là ${MAX_ROOM_IMAGES}`,
      );
    }
    return this.roomService.updateRooms(body, user.userId, id, uploadFiles);
  }

  @Patch('admin/approve/:id')
  @Roles(1)
  approveRoom(@Param('id', ParseIntPipe) id: number) {
    return this.roomService.approveRoom(id);
  }

  @Delete(':id')
  @Roles(1, 3)
  deleteRooms(@Param('id', ParseIntPipe) id: number, @User() user: AuthUser) {
    return this.roomService.deleteRooms(id, user);
  }

  @Post('upload-img-room/:id')
  @Roles(3)
  @UseInterceptors(AnyFilesInterceptor(multerImageOptions))
  uploadImageRoom(
    @User() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFiles() files?: Express.Multer.File[],
  ) {
    const matchedFiles =
      files?.filter(
        (item) => item.fieldname === 'hinh_anh' || item.fieldname === 'file',
      ) ?? [];
    const uploadFiles = matchedFiles.length ? matchedFiles : files;
    if (!uploadFiles || !uploadFiles.length) {
      throw new BadRequestException('Vui lòng chọn ít nhất 1 file hình ảnh');
    }
    if (uploadFiles.length > MAX_ROOM_IMAGES) {
      throw new BadRequestException(
        `Số lượng ảnh tối đa trong một lần tải lên là ${MAX_ROOM_IMAGES}`,
      );
    }
    return this.roomService.uploadImageRoom(id, uploadFiles, user.userId);
  }
}
