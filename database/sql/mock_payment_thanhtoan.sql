-- Database-First SQL cho chức năng Thanh toán giả lập (Mock Payment) - Stayly
-- Database: Airbnb (MySQL 8.x, Port: 3307)

-- 1. Chuẩn hóa dữ liệu test MoMo / SePay cũ trước khi thu hẹp ENUM
-- (Đặt result_message trước vì MySQL đánh giá SET từ trái sang phải; thêm id > 0 để tránh lỗi Safe Update Mode)
UPDATE `ThanhToan`
SET
  `result_message` = CASE
    WHEN `phuong_thuc` IN ('MOMO', 'SEPAY') AND `trang_thai` = 'PENDING'
      THEN 'Đã hủy khi chuyển hệ thống sang thanh toán giả lập'
    ELSE `result_message`
  END,
  `trang_thai` = CASE
    WHEN `trang_thai` = 'EXPIRED' THEN 'CANCELLED'
    WHEN `phuong_thuc` IN ('MOMO', 'SEPAY') AND `trang_thai` = 'PENDING' THEN 'CANCELLED'
    ELSE COALESCE(`trang_thai`, 'CANCELLED')
  END,
  `phuong_thuc` = 'SIMULATED'
WHERE `id` > 0
  AND (
    `phuong_thuc` IN ('MOMO', 'SEPAY')
    OR `phuong_thuc` IS NULL
    OR `trang_thai` = 'EXPIRED'
    OR `trang_thai` IS NULL
  );

-- 2. Xóa UNIQUE index đặc thù của MoMo không còn dùng
ALTER TABLE `ThanhToan`
  DROP INDEX `uq_thanhtoan_request_id`;

-- 3. Loại bỏ các cột cổng thanh toán bên thứ ba, chuẩn hóa ENUM, đổi result_message -> ghi_chu và thêm index
ALTER TABLE `ThanhToan`
  DROP COLUMN `request_id`,
  DROP COLUMN `transaction_data`,
  DROP COLUMN `bodyPayment`,
  DROP COLUMN `noi_dung_chuyen_khoan`,
  DROP COLUMN `qr_code_url`,
  DROP COLUMN `pay_url`,
  DROP COLUMN `deeplink`,
  DROP COLUMN `result_code`,
  MODIFY COLUMN `phuong_thuc` ENUM('SIMULATED', 'MOCK_WALLET', 'MOCK_BANK', 'MOCK_CARD') NOT NULL DEFAULT 'SIMULATED',
  MODIFY COLUMN `trang_thai` ENUM('PENDING', 'PAID', 'FAILED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
  CHANGE COLUMN `result_message` `ghi_chu` VARCHAR(255) NULL DEFAULT NULL AFTER `trang_thai`,
  ADD INDEX `idx_thanhtoan_booking_status` (`dat_phong_id`, `trang_thai`, `isDeleted`);
