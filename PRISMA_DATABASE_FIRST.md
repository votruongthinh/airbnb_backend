# Prisma trong dự án Airbnb — Database-first

Tài liệu này giải thích ba phần dễ bị nhầm trong dự án:

- `prisma/schema.prisma`: mô tả cấu trúc CSDL để Prisma hiểu.
- `prisma/migrations/`: lịch sử câu lệnh thay đổi **CSDL thật**.
- `src/modules-system/prisma/generated/prisma/`: mã TypeScript Prisma Client được **sinh tự động** để ứng dụng truy vấn CSDL an toàn kiểu dữ liệu.

Chúng không phải là ba bản sao độc lập của database. Chúng giữ ba vai trò khác nhau trong một luồng làm việc.

```text
MySQL / MariaDB (nguồn cấu trúc hiện tại, trong database-first)
       │
       ├── prisma db pull ───────────────> prisma/schema.prisma
       │                                      │
       │                                      └── prisma generate
       │                                               │
       │                                               └── src/modules-system/prisma/generated/prisma/
       │                                                    (PrismaClient + types + models)
       │
       └── các thay đổi có chủ đích theo thời gian <── prisma/migrations/*/migration.sql
```

## 1. Database-first là gì?

Ở cách làm **database-first**, database là nguồn sự thật về schema. Database có thể đã tồn tại từ trước, do DBA quản lý, hoặc được sửa bằng SQL. Khi cần đồng bộ phần Prisma với database, chạy:

```bash
npx prisma db pull
npx prisma generate
```

- `db pull` (introspection) đọc metadata của database: bảng, cột, khóa chính, khóa ngoại, index, enum... rồi cập nhật `prisma/schema.prisma`.
- `generate` đọc `schema.prisma`, sau đó sinh Prisma Client và các kiểu TypeScript.

Vì thế, trong database-first, không nên xem việc sửa `schema.prisma` là đã sửa database. Nếu cần đổi schema, hãy áp dụng SQL/migration vào database trước (hoặc dùng quy trình migration đã thống nhất), rồi chạy `db pull` và `generate` để Prisma bắt kịp.

> `prisma db pull` chỉ đọc database và cập nhật Prisma schema; nó không tạo hay chạy migration.

## 2. `prisma/schema.prisma`: bản mô tả Prisma đọc được

File [schema.prisma](prisma/schema.prisma) là Prisma Schema Language (PSL), không phải file SQL chạy trực tiếp. Nó nói với Prisma rằng dự án dùng MySQL và database có các model như `NguoiDung`, `Phong`, `DatPhong`, `ThanhToan`, `ThongBao`...

Ví dụ rút gọn:

```prisma
model ThongBao {
  id            Int       @id @default(autoincrement())
  nguoi_dung_id Int
  da_doc        Boolean   @default(false)
  NguoiDung     NguoiDung @relation(fields: [nguoi_dung_id], references: [id])
}
```

Ý nghĩa:

- `model ThongBao` tương ứng bảng `ThongBao`.
- Các trường scalar (`id`, `da_doc`...) tương ứng cột.
- `@id`, `@default`, `@@index` mô tả PK, default và index.
- `NguoiDung` ở cuối là quan hệ Prisma được suy ra từ khóa ngoại `nguoi_dung_id`.
- Các `enum ThanhToan_*` mô tả các enum MySQL của bảng `ThanhToan`.

Đầu file có hai khối cấu hình quan trọng:

```prisma
generator client {
  provider = "prisma-client"
  output   = "../src/modules-system/prisma/generated/prisma"
}

datasource db {
  provider = "mysql"
}
```

- `provider = "mysql"`: Prisma đọc schema theo dialect MySQL. Ứng dụng hiện kết nối qua adapter MariaDB, điều này vẫn phù hợp về phía Prisma Client.
- `output`: thay vì đặt generated client ở vị trí mặc định, dự án chủ động sinh nó vào `src/modules-system/prisma/generated/prisma`. Đây là lý do tồn tại thư mục `generated` trong module.
- URL kết nối không nằm trong schema. Với Prisma 7, nó được lấy từ `DATABASE_URL` trong [prisma.config.ts](prisma.config.ts).

## 3. Vì sao database-first vẫn có `prisma/migrations`?

