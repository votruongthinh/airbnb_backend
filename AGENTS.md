# AGENTS.md — Quy chuẩn Backend Stayly

## 1. Mục đích và phạm vi

File này quy định kiến trúc, quy tắc lập trình và quy trình làm việc dành cho Backend của dự án **Stayly (`airbnb_backend`)**.

- Công nghệ: NestJS 11, TypeScript 5, Prisma 7 và MySQL.
- Áp dụng cho mọi tác vụ phát triển, sửa lỗi, bảo trì và tích hợp API Backend.
- Luôn đọc và tuân thủ file này trước khi chỉnh sửa mã nguồn.
- Sử dụng tiếng Việt có dấu khi giải thích, báo cáo và viết tài liệu.
- Không tự suy diễn nghiệp vụ, cấu trúc database hoặc tự ý thêm, xóa trường dữ liệu.

## 2. Nguyên tắc làm việc

1. **Kiểm tra trước khi code:** Đọc `prisma/schema.prisma`, Controller, Service, DTO và các module liên quan.
2. **Đúng phạm vi:** Chỉ xử lý yêu cầu được giao, không tự ý sửa các module không liên quan.
3. **Đồng bộ kiến trúc:** Ưu tiên cách tổ chức và quy ước đang được sử dụng trong dự án.
4. **Bảo toàn dữ liệu:** Tôn trọng cơ chế Soft Delete, không tự ý xóa cứng dữ liệu.
5. **Không tự cài thư viện:** Chỉ cài thêm npm packages khi thực sự cần thiết và được người dùng đồng ý.
6. **Không suy đoán:** Nếu thiếu thông tin hoặc phát hiện xung đột giữa yêu cầu và cấu trúc hiện tại, phải báo cáo và đề xuất phương án.
7. **Không tự ý triển khai:** Phải trình bày kế hoạch và chờ người dùng xác nhận trước khi chỉnh sửa code.

## 3. Công nghệ và kiến trúc

| Thành phần        | Công nghệ                          |
| ----------------- | ---------------------------------- |
| Framework         | NestJS 11                          |
| Ngôn ngữ          | TypeScript 5                       |
| Database          | MySQL                              |
| ORM               | Prisma Client 7                    |
| Database workflow | Database-First                     |
| Authentication    | JWT                                |
| Validation        | class-validator, class-transformer |
| Upload ảnh        | Multer memoryStorage               |
| Lưu trữ ảnh       | Cloudinary                         |
| Response          | ResponseSuccessInterceptor         |
| API Prefix        | `/api`                             |

### Cấu hình quan trọng

- Prisma Client được sinh tại `src/modules-system/prisma/generated/prisma`.
- JWT được đọc từ Cookie `req.cookies.accessToken` hoặc Header `Authorization: Bearer <token>`.
- Global ValidationPipe sử dụng `transform: true`, `whitelist: true`.
- Global ResponseInterceptor chuẩn hóa response.
- Không hardcode thông tin kết nối database, Cloudinary hoặc JWT Secret.

## 4. Cấu trúc thư mục

```text
airbnb_backend/
├── prisma/
│   └── schema.prisma
│
├── database/
│   └── sql/                       # Tài liệu SQL tùy chọn
│
├── src/
│   ├── main.ts
│   ├── app.module.ts
│   │
│   ├── common/
│   │   ├── constant/
│   │   ├── decorator/
│   │   ├── guard/
│   │   ├── interceptor/
│   │   ├── multer/
│   │   ├── helpers/
│   │   │   ├── booking-query/
│   │   │   ├── host-request-query/
│   │   │   ├── location-query/
│   │   │   ├── room-query/
│   │   │   └── user-query/
│   │   └── types/
│   │
│   ├── modules-system/
│   │   ├── prisma/
│   │   │   └── generated/prisma/
│   │   └── token/
│   │
│   └── modules-api/
│       ├── auth/
│       ├── users/
│       ├── location/
│       ├── room/
│       ├── bookings/
│       ├── comments/
│       ├── host-request/
│       ├── payments/
│       └── notifications/
│
└── AGENTS.md
```

**Lưu ý:**

- Không tạo thư mục `prisma/migrations/`.
- `database/sql/` chỉ dùng để lưu tài liệu và câu lệnh SQL nếu cần, không phải Prisma Migration.
- Không tự ý thay đổi cấu trúc thư mục hiện có khi chưa được phê duyệt.

## 5. Quy tắc Database và Prisma (Database-First)

### 5.1. Nguyên tắc

