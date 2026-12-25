-- ============================================================================
-- Database-First SQL: Hệ thống Phân hạng Thành viên VIP (5 cấp) & Voucher
-- Dự án: Stayly (Airbnb Capstone)
-- Database: Airbnb (MySQL 8.x, InnoDB, utf8mb4_unicode_ci)
-- Quy tắc:
--   1. Chạy toàn bộ script này trên MySQL / TablePlus.
--   2. Sau khi chạy thành công, mở terminal tại thư mục airbnb_backend/ và chạy:
--        npm run prisma
--      (tương đương: npx prisma db pull & npx prisma generate)
--   3. KHÔNG chạy prisma migrate hay prisma db push.
-- ============================================================================

-- Đảm bảo đang đứng đúng database Airbnb (bỏ comment nếu cần chọn DB)
-- USE `Airbnb`;

-- ============================================================================
-- BƯỚC 1: TẠO BẢNG `HangVip` (Danh mục 5 cấp VIP: Đồng -> Bạc -> Vàng -> Platinum -> Diamond)
-- ============================================================================
CREATE TABLE IF NOT EXISTS `HangVip` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `ma_hang` VARCHAR(30) NOT NULL,
  `ten_hang` VARCHAR(100) NOT NULL,
  `mo_ta` TEXT NULL,
  `quyen_loi_mo_ta` TEXT NULL,
  `thu_tu_cap` TINYINT UNSIGNED NOT NULL,
  `chi_tieu_toi_thieu` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `so_don_toi_thieu` INT UNSIGNED NOT NULL DEFAULT 0,
  `chi_tieu_duy_tri` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `so_don_duy_tri` INT UNSIGNED NOT NULL DEFAULT 0,
  `ty_le_giam_gia` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `giam_toi_da_moi_don` DECIMAL(12,2) NULL DEFAULT NULL,
  `thoi_han_thang` SMALLINT UNSIGNED NULL DEFAULT 12,
  `mau_huy_hieu` VARCHAR(20) NULL DEFAULT NULL,
  `trang_thai` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `deletedBy` INT NOT NULL DEFAULT 0,
  `isDeleted` TINYINT(1) NOT NULL DEFAULT 0,
  `deletedAt` TIMESTAMP NULL DEFAULT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hangvip_ma` (`ma_hang`),
  UNIQUE KEY `uq_hangvip_thu_tu` (`thu_tu_cap`),
  KEY `idx_hangvip_status` (`isDeleted`, `trang_thai`, `thu_tu_cap`),

  CONSTRAINT `chk_hangvip_ty_le`
    CHECK (`ty_le_giam_gia` >= 0.00 AND `ty_le_giam_gia` <= 100.00),
  CONSTRAINT `chk_hangvip_chi_tieu`
    CHECK (`chi_tieu_toi_thieu` >= 0.00 AND `chi_tieu_duy_tri` >= 0.00),
  CONSTRAINT `chk_hangvip_giam_toi_da`
    CHECK (`giam_toi_da_moi_don` IS NULL OR `giam_toi_da_moi_don` >= 0.00)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- BƯỚC 2: TẠO BẢNG `ThanhVienVip` (Hồ sơ VIP hiện tại, quan hệ 1-1 với NguoiDung)
-- ============================================================================
CREATE TABLE IF NOT EXISTS `ThanhVienVip` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `ma_nguoi_dung` INT NOT NULL,
  `hang_vip_id` INT NOT NULL,
  `tong_chi_tieu_xet_hang` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tong_chi_tieu_tich_luy` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `tong_don_hoan_thanh` INT UNSIGNED NOT NULL DEFAULT 0,
  `ngay_dat_hang` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ngay_het_han` DATETIME(0) NULL DEFAULT NULL,
  `trang_thai` ENUM('ACTIVE', 'SUSPENDED', 'EXPIRED') NOT NULL DEFAULT 'ACTIVE',
  `ghi_chu` VARCHAR(255) NULL DEFAULT NULL,
  `nguoi_cap_nhat_id` INT NULL DEFAULT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_thanhvienvip_user` (`ma_nguoi_dung`),
  KEY `idx_thanhvienvip_hang` (`hang_vip_id`),
  KEY `idx_thanhvienvip_expiry` (`trang_thai`, `ngay_het_han`),
  KEY `idx_thanhvienvip_updater` (`nguoi_cap_nhat_id`),

  CONSTRAINT `fk_thanhvienvip_user`
    FOREIGN KEY (`ma_nguoi_dung`) REFERENCES `NguoiDung` (`id`)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT `fk_thanhvienvip_hang`
    FOREIGN KEY (`hang_vip_id`) REFERENCES `HangVip` (`id`)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT `fk_thanhvienvip_updater`
    FOREIGN KEY (`nguoi_cap_nhat_id`) REFERENCES `NguoiDung` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- BƯỚC 3: TẠO BẢNG `LichSuHangVip` (Nhật ký kiểm toán biến động hạng VIP, append-only)