**Database-first không có nghĩa là không bao giờ dùng migration.** Nó chỉ nói database đang là nguồn sự thật. Migration vẫn rất cần khi nhóm muốn ghi lại và triển khai một thay đổi DDL (Data Definition Language) có kiểm soát giữa development, staging và production.

Mỗi thư mục migration chứa một `migration.sql`: các câu SQL thay đổi cấu trúc database, đôi khi kèm chuyển đổi dữ liệu để thay đổi an toàn. Migration là *nhật ký thay đổi tiến về phía trước*, không phải ảnh chụp toàn bộ cấu trúc hiện tại.

Trong dự án này, [prisma.config.ts](prisma.config.ts) đặt vị trí migration là `prisma/migrations`.

### Migration `20260729_simulated_payments`

File [migration.sql](prisma/migrations/20260729_simulated_payments/migration.sql) sửa bảng `ThanhToan` để chỉ giữ cách thanh toán mô phỏng:

1. Tạm mở enum `gateway` để chấp nhận cả `SEPAY` và `SIMULATED`.
2. Cập nhật những dòng đang `NULL` hoặc `SEPAY` thành `SIMULATED`.
3. Thu enum `gateway` xuống chỉ còn `SIMULATED`.
4. Làm tương tự cho `payment_method`: chuyển `BANK_TRANSFER`/`NULL` thành `SIMULATED`, rồi enum chỉ còn `SIMULATED`.
5. Đổi tên cột `sepay_transaction_id` thành `external_transaction_id`.

Hai bước “mở enum → cập nhật dữ liệu → thu enum” rất có chủ đích: nếu bỏ bước cập nhật dữ liệu, MySQL không thể đổi enum khi vẫn còn giá trị cũ trong các bản ghi.

### Migration `20260805_notifications`

File [migration.sql](prisma/migrations/20260805_notifications/migration.sql):

- tạo bảng `ThongBao`;
- tạo index ghép `ThongBao_user_read_created_idx` trên `(nguoi_dung_id, da_doc, createdAt)` để phục vụ truy vấn danh sách thông báo theo người dùng/trạng thái đọc/thời gian;
- thêm FK `ThongBao_ibfk_1`: `ThongBao.nguoi_dung_id` tham chiếu `NguoiDung.id`.

Sau khi migration này được áp dụng vào database, `db pull` đã phản ánh bảng đó thành `model ThongBao` trong schema. Sau `generate`, thư mục generated có thêm `models/ThongBao.ts` và các type liên quan.

### Điều quan trọng với migrations hiện có

Hai migration chỉ mô tả **hai thay đổi ở hai thời điểm**, không đủ để dựng lại database từ con số 0 nếu các bảng ban đầu (`NguoiDung`, `Phong`, `DatPhong`...) không có migration baseline đi kèm. Thư mục hiện tại cũng không có `migration_lock.toml`.

Suy ra hợp lý rằng migration ở repo này đang là các SQL thay đổi được lưu lại, còn database hiện hữu (hoặc file SQL khởi tạo như `../airbnb.sql`) mới là điểm khởi đầu thực tế. Trước khi dùng `prisma migrate deploy` để dựng môi trường mới, cần kiểm tra và tạo một chiến lược baseline đầy đủ; không nên giả định hai file này có thể khởi tạo toàn bộ schema.

## 4. `generated/prisma/models` là gì? Có phải model database thứ hai không?

Không. Các file trong [generated/prisma](src/modules-system/prisma/generated/prisma) là **output của `prisma generate`** và có dòng cảnh báo `This is code generated by Prisma. Do not edit directly.`

Trong đó:

| Vị trí | Vai trò |
| --- | --- |
| [client.ts](src/modules-system/prisma/generated/prisma/client.ts) | Xuất `PrismaClient`, type của model và API truy vấn. |
| [models.ts](src/modules-system/prisma/generated/prisma/models.ts) | Barrel export cho type của tất cả model. |
| `models/ThanhToan.ts`, `models/ThongBao.ts`, ... | TypeScript types và chữ ký API CRUD/query của từng model: `findMany`, `create`, `update`, filter, aggregate... |
| `enums.ts` | Các enum TypeScript tương ứng enum trong Prisma schema. |
| `commonInputTypes.ts`, `internal/` | Các type nội bộ dùng để kiểm tra kiểu dữ liệu khi viết query. |
| `browser.ts` | Entry phù hợp cho môi trường browser, không phải Prisma Client chạy server. |