Dự án sử dụng **Database-First**:

- MySQL là nguồn dữ liệu chính thức.
- Prisma dùng để đồng bộ cấu trúc MySQL và sinh Prisma Client.
- Không sử dụng Prisma Migration dưới mọi hình thức.
- Không tự ý chỉnh sửa `schema.prisma` để thêm bảng hoặc cột khi MySQL chưa được cập nhật.

### 5.2. Khi cần thêm hoặc sửa bảng, cột

Thực hiện theo thứ tự:

1. Kiểm tra cấu trúc database hiện tại.
2. Phân tích bảng, cột, khóa chính, khóa ngoại và quan hệ liên quan.
3. Đề xuất câu lệnh SQL.
4. Chờ người dùng xác nhận.
5. Thực hiện SQL trực tiếp trên MySQL bằng MySQL Workbench, DBeaver hoặc công cụ tương đương.
6. Chạy lệnh đồng bộ Prisma:

```bash
npm run prisma
```

Lệnh trên thực hiện:

```bash
npx prisma db pull
npx prisma generate
```

7. Kiểm tra lại `prisma/schema.prisma`.
8. Cập nhật DTO, Service, Controller và các thành phần liên quan.

### 5.3. Quy tắc sử dụng Prisma

- Luôn kiểm tra tên bảng, tên cột và kiểu dữ liệu thực tế.
- Tôn trọng tên cột hiện có, bao gồm chữ hoa, chữ thường và dấu gạch dưới.
- Kiểm tra chính xác quan hệ giữa các Model.
- Không tự ý thêm, xóa hoặc đổi tên Field.
- Không sử dụng Prisma Migration.

### 5.4. Các lệnh được phép

```bash
# Đồng bộ cấu trúc MySQL
npx prisma db pull

# Sinh Prisma Client
npx prisma generate

# Chạy quy trình đồng bộ của dự án
npm run prisma
```

### 5.5. Các lệnh nghiêm cấm

```bash
npx prisma migrate dev
npx prisma migrate deploy
npx prisma migrate reset
npx prisma migrate resolve
```

Không tạo hoặc quản lý thư mục `prisma/migrations/`.

## 6. Authentication và phân quyền

Hệ thống sử dụng Global Guards được đăng ký trong `app.module.ts`.

### 6.1. Phân quyền

| Role ID | Vai trò | Quyền hạn                                                      |
| ------- | ------- | -------------------------------------------------------------- |
| 1       | ADMIN   | Quản trị hệ thống, quản lý địa điểm, duyệt phòng, quản lý Host |
| 2       | USER    | Xem phòng, đặt phòng, bình luận, gửi yêu cầu làm Host          |
| 3       | HOST    | Tạo phòng, quản lý phòng của mình, quản lý lịch đặt            |

### 6.2. Quy tắc sử dụng Guard và Decorator

- `ProtectGuard`: Kiểm tra JWT và gán thông tin người dùng vào `req.user`.
- `RolesGuard`: Kiểm tra quyền theo `roleId`.
- `@Public()`: Cho phép truy cập không cần đăng nhập.
- `@Roles(...)`: Giới hạn quyền truy cập.
- `@User()`: Lấy thông tin người dùng đang đăng nhập.

Ví dụ:

```typescript
@Get()
@Public()
findAll() {
  return this.roomService.findAll();
}

@Post()
@Roles(3)
create(
  @Body() body: RoomDto,
  @User() user: AuthUser,
) {
  return this.roomService.create(body, user);
}
```

**Bắt buộc:**

- Không lấy `userId` từ Body để xác định người đang đăng nhập.
- Sử dụng `user.userId` và `user.roleId` từ `@User()`.
- Các thao tác nhạy cảm phải kiểm tra quyền sở hữu tài nguyên.
- API Admin và Host phải có kiểm tra phân quyền phù hợp.

## 7. Quy tắc Controller và Service

### 7.1. Controller

Controller chỉ chịu trách nhiệm:

- Khai báo API và HTTP Method.
- Nhận dữ liệu từ `Param`, `Query`, `Body`.
- Sử dụng DTO và Pipes để kiểm tra dữ liệu.
- Áp dụng Decorator phân quyền.
- Nhận file upload và gọi Service tương ứng.
- Trả kết quả từ Service.

Không viết nghiệp vụ hoặc truy vấn Prisma trực tiếp trong Controller.

### 7.2. Service

Service chịu trách nhiệm:

