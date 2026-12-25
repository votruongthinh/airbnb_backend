import {
  BadRequestException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { memoryStorage } from 'multer';
import { CLOUDINARY_URL } from '../constant/app.constant';

export const CLOUDINARY_FOLDER = 'airbnb';
export const MAX_ROOM_IMAGES = 10;
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const logger = new Logger('Cloudinary');

if (!CLOUDINARY_URL) {
  throw new Error('Missing CLOUDINARY_URL in .env');
}

const parsedCloudinaryUrl = new URL(CLOUDINARY_URL);

cloudinary.config({
  cloud_name: parsedCloudinaryUrl.hostname,
  api_key: parsedCloudinaryUrl.username,
  api_secret: parsedCloudinaryUrl.password,
  secure: true,
});

export const multerImageOptions = {
  storage: memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE,
  },
  fileFilter: (
    _req: Express.Request,
    file: Express.Multer.File,
    callback: (error: Error | null, acceptFile: boolean) => void,
  ) => {
    if (!file.mimetype.startsWith('image/')) {
      callback(new BadRequestException('Chỉ nhận file hình ảnh'), false);
      return;
    }

    callback(null, true);
  },
};

export const uploadImageToCloudinary = async (
  file: Express.Multer.File,
  folder = CLOUDINARY_FOLDER,
) => {
  if (!file || !file.buffer) {
    throw new BadRequestException('Vui lòng gửi file hình ảnh');
  }

  try {
    const result = await new Promise<UploadApiResponse>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder,
          resource_type: 'image',
        },
        (error, uploadResult) => {
          if (error || !uploadResult) {
            reject(error ?? new Error('Cloudinary upload failed'));
            return;
          }

          resolve(uploadResult);
        },
      );

      stream.end(file.buffer);
    });

    return result.secure_url;
  } catch (error) {
    logger.error('Cloudinary upload error:', error);
    throw new InternalServerErrorException('Tải hình ảnh lên Cloudinary thất bại');
  }
};

const extractCloudinaryPublicId = (imageUrl: string) => {
  try {
    const parsedUrl = new URL(imageUrl);
    const segments = parsedUrl.pathname.split('/').filter(Boolean);
    const uploadIndex = segments.findIndex((segment) => segment === 'upload');

    if (uploadIndex === -1) {
      return null;
    }

    let assetSegments = segments.slice(uploadIndex + 1);
    const versionIndex = assetSegments.findIndex((segment) => /^v\d+$/.test(segment));

    if (versionIndex !== -1) {
      assetSegments = assetSegments.slice(versionIndex + 1);
    }

    if (!assetSegments.length) {
      return null;
    }

    const fileName = assetSegments[assetSegments.length - 1];
    const dotIndex = fileName.lastIndexOf('.');
    assetSegments[assetSegments.length - 1] =
      dotIndex > 0 ? fileName.slice(0, dotIndex) : fileName;

    return decodeURIComponent(assetSegments.join('/'));
  } catch {
    return null;
  }
};

export const deleteImageFromCloudinary = async (imageUrl?: string | null) => {
  if (!imageUrl) {
    return;
  }

  const publicId = extractCloudinaryPublicId(imageUrl);

  if (!publicId) {
    return;
  }

  try {
    const result = await cloudinary.uploader.destroy(publicId, {
      resource_type: 'image',
    });

    if (result.result !== 'ok' && result.result !== 'not found') {
      throw new Error(`Cloudinary destroy failed: ${result.result}`);
    }
  } catch (error) {
    logger.error('Cloudinary delete error:', error);
    throw new InternalServerErrorException('Xóa hình ảnh trên Cloudinary thất bại');
  }
};

export const deleteMultipleImagesFromCloudinary = async (
  imageUrls: Array<string | null | undefined>,
) => {
  const uniqueUrls = Array.from(
    new Set(
      imageUrls.filter(
        (url): url is string => typeof url === 'string' && url.trim().length > 0,
      ),
    ),
  );

  await Promise.all(
    uniqueUrls.map(async (url) => {
      try {
        await deleteImageFromCloudinary(url);
      } catch (error) {
        logger.error(`Failed to delete image from Cloudinary (${url}):`, error);
      }
    }),
  );
};

export const uploadMultipleImagesToCloudinary = async (
  files: Express.Multer.File[],
  folder = CLOUDINARY_FOLDER,
): Promise<string[]> => {
  if (!files || !files.length) {
    throw new BadRequestException('Vui lòng gửi ít nhất 1 file hình ảnh');
  }

  if (files.length > MAX_ROOM_IMAGES) {
    throw new BadRequestException(
      `Số lượng ảnh tối đa trong một lần tải lên là ${MAX_ROOM_IMAGES}`,
    );
  }

  for (const file of files) {
    if (!file || !file.buffer || !file.mimetype?.startsWith('image/')) {
      throw new BadRequestException('Tất cả các file gửi lên phải là hình ảnh hợp lệ');
    }
  }

  const results = await Promise.allSettled(
    files.map((file) => uploadImageToCloudinary(file, folder)),
  );

  const uploadedUrls: string[] = [];
  let hasFailed = false;

  for (const item of results) {
    if (item.status === 'fulfilled') {
      uploadedUrls.push(item.value);
    } else {
      hasFailed = true;
    }
  }

  if (hasFailed) {
    if (uploadedUrls.length > 0) {
      await deleteMultipleImagesFromCloudinary(uploadedUrls);
    }
    throw new InternalServerErrorException(
      'Upload danh sách hình ảnh lên Cloudinary thất bại',
    );
  }

  return uploadedUrls;
};
