import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import bcrypt from 'bcrypt';
import { buildQueryPrismaUser } from 'src/common/helpers/user-query';
import {
  CLOUDINARY_FOLDER,
  deleteImageFromCloudinary,
  uploadImageToCloudinary,
} from 'src/common/multer/cloud.config';
import { PrismaService } from 'src/modules-system/prisma/prisma.service';
import { BodyUserDto } from './dto/body-user.dto';
import { QueryUserNameDto } from './dto/query-user-name.dto';
import { QueryUserDto } from './dto/query-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';

const USER_AVATAR_FOLDER = `${CLOUDINARY_FOLDER}/avatar`;

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) { }

  async createNewUser(body: BodyUserDto, userId: number) {
    const { name, email, pass_word, phone, birth_day, gender, roleId } = body;

    const userExist = await this.prisma.nguoiDung.findUnique({
      where: {
        email,
      },
    });

    if (userExist) {
      throw new BadRequestException('Email Ä‘Ã£ tá»“n táº¡i');
    }

    const roleExist = await this.prisma.roles.findUnique({
      where: {
        id: roleId,
      },
    });

    if (!roleExist) {
      throw new BadRequestException('Role khÃ´ng tá»“n táº¡i');
    }

    const phoneExists = await this.prisma.nguoiDung.findFirst({
      where: {
        phone,
      },
    });

    if (phoneExists) {
      throw new BadRequestException('Sá»‘ Ä‘iá»‡n thoáº¡i Ä‘Ã£ tá»“n táº¡i');
    }

    const today = new Date();

    if (birth_day > today) {
      throw new BadRequestException('NgÃ y sinh khÃ´ng há»£p lá»‡');
    }

    const age = today.getFullYear() - birth_day.getFullYear();

    if (age < 18) {
      throw new BadRequestException('NgÆ°á»i dÃ¹ng chÆ°a Ä‘á»§ 18 tuá»•i');
    }

    const hashPassword = bcrypt.hashSync(pass_word, 10);

    const newUser = await this.prisma.nguoiDung.create({
      data: {
        name,
        email,
        pass_word: hashPassword,
        phone,
        birth_day,
        gender,
        roleId,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        gender: true,
        birth_day: true,
        roleId: true,
        createdAt: true,
      },
    });

    return {
      message: 'Táº¡o ngÆ°á»i dÃ¹ng thÃ nh cÃ´ng',
      newUser,
    };
  }

  async findAllUsers() {
    const items = await this.prisma.nguoiDung.findMany({
      where: {
        isDeleted: false,
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        gender: true,
        birth_day: true,
        roleId: true,
        createdAt: true,
        Roles: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    return {
      message: 'Láº¥y danh sÃ¡ch user thÃ nh cÃ´ng',
      totalItem: items.length,
      items,
    };
  }

  async findAll(query: QueryUserDto) {
    const { skip, page, pageSize, where, hasPagination, take } =
      buildQueryPrismaUser(query);

    const queryOptions: any = {
      where,
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        gender: true,
        birth_day: true,
        roleId: true,
        createdAt: true,
        Roles: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    };

    if (hasPagination) {
      queryOptions.skip = skip;
      queryOptions.take = take;
    }

    const [items, totalItem] = await Promise.all([
      this.prisma.nguoiDung.findMany(queryOptions),
      this.prisma.nguoiDung.count({ where }),
    ]);

    const totalPage = hasPagination ? Math.ceil(totalItem / pageSize) : 1;

    return {
      message: 'TÃ¬m kiáº¿m user thÃ nh cÃ´ng',
      totalItem,
      totalPage,
      page: hasPagination ? page : 1,
      pageSize: hasPagination ? pageSize : totalItem,
      items,
    };
  }

  async findUserByName(query: QueryUserNameDto) {
    const items = await this.prisma.nguoiDung.findMany({
      where: {
        isDeleted: false,
        name: {
          contains: query.name,
        },
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        gender: true,
        birth_day: true,
        roleId: true,
        createdAt: true,
        Roles: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    return {
      message: 'TÃ¬m kiáº¿m tÃªn user thÃ nh cÃ´ng',
      items,
    };
  }

  async uploadAvatarUser(file: Express.Multer.File, userId: number) {
    if (!file) {
      throw new BadRequestException('Vui lÃ²ng chá»n file');
    }

    if (!file.mimetype.startsWith('image/')) {
      throw new BadRequestException('File pháº£i lÃ  hÃ¬nh áº£nh');
    }

    const currentUser = await this.prisma.nguoiDung.findFirst({
      where: {
        id: userId,
        isDeleted: false,
      },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
      },
    });

    if (!currentUser) {
      throw new UnauthorizedException('NgÆ°á»i dÃ¹ng khÃ´ng há»£p lá»‡');
    }

    const oldAvatarUrl = currentUser.avatar;
    const avatarUrl = await uploadImageToCloudinary(file, USER_AVATAR_FOLDER);

    const updatedUser = await this.prisma.nguoiDung.update({
      where: {
        id: userId,
      },
      data: {
        avatar: avatarUrl,
      },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
      },
    });

    if (oldAvatarUrl && oldAvatarUrl !== avatarUrl) {
      try {
        await deleteImageFromCloudinary(oldAvatarUrl);
      } catch (error) {
        console.error('Xoa avatar cu that bai:', error);
      }
    }

    return {
      message: 'Upload avatar user thÃ nh cÃ´ng',
      user: updatedUser,
    };
  }

  // ==================== Lấy thông tin profile của chính mình ====================
  async findMyProfile(userId: number) {
    const user = await this.prisma.nguoiDung.findFirst({
      where: {
        id: userId,
        isDeleted: false,
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        gender: true,
        birth_day: true,
        avatar: true,
        roleId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Người dùng không hợp lệ');
    }

    return {
      message: 'Lấy thông tin profile thành công',
      user,
    };
  }

 
  // ==================== Admin cập nhật thông tin user ====================
  async updateUsers(
  id: number,
  update: UpdateUserDto,
  userId: number,
) {

  // kiểm tra admin
  const currentUser = await this.prisma.nguoiDung.findFirst({
    where: {
      id: userId,
      isDeleted: false,
    },
    select: {
      roleId: true,
    },
  });

  if (!currentUser) {
    throw new UnauthorizedException(
      'Người dùng không hợp lệ',
    );
  }

  if (currentUser.roleId !== 1) {
    throw new ForbiddenException(
      'Bạn không có quyền cập nhật user',
    );
  }

  // kiểm tra user tồn tại
  const userExist = await this.prisma.nguoiDung.findFirst({
    where: {
      id,
      isDeleted: false,
    },
  });

  if (!userExist) {
    throw new BadRequestException(
      'Người dùng không tồn tại',
    );
  }

  // check email
  if (
    update.email &&
    update.email !== userExist.email
  ) {
    const emailExist =
      await this.prisma.nguoiDung.findUnique({
        where: {
          email: update.email,
        },
      });

    if (emailExist) {
      throw new BadRequestException(
        'Email đã tồn tại',
      );
    }
  }

  // check phone
  if (
    update.phone &&
    update.phone !== userExist.phone
  ) {
    const phoneExist =
      await this.prisma.nguoiDung.findFirst({
        where: {
          phone: update.phone,
        },
      });

    if (phoneExist) {
      throw new BadRequestException(
        'Số điện thoại đã tồn tại',
      );
    }
  }

  // check role
  if (update.roleId) {
    const roleExist =
      await this.prisma.roles.findUnique({
        where: {
          id: update.roleId,
        },
      });

    if (!roleExist) {
      throw new BadRequestException(
        'Role không tồn tại',
      );
    }
  }

  // check birth_day
  if (update.birth_day) {
    const today = new Date();

    if (update.birth_day > today) {
      throw new BadRequestException(
        'Ngày sinh không hợp lệ',
      );
    }

    const age =
      today.getFullYear() -
      update.birth_day.getFullYear();

    if (age < 18) {
      throw new BadRequestException(
        'Người dùng chưa đủ 18 tuổi',
      );
    }
  }

  // hash password
  const dataUpdate: any = { ...update };

  if (update.pass_word) {
    dataUpdate.pass_word =
      bcrypt.hashSync(update.pass_word, 10);
  }

  // update
  const updatedUser =
    await this.prisma.nguoiDung.update({
      where: {
        id,
      },
      data: dataUpdate,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        gender: true,
        birth_day: true,
        avatar: true,
        roleId: true,
        createdAt: true,
        updatedAt: true,
        Roles: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

  return {
    message: 'Cập nhật user thành công',
    user: updatedUser,
  };
}

  // ==================== User tự cập nhật profile ====================
  async updateMyProfile(update: UpdateProfileDto, userId: number) {
    const currentUser = await this.prisma.nguoiDung.findFirst({
      where: {
        id: userId,
        isDeleted: false,
      },
    });

    if (!currentUser) {
      throw new UnauthorizedException('Người dùng không hợp lệ');
    }

    // Kiểm tra email trùng nếu có thay đổi email
    if (update.email && update.email !== currentUser.email) {
      const emailExist = await this.prisma.nguoiDung.findUnique({
        where: { email: update.email },
      });
      if (emailExist) {
        throw new BadRequestException('Email đã tồn tại');
      }
    }

    // Kiểm tra phone trùng nếu có thay đổi phone
    if (update.phone && update.phone !== currentUser.phone) {
      const phoneExist = await this.prisma.nguoiDung.findFirst({
        where: { phone: update.phone },
      });
      if (phoneExist) {
        throw new BadRequestException('Số điện thoại đã tồn tại');
      }
    }

    // Kiểm tra ngày sinh hợp lệ
    if (update.birth_day) {
      const today = new Date();
      if (update.birth_day > today) {
        throw new BadRequestException('Ngày sinh không hợp lệ');
      }
      const age = today.getFullYear() - update.birth_day.getFullYear();
      if (age < 18) {
        throw new BadRequestException('Người dùng chưa đủ 18 tuổi');
      }
    }

    // Hash password nếu có thay đổi
    const dataUpdate: any = { ...update };
    if (update.pass_word) {
      dataUpdate.pass_word = bcrypt.hashSync(update.pass_word, 10);
    }

    const updatedUser = await this.prisma.nguoiDung.update({
      where: { id: userId },
      data: dataUpdate,
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        gender: true,
        birth_day: true,
        avatar: true,
        roleId: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    return {
      message: 'Cập nhật profile thành công',
      user: updatedUser,
    };
  }

  // ==================== Xóa user (Admin) ====================
  async deleteUsers(id: number, userId: number) {

  // kiểm tra user hiện tại
  const currentUser =
    await this.prisma.nguoiDung.findFirst({
      where: {
        id: userId,
        isDeleted: false,
      },
      select: {
        id: true,
        roleId: true,
      },
    });

  if (!currentUser) {
    throw new UnauthorizedException(
      'Người dùng không hợp lệ',
    );
  }

  // kiểm tra quyền admin
  if (currentUser.roleId !== 1) {
    throw new ForbiddenException(
      'Bạn không có quyền xóa user',
    );
  }

  // kiểm tra user tồn tại
  const userExist =
    await this.prisma.nguoiDung.findFirst({
      where: {
        id,
        isDeleted: false,
      },
    });

  if (!userExist) {
    throw new BadRequestException(
      'Người dùng không tồn tại',
    );
  }

  // không cho tự xóa chính mình
  if (id === userId) {
    throw new BadRequestException(
      'Không thể tự xóa chính mình',
    );
  }

  // hard delete
  await this.prisma.nguoiDung.delete({
    where: {
      id,
    },
  });

  return {
    message: 'Xóa user thành công',
  };
}

  // ==================== Helper: Lấy thông tin user hiện tại ====================
  
}