-- ============================================================================
CREATE TABLE IF NOT EXISTS `LichSuHangVip` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `ma_nguoi_dung` INT NOT NULL,
  `hang_vip_cu_id` INT NULL DEFAULT NULL,
  `hang_vip_moi_id` INT NULL DEFAULT NULL,
  `loai_thay_doi` ENUM(
    'INIT',
    'UPGRADE',
    'DOWNGRADE',
    'RENEW',
    'SUSPEND',
    'RESTORE',
    'MANUAL_ADJUST'
  ) NOT NULL,
  `trang_thai_cu` ENUM('ACTIVE', 'SUSPENDED', 'EXPIRED') NULL DEFAULT NULL,
  `trang_thai_moi` ENUM('ACTIVE', 'SUSPENDED', 'EXPIRED') NOT NULL,
  `chi_tieu_tai_thoi_diem` DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  `so_don_tai_thoi_diem` INT UNSIGNED NOT NULL DEFAULT 0,
  `dat_phong_id` INT NULL DEFAULT NULL,
  `ly_do` VARCHAR(255) NULL DEFAULT NULL,
  `nguoi_thuc_hien_id` INT NULL DEFAULT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  KEY `idx_lshv_user_created` (`ma_nguoi_dung`, `createdAt`),
  KEY `idx_lshv_hang_cu` (`hang_vip_cu_id`),
  KEY `idx_lshv_hang_moi` (`hang_vip_moi_id`),
  KEY `idx_lshv_loai` (`loai_thay_doi`),
  KEY `idx_lshv_dat_phong` (`dat_phong_id`),
  KEY `idx_lshv_actor` (`nguoi_thuc_hien_id`),

  CONSTRAINT `fk_lshv_user`
    FOREIGN KEY (`ma_nguoi_dung`) REFERENCES `NguoiDung` (`id`)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT `fk_lshv_hang_cu`
    FOREIGN KEY (`hang_vip_cu_id`) REFERENCES `HangVip` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_lshv_hang_moi`
    FOREIGN KEY (`hang_vip_moi_id`) REFERENCES `HangVip` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_lshv_dat_phong`
    FOREIGN KEY (`dat_phong_id`) REFERENCES `DatPhong` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_lshv_actor`
    FOREIGN KEY (`nguoi_thuc_hien_id`) REFERENCES `NguoiDung` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- BƯỚC 4: TẠO BẢNG `Voucher` (Chương trình Voucher tích hợp cấp VIP & phạm vi áp dụng)
-- ============================================================================
CREATE TABLE IF NOT EXISTS `Voucher` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `ma_voucher` VARCHAR(50) NOT NULL,
  `ten_voucher` VARCHAR(150) NOT NULL,
  `mo_ta` TEXT NULL,
  `loai_giam_gia` ENUM('PERCENT', 'FIXED_AMOUNT') NOT NULL,
  `gia_tri_giam` DECIMAL(12,2) NOT NULL,
  `giam_toi_da` DECIMAL(12,2) NULL DEFAULT NULL,
  `don_toi_thieu` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `so_luong_phat_hanh` INT UNSIGNED NULL DEFAULT NULL,
  `so_luong_da_dung` INT UNSIGNED NOT NULL DEFAULT 0,
  `gioi_han_moi_khach` INT UNSIGNED NOT NULL DEFAULT 1,
  `kieu_phan_phoi` ENUM('PUBLIC', 'PRIVATE', 'AUTO_VIP', 'BIRTHDAY', 'CAMPAIGN') NOT NULL DEFAULT 'PUBLIC',
  `doi_tuong_ap_dung` ENUM('ALL_USERS', 'VIP_ONLY', 'SPECIFIC_USERS') NOT NULL DEFAULT 'ALL_USERS',
  `hang_vip_toi_thieu_id` INT NULL DEFAULT NULL,
  `pham_vi_ap_dung` ENUM('ALL', 'ROOM', 'BUSINESS_TYPE', 'LOCATION') NOT NULL DEFAULT 'ALL',
  `ma_phong` INT NULL DEFAULT NULL,
  `loai_hinh_id` INT NULL DEFAULT NULL,
  `vi_tri_id` INT NULL DEFAULT NULL,
  `cho_phep_dung_chung_vip` TINYINT(1) NOT NULL DEFAULT 1,
  `ngay_bat_dau` DATETIME(0) NOT NULL,
  `ngay_ket_thuc` DATETIME(0) NOT NULL,
  `so_ngay_hieu_luc_sau_nhan` SMALLINT UNSIGNED NULL DEFAULT NULL,
  `trang_thai` ENUM('DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED') NOT NULL DEFAULT 'DRAFT',
  `nguoi_tao_id` INT NULL DEFAULT NULL,
  `deletedBy` INT NOT NULL DEFAULT 0,
  `isDeleted` TINYINT(1) NOT NULL DEFAULT 0,
  `deletedAt` TIMESTAMP NULL DEFAULT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_voucher_ma` (`ma_voucher`),
  KEY `idx_voucher_active` (`isDeleted`, `trang_thai`, `kieu_phan_phoi`, `ngay_bat_dau`, `ngay_ket_thuc`),
  KEY `idx_voucher_vip` (`hang_vip_toi_thieu_id`),
  KEY `idx_voucher_room` (`ma_phong`),
  KEY `idx_voucher_btype` (`loai_hinh_id`),
  KEY `idx_voucher_loc` (`vi_tri_id`),
  KEY `idx_voucher_creator` (`nguoi_tao_id`),

  CONSTRAINT `fk_voucher_hang_vip`
    FOREIGN KEY (`hang_vip_toi_thieu_id`) REFERENCES `HangVip` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_voucher_phong`
    FOREIGN KEY (`ma_phong`) REFERENCES `Phong` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_voucher_loai_hinh`
    FOREIGN KEY (`loai_hinh_id`) REFERENCES `LoaiHinhKinhDoanh` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_voucher_vi_tri`
    FOREIGN KEY (`vi_tri_id`) REFERENCES `ViTri` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_voucher_creator`
    FOREIGN KEY (`nguoi_tao_id`) REFERENCES `NguoiDung` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,

  CONSTRAINT `chk_voucher_gia_tri`
    CHECK (`gia_tri_giam` > 0.00),
  CONSTRAINT `chk_voucher_percent`
    CHECK (`loai_giam_gia` <> 'PERCENT' OR `gia_tri_giam` <= 100.00),
  CONSTRAINT `chk_voucher_don_toi_thieu`
    CHECK (`don_toi_thieu` >= 0.00),
  CONSTRAINT `chk_voucher_giam_toi_da`
    CHECK (`giam_toi_da` IS NULL OR `giam_toi_da` >= 0.00),
  CONSTRAINT `chk_voucher_gioi_han_khach`
    CHECK (`gioi_han_moi_khach` >= 1),
  CONSTRAINT `chk_voucher_so_luong`
    CHECK (`so_luong_phat_hanh` IS NULL OR `so_luong_da_dung` <= `so_luong_phat_hanh`),
  CONSTRAINT `chk_voucher_thoi_gian`
    CHECK (`ngay_ket_thuc` > `ngay_bat_dau`)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- BƯỚC 5: TẠO BẢNG `VoucherKhachHang` (Ví Voucher khách hàng & vòng đời giữ chỗ/sử dụng)