Ví dụ, `models/ThongBao.ts` không tạo bảng `ThongBao`; nó chỉ giúp TypeScript hiểu kiểu của `prisma.thongBao.findMany(...)`, `create(...)`, `update(...)`... Khi schema thay đổi và chạy lại `generate`, toàn bộ các file này có thể bị ghi đè. Vì vậy **không chỉnh sửa trực tiếp** thư mục `generated`.

Chuỗi phụ thuộc là:

```text
Database  →  schema.prisma  →  generated Prisma Client/types  →  mã NestJS dùng PrismaService
```

Điều này được thấy rõ trong [prisma.service.ts](src/modules-system/prisma/prisma.service.ts):

```ts
import { PrismaClient } from './generated/prisma/client.js';

export class PrismaService extends PrismaClient { /* ... */ }
```

`PrismaService` là lớp NestJS dùng client đã sinh ra để thực thi query. Nó không định nghĩa model mới.

## 5. Cách các phần khớp với nhau trong dự án

```text
SQL migration (khi có thay đổi có chủ đích)
              │ áp dụng vào
              ▼
       MySQL/MariaDB thật
              │ prisma db pull
              ▼
       prisma/schema.prisma
              │ prisma generate
              ▼
src/modules-system/prisma/generated/prisma
              │ import
              ▼
        PrismaService / NestJS modules
```

Ví dụ với thông báo:

1. Migration tạo bảng `ThongBao` và foreign key trong database.
2. `db pull` tạo/cập nhật `model ThongBao` và relation `NguoiDung.ThongBao` trong `schema.prisma`.
3. `generate` tạo type/API cho `ThongBao` trong `generated/prisma/models/ThongBao.ts`.
4. `PrismaService` có thể dùng `this.thongBao.findMany()`, `create()`, v.v.

## 6. Quy trình khuyến nghị khi tiếp tục database-first

### Khi database bị thay đổi bằng SQL/DBA

```bash
npx prisma db pull
npx prisma generate
```

Sau đó xem diff của `prisma/schema.prisma` và generated client, chạy build/test. Không sửa generated files bằng tay.

### Khi nhóm tự triển khai thay đổi cấu trúc

1. Viết và review migration SQL (bao gồm chuyển dữ liệu nếu cần).
2. Áp dụng nó vào đúng môi trường theo quy trình của nhóm.
3. Chạy `db pull` để schema Prisma phản ánh database sau thay đổi.
4. Chạy `generate`, rồi cập nhật code TypeScript nếu type/query thay đổi.
5. Commit migration SQL, `schema.prisma`, và generated output nếu repo đang theo dõi thư mục generated.

Đừng dùng `db push` tùy tiện trên database chia sẻ/production: nó đồng bộ schema trực tiếp và không tạo lịch sử migration rõ ràng.

### Lệnh npm hiện tại

Trong `package.json` đang có:

```json
"prisma": "npx prisma db pull & npx prisma generate"
```

Ký tự `&` có thể khiến hai lệnh chạy song song tùy shell, làm `generate` có nguy cơ chạy trước khi `db pull` hoàn tất. Khi cần chắc chắn đúng thứ tự, chạy hai lệnh riêng như các ví dụ ở trên; hoặc sau này đổi script sang lệnh tuần tự phù hợp với shell/CI của dự án.

## 7. Tóm tắt ngắn

- **Database**: nơi chứa bảng và dữ liệu thật; trong database-first đây là nguồn sự thật.
- **`schema.prisma`**: bản mô tả database dành cho Prisma, thường lấy lại bằng `db pull`.
- **`migrations/*.sql`**: lịch sử/cách áp dụng các thay đổi cấu trúc database; vẫn hữu ích trong database-first.
- **`generated/prisma/models/*`**: mã TypeScript được sinh từ `schema.prisma`, phục vụ type-safe query; không phải nơi định nghĩa hay chỉnh sửa database.
- **`PrismaService`**: lớp NestJS import generated client để mã ứng dụng dùng database.
