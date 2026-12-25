-- ============================================================================
-- Database-First SQL: Hệ thống Loại Phòng (Hạng Phòng) Cho Danh Mục Khách Sạn
-- Dự án: Stayly (Airbnb Capstone)
-- Database: Airbnb (MySQL 8.x, InnoDB, utf8mb4_unicode_ci)
-- Quy tắc:
--   1. Chạy script này trên MySQL / TablePlus / MySQL Workbench.
--   2. Sau khi chạy thành công, mở terminal tại thư mục airbnb_backend/ và chạy:
--        npm run prisma
--      (tương đương: npx prisma db pull & npx prisma generate)
--   3. KHÔNG chạy prisma migrate hay prisma db push.
-- ============================================================================

-- USE `Airbnb`;

-- ============================================================================
-- BƯỚC 1: MỞ RỘNG BẢNG `LoaiHinhKinhDoanh` (Thêm cờ hỗ trợ loại phòng)
-- Lưu ý: Chỉ chạy 1 lần.
-- ============================================================================
ALTER TABLE `LoaiHinhKinhDoanh`
  ADD COLUMN `ho_tro_loai_phong` TINYINT(1) NOT NULL DEFAULT 0 AFTER `ten_loai`;

UPDATE `LoaiHinhKinhDoanh`
SET `ho_tro_loai_phong` = 1
WHERE `id` = 4;

