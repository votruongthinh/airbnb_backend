-- Database-First SQL cho tích hợp VNPay Sandbox (Hosted Payment Page) - Stayly
-- Database: Airbnb (MySQL 8.x)
-- Chạy thủ công bằng MySQL Workbench/DBeaver, sau đó chạy `npm run prisma` (db pull + generate).
-- Không xóa/sửa dữ liệu cũ: chỉ mở rộng ENUM và thêm 2 cột nullable.

-- 0. KIỂM TRA TRƯỚC: xác nhận ENUM hiện tại của phuong_thuc.
--    Kỳ vọng: enum('SIMULATED','MOCK_WALLET','MOCK_BANK','MOCK_CARD','SEPAY_VA').
--    Nếu khác, DỪNG LẠI và báo lại trước khi chạy bước 1 (MODIFY ENUM thiếu giá trị đang dùng sẽ lỗi/hỏng dữ liệu).
SHOW COLUMNS FROM `ThanhToan` LIKE 'phuong_thuc';
SELECT `phuong_thuc`, COUNT(*) AS so_dong FROM `ThanhToan` GROUP BY `phuong_thuc`;

-- 1. Thêm VNPAY vào ENUM phương thức thanh toán (giữ nguyên các giá trị cũ, kể cả SEPAY_VA của giao dịch cũ).
ALTER TABLE `ThanhToan`
  MODIFY COLUMN `phuong_thuc` ENUM('SIMULATED', 'MOCK_WALLET', 'MOCK_BANK', 'MOCK_CARD', 'SEPAY_VA', 'VNPAY') NOT NULL DEFAULT 'SIMULATED';

-- 2. Thêm cột lưu kết quả cổng thanh toán để đối soát:
--    ma_phan_hoi_cong: vnp_ResponseCode (vd. '00' thành công, '24' khách hủy).
--    du_lieu_cong:     payload IPN đã loại bỏ vnp_SecureHash (BankCode, CardType, PayDate, TransactionNo, TransactionStatus...).
ALTER TABLE `ThanhToan`
  ADD COLUMN `ma_phan_hoi_cong` VARCHAR(10) NULL DEFAULT NULL AFTER `ghi_chu`,
  ADD COLUMN `du_lieu_cong` JSON NULL DEFAULT NULL AFTER `ma_phan_hoi_cong`;

-- 3. Kiểm tra lại sau khi chạy.
SHOW COLUMNS FROM `ThanhToan`;