-- ============================================================================
CREATE TABLE IF NOT EXISTS `VoucherKhachHang` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `voucher_id` INT NOT NULL,
  `ma_nguoi_dung` INT NOT NULL,
  `nguon_nhan` ENUM('CLAIM', 'ADMIN_GRANT', 'VIP_UPGRADE', 'BIRTHDAY', 'CAMPAIGN') NOT NULL DEFAULT 'CLAIM',
  `ma_dot_cap` VARCHAR(64) NULL DEFAULT NULL,
  `trang_thai` ENUM('AVAILABLE', 'RESERVED', 'USED', 'EXPIRED', 'REVOKED') NOT NULL DEFAULT 'AVAILABLE',
  `ngay_nhan` DATETIME(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `ngay_het_han` DATETIME(0) NOT NULL,
  `ngay_su_dung` DATETIME(0) NULL DEFAULT NULL,
  `dat_phong_id` INT NULL DEFAULT NULL,
  `so_tien_giam_thuc_te` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  `nguoi_cap_id` INT NULL DEFAULT NULL,
  `ly_do_hoan_huy` VARCHAR(255) NULL DEFAULT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_vkh_user_voucher_batch` (`ma_nguoi_dung`, `voucher_id`, `ma_dot_cap`),
  UNIQUE KEY `uq_vkh_dat_phong` (`dat_phong_id`),
  KEY `idx_vkh_user_status` (`ma_nguoi_dung`, `trang_thai`, `ngay_het_han`),
  KEY `idx_vkh_voucher_user` (`voucher_id`, `ma_nguoi_dung`, `trang_thai`),
  KEY `idx_vkh_expiry` (`trang_thai`, `ngay_het_han`),
  KEY `idx_vkh_granter` (`nguoi_cap_id`),

  CONSTRAINT `fk_vkh_voucher`
    FOREIGN KEY (`voucher_id`) REFERENCES `Voucher` (`id`)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT `fk_vkh_user`
    FOREIGN KEY (`ma_nguoi_dung`) REFERENCES `NguoiDung` (`id`)
    ON DELETE RESTRICT ON UPDATE NO ACTION,
  CONSTRAINT `fk_vkh_dat_phong`
    FOREIGN KEY (`dat_phong_id`) REFERENCES `DatPhong` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  CONSTRAINT `fk_vkh_granter`
    FOREIGN KEY (`nguoi_cap_id`) REFERENCES `NguoiDung` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,

  CONSTRAINT `chk_vkh_so_tien_giam`
    CHECK (`so_tien_giam_thuc_te` >= 0.00)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;

-- ============================================================================
-- BƯỚC 6: MỞ RỘNG BẢNG `DatPhong` (Bổ sung 9 cột snapshot VIP & Voucher)
-- Lưu ý: Chỉ chạy 1 lần. Nếu cột đã tồn tại, bỏ qua bước này.
-- ============================================================================
ALTER TABLE `DatPhong`
  ADD COLUMN `tam_tinh` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `phu_thu_thu_cung`,
  ADD COLUMN `hang_vip_id` INT NULL DEFAULT NULL AFTER `tam_tinh`,
  ADD COLUMN `ten_hang_vip_snapshot` VARCHAR(100) NULL DEFAULT NULL AFTER `hang_vip_id`,
  ADD COLUMN `ty_le_giam_vip` DECIMAL(5,2) NOT NULL DEFAULT 0.00 AFTER `ten_hang_vip_snapshot`,
  ADD COLUMN `tien_giam_vip` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `ty_le_giam_vip`,
  ADD COLUMN `voucher_id` INT NULL DEFAULT NULL AFTER `tien_giam_vip`,
  ADD COLUMN `ma_voucher_snapshot` VARCHAR(50) NULL DEFAULT NULL AFTER `voucher_id`,
  ADD COLUMN `tien_giam_voucher` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `ma_voucher_snapshot`,
  ADD COLUMN `tong_giam_gia` DECIMAL(12,2) NOT NULL DEFAULT 0.00 AFTER `tien_giam_voucher`,

  ADD INDEX `idx_datphong_hang_vip` (`hang_vip_id`),
  ADD INDEX `idx_datphong_voucher` (`voucher_id`),

  ADD CONSTRAINT `fk_datphong_hang_vip`
    FOREIGN KEY (`hang_vip_id`) REFERENCES `HangVip` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION,
  ADD CONSTRAINT `fk_datphong_voucher`
    FOREIGN KEY (`voucher_id`) REFERENCES `Voucher` (`id`)
    ON DELETE SET NULL ON UPDATE NO ACTION;

-- ============================================================================
-- BƯỚC 7: BACKFILL CỘT `DatPhong.tam_tinh` CHO CÁC ĐƠN HIỆN CÓ
-- (Có điều kiện id > 0 để tương thích SQL_SAFE_UPDATES = 1 trên TablePlus/Workbench)
-- ============================================================================
UPDATE `DatPhong`
SET `tam_tinh` = CASE
  WHEN (`tien_phong` + `phu_thu_tre_em` + `phu_thu_thu_cung`) > 0
    THEN (`tien_phong` + `phu_thu_tre_em` + `phu_thu_thu_cung`)
  ELSE COALESCE(`tong_tien`, 0.00)
END
WHERE `id` > 0
  AND `tam_tinh` = 0.00;

-- ============================================================================
-- BƯỚC 8: SEED 5 CẤP VIP MẶC ĐỊNH (Đồng -> Bạc -> Vàng -> Platinum -> Diamond)
-- ============================================================================
INSERT INTO `HangVip` (
  `ma_hang`,
  `ten_hang`,
  `mo_ta`,
  `quyen_loi_mo_ta`,
  `thu_tu_cap`,
  `chi_tieu_toi_thieu`,
  `so_don_toi_thieu`,
  `chi_tieu_duy_tri`,
  `so_don_duy_tri`,
  `ty_le_giam_gia`,
  `giam_toi_da_moi_don`,
  `thoi_han_thang`,
  `mau_huy_hieu`,
  `trang_thai`
) VALUES
(
  'BRONZE',
  'Đồng',
  'Hạng khởi điểm dành cho mọi thành viên đăng ký tại Stayly.',
  'Tích lũy chi tiêu mọi chuyến đi hoàn thành\nSử dụng kho Voucher công khai trên Stayly\nƯu đãi sinh nhật thành viên',
  1,
  0.00,
  0,
  0.00,
  0,
  0.00,
  NULL,
  NULL,
  '#CD7F32',
  'ACTIVE'
),
(
  'SILVER',
  'Bạc',
  'Dành cho khách hàng thân thiết đã trải nghiệm lưu trú tại Stayly.',
  'Giảm trực tiếp 3% cho mọi đơn đặt phòng (tối đa 300.000đ/đơn)\nNhận Voucher chào mừng khi lên hạng Bạc\nƯu đãi sinh nhật hạng Bạc',
  2,
  5000000.00,
  2,
  3500000.00,
  1,
  3.00,
  300000.00,
  12,
  '#94A3B8',
  'ACTIVE'
),
(
  'GOLD',
  'Vàng',
  'Hạng thành viên ưu tiên với nhiều mã giảm giá độc quyền.',
  'Giảm trực tiếp 5% cho mọi đơn đặt phòng (tối đa 500.000đ/đơn)\nMở khóa kho Voucher độc quyền từ hạng Vàng trở lên\nNhận Voucher chào mừng khi lên hạng Vàng\nHỗ trợ ưu tiên khi cần thay đổi lịch trình',
  3,
  15000000.00,
  4,
  10000000.00,
  3,
  5.00,
  500000.00,
  12,
  '#D4AF37',
  'ACTIVE'
),
(
  'PLATINUM',
  'Platinum',
  'Hạng thành viên cao cấp dành cho khách lưu trú thường xuyên.',
  'Giảm trực tiếp 8% cho mọi đơn đặt phòng (tối đa 1.000.000đ/đơn)\nMở khóa Voucher cao cấp hạng Platinum trở lên\nNhận Voucher đặc biệt khi lên hạng Platinum\nƯu tiên hỗ trợ xử lý đơn hàng và yêu cầu đặc biệt',
  4,
  35000000.00,
  8,
  25000000.00,
  5,
  8.00,
  1000000.00,
  12,
  '#0EA5E9',
  'ACTIVE'
),
(
  'DIAMOND',
  'Diamond',
  'Hạng thành viên tinh hoa cao nhất tại Stayly với đặc quyền tối đa.',
  'Giảm trực tiếp 12% cho mọi đơn đặt phòng (tối đa 1.500.000đ/đơn)\nToàn quyền sử dụng mọi Voucher VIP độc quyền trên Stayly\nNhận Voucher tri ân lớn khi đạt hạng Diamond\nHỗ trợ chăm sóc khách hàng VIP 24/7 và ưu tiên nhận/trả phòng linh hoạt',
  5,
  70000000.00,
  12,
  50000000.00,
  8,
  12.00,
  1500000.00,
  12,
  '#2563EB',
  'ACTIVE'
)
ON DUPLICATE KEY UPDATE
  `ten_hang` = VALUES(`ten_hang`),
  `mo_ta` = VALUES(`mo_ta`),
  `quyen_loi_mo_ta` = VALUES(`quyen_loi_mo_ta`),
  `chi_tieu_toi_thieu` = VALUES(`chi_tieu_toi_thieu`),
  `so_don_toi_thieu` = VALUES(`so_don_toi_thieu`),
  `chi_tieu_duy_tri` = VALUES(`chi_tieu_duy_tri`),
  `so_don_duy_tri` = VALUES(`so_don_duy_tri`),
  `ty_le_giam_gia` = VALUES(`ty_le_giam_gia`),
  `giam_toi_da_moi_don` = VALUES(`giam_toi_da_moi_don`),
  `thoi_han_thang` = VALUES(`thoi_han_thang`),
  `mau_huy_hieu` = VALUES(`mau_huy_hieu`),
  `trang_thai` = VALUES(`trang_thai`);

-- ============================================================================
-- BƯỚC 9: BACKFILL HỒ SƠ `ThanhVienVip` CHO TÀI KHOẢN KHÁCH HÀNG HIỆN CÓ (roleId = 2)
-- Tính từ các đơn DatPhong đã completed + số tiền thực trả PAID
-- ============================================================================
INSERT IGNORE INTO `ThanhVienVip` (
  `ma_nguoi_dung`,
  `hang_vip_id`,
  `tong_chi_tieu_xet_hang`,
  `tong_chi_tieu_tich_luy`,
  `tong_don_hoan_thanh`,
  `ngay_dat_hang`,
  `ngay_het_han`,
  `trang_thai`,
  `ghi_chu`
)
SELECT
  resolved.`user_id`,
  chosen.`id`,
  resolved.`tong_chi_tieu`,
  resolved.`tong_chi_tieu`,
  resolved.`so_don`,
  NOW(),
  CASE
    WHEN chosen.`thoi_han_thang` IS NULL THEN NULL
    ELSE DATE_ADD(NOW(), INTERVAL chosen.`thoi_han_thang` MONTH)
  END,
  'ACTIVE',
  'Khởi tạo hạng VIP từ dữ liệu đơn hoàn thành hiện có'
FROM (
  SELECT
    stats.`user_id`,
    stats.`tong_chi_tieu`,
    stats.`so_don`,
    (
      SELECT hv.`id`
      FROM `HangVip` hv
      WHERE hv.`isDeleted` = 0
        AND hv.`trang_thai` = 'ACTIVE'
        AND hv.`chi_tieu_toi_thieu` <= stats.`tong_chi_tieu`
        AND hv.`so_don_toi_thieu` <= stats.`so_don`
      ORDER BY hv.`thu_tu_cap` DESC
      LIMIT 1
    ) AS `hang_vip_id`
  FROM (
    SELECT
      nd.`id` AS `user_id`,
      COALESCE(SUM(COALESCE(paid.`paid_total`, dp.`tong_tien`, 0.00)), 0.00) AS `tong_chi_tieu`,
      COUNT(dp.`id`) AS `so_don`
    FROM `NguoiDung` nd
    LEFT JOIN `DatPhong` dp
      ON dp.`ma_nguoi_dat` = nd.`id`
     AND dp.`isDeleted` = 0
     AND dp.`trang_thai` = 'completed'
    LEFT JOIN (
      SELECT `dat_phong_id`, SUM(`so_tien`) AS `paid_total`
      FROM `ThanhToan`
      WHERE `isDeleted` = 0 AND `trang_thai` = 'PAID'
      GROUP BY `dat_phong_id`
    ) paid
      ON paid.`dat_phong_id` = dp.`id`
    WHERE nd.`isDeleted` = 0
      AND nd.`roleId` = 2
    GROUP BY nd.`id`
  ) stats
) resolved
JOIN `HangVip` chosen
  ON chosen.`id` = resolved.`hang_vip_id`;

-- Ghi nhật ký INIT ban đầu cho các hồ sơ vừa khởi tạo (chống ghi trùng nếu chạy lại)
INSERT INTO `LichSuHangVip` (
  `ma_nguoi_dung`,
  `hang_vip_cu_id`,
  `hang_vip_moi_id`,
  `loai_thay_doi`,
  `trang_thai_cu`,
  `trang_thai_moi`,
  `chi_tieu_tai_thoi_diem`,
  `so_don_tai_thoi_diem`,
  `ly_do`
)
SELECT
  tv.`ma_nguoi_dung`,
  NULL,
  tv.`hang_vip_id`,
  'INIT',
  NULL,
  tv.`trang_thai`,
  tv.`tong_chi_tieu_xet_hang`,
  tv.`tong_don_hoan_thanh`,
  'Khởi tạo hồ sơ hạng thành viên VIP ban đầu'
FROM `ThanhVienVip` tv
WHERE NOT EXISTS (
  SELECT 1
  FROM `LichSuHangVip` ls
  WHERE ls.`ma_nguoi_dung` = tv.`ma_nguoi_dung`
);

-- ============================================================================
-- BƯỚC 10: SEED MẪU 3 VOUCHER DEMO (Công khai, Độc quyền Vàng+, Tự tặng lên hạng Bạc)
-- ============================================================================
INSERT IGNORE INTO `Voucher` (
  `ma_voucher`,
  `ten_voucher`,
  `mo_ta`,
  `loai_giam_gia`,
  `gia_tri_giam`,
  `giam_toi_da`,
  `don_toi_thieu`,
  `so_luong_phat_hanh`,
  `gioi_han_moi_khach`,
  `kieu_phan_phoi`,
  `doi_tuong_ap_dung`,
  `hang_vip_toi_thieu_id`,
  `pham_vi_ap_dung`,
  `cho_phep_dung_chung_vip`,
  `ngay_bat_dau`,
  `ngay_ket_thuc`,
  `so_ngay_hieu_luc_sau_nhan`,
  `trang_thai`
) VALUES
(
  'STAYLY10',
  'Giảm 10% cho mọi đơn đặt phòng',
  'Voucher công khai áp dụng cho mọi thành viên Stayly với đơn từ 1.000.000đ, giảm tối đa 300.000đ.',
  'PERCENT',
  10.00,
  300000.00,
  1000000.00,
  500,
  2,
  'PUBLIC',
  'ALL_USERS',
  NULL,
  'ALL',
  1,
  NOW(),
  DATE_ADD(NOW(), INTERVAL 1 YEAR),
  NULL,
  'ACTIVE'
),
(
  'VIPGOLD200K',
  'Ưu đãi độc quyền từ hạng Vàng trở lên',
  'Giảm trực tiếp 200.000đ cho thành viên hạng Vàng, Platinum và Diamond với đơn từ 2.000.000đ.',
  'FIXED_AMOUNT',
  200000.00,
  NULL,
  2000000.00,
  200,
  3,
  'PUBLIC',
  'VIP_ONLY',
  (SELECT `id` FROM `HangVip` WHERE `ma_hang` = 'GOLD' LIMIT 1),
  'ALL',
  1,
  NOW(),
  DATE_ADD(NOW(), INTERVAL 1 YEAR),
  NULL,
  'ACTIVE'
),
(
  'UPGRADE_SILVER',
  'Quà chào mừng lên hạng Bạc',
  'Voucher tự động tặng vào ví khi thành viên đạt hạng Bạc, giảm 150.000đ cho đơn từ 1.500.000đ trong 60 ngày.',
  'FIXED_AMOUNT',
  150000.00,
  NULL,
  1500000.00,
  NULL,
  1,
  'AUTO_VIP',
  'SPECIFIC_USERS',
  (SELECT `id` FROM `HangVip` WHERE `ma_hang` = 'SILVER' LIMIT 1),
  'ALL',
  1,
  NOW(),
  DATE_ADD(NOW(), INTERVAL 2 YEAR),
  60,
  'ACTIVE'
);

-- ============================================================================
-- BƯỚC 11: TRUY VẤN KIỂM TRA SAU KHI CHẠY
-- ============================================================================
SELECT `id`, `ma_hang`, `ten_hang`, `thu_tu_cap`, `chi_tieu_toi_thieu`, `so_don_toi_thieu`, `ty_le_giam_gia`, `giam_toi_da_moi_don`, `trang_thai`
FROM `HangVip`
ORDER BY `thu_tu_cap`;

SELECT `id`, `ma_voucher`, `ten_voucher`, `loai_giam_gia`, `gia_tri_giam`, `kieu_phan_phoi`, `doi_tuong_ap_dung`, `hang_vip_toi_thieu_id`, `trang_thai`
FROM `Voucher`;

SELECT COUNT(*) AS `tong_thanh_vien_vip_da_khoi_tao` FROM `ThanhVienVip`;
SELECT COUNT(*) AS `tong_don_da_backfill_tam_tinh` FROM `DatPhong` WHERE `tam_tinh` > 0;