-- ============================================================================
-- BƯỚC 2: TẠO BẢNG `LoaiPhong` (Hạng phòng thuộc một Khách sạn trong bảng Phong)
-- ============================================================================
CREATE TABLE IF NOT EXISTS `LoaiPhong` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `ma_phong` INT NOT NULL,
  `ten_loai_phong` VARCHAR(150) NOT NULL,
  `mo_ta` TEXT NULL,
  `dien_tich` DECIMAL(6,2) NULL DEFAULT NULL,
  `loai_giuong` VARCHAR(100) NULL DEFAULT NULL,
  `so_giuong` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `so_khach_toi_da` TINYINT UNSIGNED NOT NULL DEFAULT 2,
  `so_luong_phong` INT UNSIGNED NOT NULL DEFAULT 1,
  `gia_tien` DECIMAL(12,2) NOT NULL,
  `phu_thu_tre_em` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `phu_thu_thu_cung` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `cho_phep_thu_cung` TINYINT(1) NOT NULL DEFAULT 0,
  `so_thu_cung_toi_da` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `huong_nhin` VARCHAR(80) NULL DEFAULT NULL,
  `co_bua_sang` TINYINT(1) NOT NULL DEFAULT 0,
  `co_ban_cong` TINYINT(1) NOT NULL DEFAULT 0,
  `co_bon_tam` TINYINT(1) NOT NULL DEFAULT 0,
  `hinh_anh` VARCHAR(2048) NULL DEFAULT NULL,
  `trang_thai` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `thu_tu` INT UNSIGNED NOT NULL DEFAULT 0,
  `deletedBy` INT NOT NULL DEFAULT 0,
  `isDeleted` TINYINT(1) NOT NULL DEFAULT 0,
  `deletedAt` TIMESTAMP NULL DEFAULT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  KEY `idx_loaiphong_phong_status` (`ma_phong`, `isDeleted`, `trang_thai`, `thu_tu`),
  KEY `idx_loaiphong_price` (`ma_phong`, `isDeleted`, `trang_thai`, `gia_tien`),

  CONSTRAINT `fk_loaiphong_phong`
    FOREIGN KEY (`ma_phong`) REFERENCES `Phong` (`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION,

  CONSTRAINT `chk_loaiphong_dien_tich`
    CHECK (`dien_tich` IS NULL OR `dien_tich` > 0.00),
  CONSTRAINT `chk_loaiphong_so_luong`
    CHECK (`so_luong_phong` >= 1),
  CONSTRAINT `chk_loaiphong_khach`
    CHECK (`so_khach_toi_da` >= 1),
  CONSTRAINT `chk_loaiphong_giuong`
    CHECK (`so_giuong` >= 1),
  CONSTRAINT `chk_loaiphong_gia`
    CHECK (`gia_tien` >= 0.00 AND `phu_thu_tre_em` >= 0.00 AND `phu_thu_thu_cung` >= 0.00),
  CONSTRAINT `chk_loaiphong_thu_cung`
    CHECK (`cho_phep_thu_cung` = 1 OR `so_thu_cung_toi_da` = 0)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- BƯỚC 3: TẠO BẢNG `HinhAnhLoaiPhong` (Tái sử dụng bảng HinhAnh sẵn có)
-- ============================================================================
CREATE TABLE IF NOT EXISTS `HinhAnhLoaiPhong` (
  `ma_loai_phong` INT NOT NULL,
  `ma_hinh_anh` INT NOT NULL,
  `la_anh_dai_dien` TINYINT(1) NOT NULL DEFAULT 0,
  `thu_tu` INT NOT NULL DEFAULT 0,

  PRIMARY KEY (`ma_loai_phong`, `ma_hinh_anh`),
  KEY `idx_halp_hinh_anh` (`ma_hinh_anh`),

  CONSTRAINT `fk_halp_loai_phong`
    FOREIGN KEY (`ma_loai_phong`) REFERENCES `LoaiPhong` (`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT `fk_halp_hinh_anh`
    FOREIGN KEY (`ma_hinh_anh`) REFERENCES `HinhAnh` (`id`)
    ON DELETE CASCADE ON UPDATE NO ACTION
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- BƯỚC 4: MỞ RỘNG BẢNG `DatPhong` (Gắn hạng phòng, snapshot tên & số phòng đặt)
-- Lưu ý: Chỉ chạy 1 lần.
-- ============================================================================
ALTER TABLE `DatPhong`
  ADD COLUMN `loai_phong_id` INT NULL DEFAULT NULL AFTER `ma_phong`,
  ADD COLUMN `ten_loai_phong_snapshot` VARCHAR(150) NULL DEFAULT NULL AFTER `loai_phong_id`,
  ADD COLUMN `so_luong_phong_dat` INT UNSIGNED NOT NULL DEFAULT 1 AFTER `ten_loai_phong_snapshot`,

  ADD INDEX `idx_datphong_loaiphong_avail` (`loai_phong_id`, `isDeleted`, `trang_thai`, `ngay_den`, `ngay_di`),

  ADD CONSTRAINT `fk_datphong_loai_phong`
    FOREIGN KEY (`loai_phong_id`) REFERENCES `LoaiPhong` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  ADD CONSTRAINT `chk_datphong_so_luong_phong`
    CHECK (`so_luong_phong_dat` >= 1);

-- ============================================================================
-- BƯỚC 5: BACKFILL DỮ LIỆU CHO CÁC KHÁCH SẠN & ĐƠN ĐẶT PHÒNG HIỆN CÓ
-- ============================================================================
INSERT INTO `LoaiPhong` (
  `ma_phong`,
  `ten_loai_phong`,
  `mo_ta`,
  `so_giuong`,
  `so_khach_toi_da`,
  `so_luong_phong`,
  `gia_tien`,
  `phu_thu_tre_em`,
  `phu_thu_thu_cung`,
  `cho_phep_thu_cung`,
  `so_thu_cung_toi_da`,
  `hinh_anh`,
  `trang_thai`,
  `thu_tu`
)
SELECT
  p.`id`,
  'Phòng Tiêu chuẩn (Standard)',
  p.`mo_ta`,
  LEAST(GREATEST(COALESCE(p.`giuong`, 1), 1), 255),
  LEAST(GREATEST(COALESCE(p.`khach`, 2), 1), 255),
  5,
  GREATEST(COALESCE(p.`gia_tien`, 0.00), 0.00),
  GREATEST(COALESCE(p.`phu_thu_tre_em`, 0.00), 0.00),
  CASE WHEN p.`cho_phep_thu_cung` = 1 THEN GREATEST(COALESCE(p.`phu_thu_thu_cung`, 0.00), 0.00) ELSE 0.00 END,
  COALESCE(p.`cho_phep_thu_cung`, 0),
  CASE WHEN p.`cho_phep_thu_cung` = 1 THEN LEAST(COALESCE(p.`so_thu_cung_toi_da`, 1), 255) ELSE 0 END,
  p.`hinh_anh`,
  'ACTIVE',
  1
FROM `Phong` p
INNER JOIN `LoaiHinhKinhDoanh` lh ON lh.`id` = p.`loai_hinh_id`
WHERE p.`isDeleted` = 0
  AND lh.`ho_tro_loai_phong` = 1
  AND NOT EXISTS (
    SELECT 1 FROM `LoaiPhong` lp
    WHERE lp.`ma_phong` = p.`id` AND lp.`isDeleted` = 0
  );

UPDATE `DatPhong` dp
INNER JOIN `Phong` p ON p.`id` = dp.`ma_phong`
INNER JOIN `LoaiHinhKinhDoanh` lh ON lh.`id` = p.`loai_hinh_id`
INNER JOIN `LoaiPhong` lp ON lp.`ma_phong` = p.`id` AND lp.`isDeleted` = 0 AND lp.`thu_tu` = 1
SET
  dp.`loai_phong_id` = lp.`id`,
  dp.`ten_loai_phong_snapshot` = lp.`ten_loai_phong`
WHERE dp.`id` > 0
  AND dp.`loai_phong_id` IS NULL
  AND lh.`ho_tro_loai_phong` = 1;