- Xử lý toàn bộ nghiệp vụ.
- Inject `PrismaService` qua Constructor.
- Kiểm tra dữ liệu tồn tại trước khi thao tác.
- Kiểm tra quyền sở hữu và điều kiện nghiệp vụ.
- Xử lý quan hệ giữa các bảng.
- Sử dụng Prisma Transaction khi một nghiệp vụ cần nhiều thao tác database phải đảm bảo tính nhất quán.
- Xử lý Soft Delete.
- Xử lý upload và xóa ảnh Cloudinary khi cần thiết.

### 7.3. Xử lý lỗi

Sử dụng Exception phù hợp:

| Exception                      | Trường hợp                           |
| ------------------------------ | ------------------------------------ |
| `BadRequestException`          | Dữ liệu không hợp lệ                 |
| `NotFoundException`            | Không tìm thấy dữ liệu               |
| `UnauthorizedException`        | Chưa đăng nhập hoặc JWT không hợp lệ |
| `ForbiddenException`           | Không đủ quyền                       |
| `InternalServerErrorException` | Lỗi hệ thống hoặc dịch vụ bên ngoài  |

Thông báo lỗi phải viết bằng tiếng Việt có dấu, rõ ràng và dễ hiểu.

## 8. Quy tắc DTO và Validation

### 8.1. Create DTO

Sử dụng `class-validator` để kiểm tra dữ liệu:

```typescript
@IsString()
@IsNotEmpty()
tenPhong: string;
```

Với dữ liệu `multipart/form-data`:

- Số: sử dụng `@Type(() => Number)`.
- Boolean: sử dụng `@Transform`.
- Chuỗi: kiểm tra bằng `@IsString()` và các validator phù hợp.

Ví dụ:

```typescript
@IsOptional()
@Type(() => Number)
@IsInt()
khach?: number;

@IsOptional()
@Transform(({ value }) => value === true || value === 'true')
@IsBoolean()
wifi?: boolean;
```

### 8.2. Update DTO

Sử dụng `PartialType`:

```typescript
export class UpdateRoomDto extends PartialType(RoomDto) {}
```

Không tự ý cho phép cập nhật các trường nhạy cảm hoặc trường hệ thống.

### 8.3. Query DTO

- Có DTO riêng cho phân trang và lọc dữ liệu.
- Kiểm tra kiểu dữ liệu và giá trị đầu vào.
- Tận dụng Query Helpers trong `src/common/helpers/`.
- Không đưa logic xây dựng query phức tạp vào Controller.

## 9. Quy tắc phân trang và truy vấn

Mặc định:

- `page = 1`
- `pageSize = 5` hoặc `10`, tùy API hiện có.
- `skip = (page - 1) * pageSize`
- `take = pageSize`

Response phân trang:

```typescript
return {
  message: 'Lấy danh sách thành công',
  totalItem,
  totalPage: Math.ceil(totalItem / pageSize),
  page,
  pageSize,
  items,
};
```

Khi truy vấn các bảng có Soft Delete, bắt buộc kiểm tra:

```typescript
where: {
  isDeleted: false,
}
```

Chỉ áp dụng điều kiện này cho các Model thực tế có trường `isDeleted`.

Không tự ý thay đổi cấu trúc response của API đang được Frontend sử dụng.

## 10. Soft Delete và quản lý dữ liệu

- Ưu tiên Soft Delete đối với các bảng nghiệp vụ có hỗ trợ.
- Khi xóa mềm, cập nhật `isDeleted`, `deletedAt`, `deletedBy` theo cấu trúc thực tế.
- Khi lấy danh sách, loại bỏ dữ liệu đã xóa mềm.
- Khi cập nhật hoặc xóa, phải kiểm tra bản ghi tồn tại.
- Không sử dụng `prisma.model.delete()` nếu chưa được xác nhận nghiệp vụ cho phép Hard Delete.
- Không xóa dữ liệu liên quan khi chưa kiểm tra khóa ngoại và ảnh hưởng đến các bảng khác.

## 11. Upload và quản lý hình ảnh

Dự án sử dụng:

- Multer `memoryStorage`.
- Cloudinary SDK.
- Cấu hình upload tại `src/common/multer/`.

Quy tắc:

1. Kiểm tra file đầu vào.
2. Kiểm tra định dạng và dung lượng ảnh.
3. Upload ảnh lên Cloudinary.
4. Lưu URL ảnh vào database.
5. Liên kết ảnh với bản ghi nghiệp vụ theo đúng quan hệ trong database.
6. Khi thay thế ảnh, cập nhật database thành công trước khi xóa ảnh cũ.
7. Khi xóa ảnh, kiểm tra các bản ghi đang tham chiếu ảnh đó.
8. Không xóa ảnh Cloudinary nếu ảnh vẫn đang được sử dụng ở nơi khác.

