-- Migration nâng cấp bảng ThanhToan tích hợp MoMo Dynamic QR cho Stayly
-- Chạy trên MySQL (Database: Airbnb, Port: 3307) thông qua TablePlus

ALTER TABLE `ThanhToan`
  MODIFY COLUMN `phuong_thuc` ENUM('MOMO', 'SIMULATED', 'SEPAY') NULL DEFAULT 'MOMO',
  ADD COLUMN `order_id` VARCHAR(100) NULL AFTER `phuong_thuc`,
  ADD COLUMN `request_id` VARCHAR(100) NULL AFTER `order_id`,
  ADD COLUMN `trans_id` VARCHAR(100) NULL AFTER `request_id`,
  ADD COLUMN `qr_code_url` TEXT NULL AFTER `noi_dung_chuyen_khoan`,
  ADD COLUMN `pay_url` TEXT NULL AFTER `qr_code_url`,
  ADD COLUMN `deeplink` TEXT NULL AFTER `pay_url`,
  ADD COLUMN `result_code` INT NULL AFTER `deeplink`,
  ADD COLUMN `result_message` VARCHAR(255) NULL AFTER `result_code`,
  ADD UNIQUE INDEX `uq_thanhtoan_order_id` (`order_id`),
  ADD UNIQUE INDEX `uq_thanhtoan_request_id` (`request_id`),
  ADD UNIQUE INDEX `uq_thanhtoan_trans_id` (`trans_id`);