Không tự ý thay đổi cấu trúc bảng hình ảnh hoặc quan hệ khóa ngoại khi chưa kiểm tra database.

## 12. Response và Interceptor

Response thành công được chuẩn hóa bởi `ResponseSuccessInterceptor`:

```json
{
  "status": "success",
  "statusCode": 200,
  "data": {
    "message": "Thành công"
  }
}
```

Quy tắc:

- Service trả về dữ liệu cần thiết.
- Không tự bọc response thêm một lần nếu Interceptor đã xử lý.
- Giữ tương thích với cấu trúc response hiện tại của Frontend.
- Chỉ sử dụng `@RawResponse()` khi thực sự cần bỏ qua Interceptor.

## 13. Quy trình thực hiện Task

Mọi tác vụ Backend phải tuân thủ 6 bước:

### Bước 1 — Analyze

- Đọc `schema.prisma`.
- Kiểm tra database nếu cần.
- Đọc Controller, Service, DTO và module liên quan.
- Xác định các API và bảng bị ảnh hưởng.

### Bước 2 — Propose

Trình bày:

- Vấn đề hiện tại.
- Nguyên nhân.
- Các file cần sửa.
- Bảng và quan hệ database liên quan.
- API cần thêm hoặc cập nhật.
- Phương án triển khai.

### Bước 3 — Approval

Chờ người dùng xác nhận kế hoạch.

Không tự ý sửa code hoặc thay đổi database trước khi được xác nhận.

### Bước 4 — Implement

- Chỉ sửa các file đã được thống nhất.
- Giữ nguyên kiến trúc dự án.
- Không refactor lan man.
- Không tự ý cài thư viện.

### Bước 5 — Verify

Kiểm tra:

```bash
npx tsc --noEmit
```

Đồng thời:

- Kiểm tra lỗi TypeScript.
- Kiểm tra import và dependency.
- Kiểm tra API và quyền truy cập.
- Kiểm tra dữ liệu trả về.
- Kiểm tra các trường hợp lỗi và dữ liệu biên.

Chỉ chạy các lệnh phù hợp với cấu hình thực tế của dự án.

### Bước 6 — Report

Báo cáo:

- Các file đã tạo hoặc chỉnh sửa.
- Chức năng đã hoàn thành.
- API đã thêm hoặc thay đổi.
- Database có thay đổi hay không.
- Kết quả kiểm tra.
- Hướng dẫn kiểm thử bằng Postman hoặc Frontend.

## 14. Các hành vi nghiêm cấm

- Không sử dụng Prisma Migration dưới mọi hình thức.
- Không chạy `prisma migrate dev`, `migrate deploy`, `migrate reset` hoặc `migrate resolve`.
- Không tự ý sửa `schema.prisma` khi chưa cập nhật MySQL.
- Không tự ý xóa bảng, xóa cột hoặc thay đổi kiểu dữ liệu gây mất dữ liệu.
- Không tự ý chạy `DROP TABLE`, `TRUNCATE`, `DELETE` hoặc SQL phá hủy dữ liệu.
- Không hardcode Database URL, JWT Secret hoặc Cloudinary Secret.
- Không bỏ qua kiểm tra JWT, Role và quyền sở hữu dữ liệu.
- Không truy vấn Prisma trực tiếp trong Controller.
- Không bỏ qua điều kiện Soft Delete ở các Model có hỗ trợ.
- Không xóa cứng dữ liệu nghiệp vụ khi chưa được cho phép.
- Không tự ý cài npm packages hoặc thay đổi kiến trúc.
- Không sửa các module ngoài phạm vi task.

## 15. Nguyên tắc báo cáo cuối cùng

Mọi phản hồi sau khi thực hiện task phải:

1. Sử dụng tiếng Việt.
2. Nêu rõ đã kiểm tra những gì.
3. Liệt kê chính xác file đã thay đổi.
4. Nêu rõ API và database bị ảnh hưởng.
5. Báo cáo kết quả kiểm tra thực tế.
6. Nêu những phần chưa hoàn thành hoặc cần người dùng xác nhận.

**Nguyên tắc quan trọng nhất:** Đọc code và kiểm tra database trước khi triển khai; không suy đoán, không tự ý mở rộng phạm vi và luôn bảo toàn dữ liệu hiện có.
