# Báo cáo kiểm toán chuyên sâu: Chatbot AI và gợi ý phòng (Trợ lý Stayly)

- **Ngày kiểm toán:** 25/11/2026
- **Phạm vi:** module `src/modules-api/ai-chat` của Backend và các phần phụ thuộc trực tiếp (RoomService, các helper truy vấn phòng và đặt phòng, BookingsService, VipService, VouchersService, FavoriteService). Phía Flutter chỉ đối chiếu contract.
- **Hình thức:** chỉ kiểm toán. Không sửa code, database, schema Prisma, API hay Flutter. **Không gọi Gemini thật** trong lần kiểm toán này.
- **Quy định đã đọc:** `CLAUDE.md` (gốc workspace), `airbnb_backend/AGENTS.md`, `app_stayly/AGENTS.md`, `app_stayly/CLAUDE.md`.
- **Đường dẫn file:** số dòng trong báo cáo đúng tại thời điểm kiểm toán. Đường dẫn tính từ `airbnb_backend/` nếu không ghi khác.

---

## 1. Tổng quan kiến trúc hiện tại

Chatbot đi theo mô hình **"LLM chỉ trích ý định, server tự trả lời"**:

1. Flutter gửi `POST /api/ai/chat` với tối đa 20 tin `{role, text}`.
2. Server chuẩn hóa tin nhắn, chỉ giữ tin của user, bọc chúng trong thẻ chống chèn lệnh, rồi gọi **Gemini một lần** ở chế độ `responseMimeType: application/json` kèm `responseJsonSchema`.
3. Gemini trả về một JSON gồm `intent` và các trường thông tin. Server kiểm tra từng trường theo kiểu dữ liệu (whitelist).
4. Server tra MySQL qua các service có sẵn (Prisma) rồi **ghép câu trả lời từ mẫu cố định cộng dữ liệu DB**. Chữ do Gemini viết không bao giờ tới người dùng.
5. Response giữ nguyên contract `{reply, rooms}`, được `ResponseSuccessInterceptor` bọc ngoài.

| Hạng mục | Hiện trạng (đã xác minh trong code) |
|---|---|
| SDK | `@google/genai` 3.6.1, client tạo tại `src/modules-api/ai-chat/ai-chat.module.ts:24-28` |
| API key | `GEMINI_API_KEY` trong `.env`, đọc tại `src/common/constant/app.constant.ts:28`. Thiếu key thì client là `null` và chat trả 503 (`ai-chat.service.ts:128-130`) |
| Model | `GEMINI_MODEL`, mặc định `gemini-3.5-flash` (`app.constant.ts:29-30`). Model dự phòng `GEMINI_FALLBACK_MODEL` đọc khi có request (`ai-chat.service.ts:168-172`). Giá trị trong `.env` của máy chạy: **CHƯA XÁC MINH** trong lần này (lần chạy thử trước dùng `gemini-3.5-flash-lite`, dự phòng `gemini-3.1-flash-lite`) |
| Intent | 10 intent (`ai-chat.prompt.ts:134-186`): `tim_phong`, `kiem_tra_phong_trong`, `lich_trong`, `chi_tiet_phong`, `so_sanh_phong`, `chinh_sach`, `du_lieu_ca_nhan`, `hanh_dong`, `chao_hoi`, `ngoai_pham_vi` |
| Trường trích xuất | `chu_de`, `loai_du_lieu`, `trang_thai_don`, `ten_phong`, `phong_so`, `cac_phong`, `cac_phong_so`, `dia_diem`, `dia_diem_khac`, `dia_danh`, `loai_hinh`, `khach`, `nguoi_lon`, `tre_em`, `so_thu_cung`, `phong_ngu`, `phong_tam`, `giuong`, `gia_toi_thieu`, `gia_toi_da`, `ngan_sach_tong`, `so_sao_toi_thieu`, `tien_ich[]`, `sap_xep`, `ngay_nhan`, `ngay_tra`, `thang` |
| Lịch sử hội thoại | Gửi lại toàn bộ tin `user` (tối đa 20). Bỏ tin `model` do client gửi lên. Chèn danh sách phòng server vừa trả vào trước tin cuối (`ai-chat.service.ts:134-152`) |
| Tra phòng | `RoomService.findAllRooms` (chỉ phòng `approved`, chưa xóa mềm, chủ nhà còn hoạt động: `room.service.ts:280-287`, `room-query.utils.ts:54`) |
| Kiểm tra ngày trống | Bộ lọc `DatPhong: none` theo khoảng thời gian giao nhau (`room-query.utils.ts:129-172`). Lịch trống theo tháng: `ai-chat.service.ts:378-442` |
| Xếp hạng | Thứ tự của DB (mới nhất, hoặc `price_asc`/`price_desc`/`rating_desc`). Gợi ý gần đúng xếp theo "khoảng cách" tới điều kiện bị nới. **Chưa có** điểm tổng hợp |
| Tạo câu trả lời | Mẫu trong `ai-chat.prompt.ts`, hàm ghép trong `ai-chat.format.ts` |
| Lỗi | Gặp 429/503 thì chuyển sang model dự phòng một lần. Lỗi khác trả 503 "đang bận". **Không có timeout và không có retry** |
| Giới hạn tần suất | Cửa sổ trượt 20 request / 10 phút / user, lưu trong RAM (`ai-chat.service.ts:683-696`) |
| Trạng thái hội thoại | Chỉ lưu `recentRooms` (danh sách phòng vừa hiển thị) theo user, trong RAM (`ai-chat.service.ts:111`). **Chưa có** lưu điều kiện tìm kiếm |

---

## 2. Danh sách file và trách nhiệm

| File | Số dòng | Trách nhiệm |
|---|---|---|
| `src/modules-api/ai-chat/ai-chat.controller.ts` | 18 | `POST /api/ai/chat`, `@Roles(2)`, lấy `userId` từ JWT qua `@User()` |
| `src/modules-api/ai-chat/dto/chat.dto.ts` | 31 | Kiểm tra request: 1–20 tin, `role` thuộc {user, model}, `text` dài 1–2000 ký tự |
| `src/modules-api/ai-chat/ai-chat.module.ts` | 31 | Import các module Room, Bookings, Vip, Vouchers, Favorite; tạo provider `GEMINI_CLIENT` |
| `src/modules-api/ai-chat/ai-chat.service.ts` | 718 | Điều phối: giới hạn tần suất, gọi Gemini và model dự phòng, rẽ nhánh theo intent, tra DB, nới điều kiện, lịch trống, dữ liệu cá nhân |
| `src/modules-api/ai-chat/ai-chat.format.ts` | 644 | Hàm thuần: chuẩn hóa, bỏ dấu, so khớp, đọc kiểu dữ liệu, ngày tháng, điểm đánh giá, ghép câu trả lời, dựng bộ lọc thuộc tính |
| `src/modules-api/ai-chat/ai-chat.prompt.ts` | 187 | Mẫu câu cố định, chính sách (lấy từ hằng số trong code), `SYSTEM_INSTRUCTION`, `INTENT_SCHEMA` |
| `src/modules-api/ai-chat/ai-chat.service.spec.ts` | 1726 | 97 unit test, dùng Gemini và các service giả lập |
| `src/modules-api/room/room.service.ts` | — | `findAllRooms` (dùng lại, không sửa) |
| `src/common/helpers/room-query/utils/room-query.utils.ts` | — | `buildRoomWhere`: lọc từ khóa, giá, sức chứa, tiện ích, thú cưng, ngày trống |
| `src/common/helpers/booking-query/utils/booking-query.utils.ts` | — | `buildActiveBookingHoldWhere`, hằng số hoàn tiền và tuổi trẻ em |
| `src/modules-api/bookings/bookings.module.ts`, `favorite/favorite.module.ts` | — | Có `exports` service để module AI Chat dùng lại |
| `app_stayly/lib/services/chat_service.dart`, `providers/chat/chat_provider.dart`, `screens/chat/chat_screen.dart` | — | Phía Flutter, contract `{reply, rooms}`, ô nhập giới hạn 500 ký tự |

---

## 3. Sơ đồ luồng hoạt động

```mermaid
flowchart TD
    A[Flutter ChatScreen] -->|POST /api/ai/chat<br/>Bearer JWT, messages ≤20| B[ProtectGuard + RolesGuard<br/>@Roles 2]
    B --> C[ValidationPipe<br/>ChatDto]
    C --> D{Tin cuối là user?}
    D -- Không --> E400[400]
    D -- Có --> F{Có Gemini client?}
    F -- Không --> E503[503 Trợ lý AI đang bận]
    F -- Có --> G[Rate limit 20/10 phút/user<br/>sliding window RAM]
    G -- Vượt --> E429[429]
    G --> H[Lọc tin user · NFC · gộp khoảng trắng · cắt 500<br/>bọc thẻ tin_nhan_nguoi_dung, bỏ &lt; &gt;]
    H --> I{Tin cuối rỗng?}
    I -- Có --> R1[Hỏi lại tiêu chí]
    I -- Không --> J[Chèn danh sách phòng vừa hiển thị<br/>recentRooms theo userId]
    J --> K[Gemini generateContent<br/>JSON schema, 1 lần]
    K -- 429/503 --> K2[Model dự phòng 1 lần]
    K2 -- lỗi --> E503
    K -- lỗi khác --> E503
    K --> L[parseJsonObject + kiểm tra kiểu từng trường]
    K2 --> L
    L --> M{intent}
    M -- chao_hoi / hanh_dong / chinh_sach --> T1[Mẫu câu cố định<br/>chính sách lấy từ hằng số code]
    M -- du_lieu_ca_nhan --> P[Bookings/Vip/Vouchers/Favorite<br/>theo userId từ JWT]
    M -- chi_tiet_phong / so_sanh_phong --> Q[findAllRooms theo tên<br/>+ kiểm tra trống nếu có ngày]
    M -- lich_trong --> LT[findRoomByName + DatPhong.findMany<br/>đơn đang hiệu lực, tính đêm trống]
    M -- tim_phong / kiem_tra_phong_trong --> S[Đọc ngày · khớp địa điểm và loại hình không dấu<br/>dựng bộ lọc · hỏi lại nếu thiếu]
    S --> S1[findAllRooms bộ lọc đầy đủ]
    S1 -- có phòng --> OUT
    S1 -- không có --> S2[Nới từng điều kiện phụ theo độ ưu tiên<br/>rồi nới tất cả]
    S2 -- có --> OUT
    S2 -- không --> S3{Có ngày?}
    S3 -- có --> S4[Tra lại không lọc ngày<br/>có phòng thì báo kín lịch]
    S3 -- không --> S5[Không tìm thấy]
    M -- ngoai_pham_vi / JSON lỗi --> T2[Câu từ chối cố định]
    T1 & P & Q & LT & S4 & S5 & T2 & R1 --> OUT[Ghép câu trả lời từ mẫu + dữ liệu DB<br/>lưu recentRooms nếu có phòng]
    OUT --> Z[ResponseSuccessInterceptor<br/>status, statusCode, data: reply, rooms]
```

---

## 4. Bảng kiểm toán 9 thuật toán

| # | Thuật toán | Trạng thái | Vị trí | Logic thực tế | Độ chính xác và ngoại lệ | Lỗi tiềm ẩn | Cần cải tiến | Hợp quy mô |
|---|---|---|---|---|---|---|---|---|
| 1 | Unicode NFC/NFD, bỏ dấu tiếng Việt | **Đã triển khai đầy đủ** | `ai-chat.format.ts:60-79` | `normalize('NFC')`, gộp `\s+`, trim, cắt 500 ký tự. Bản không dấu: NFD, xóa U+0300–U+036F, `đ/Đ`→`d/D`, viết thường | Đúng với tiếng Việt và với dấu rời (có test `chuẩn hóa tin nhắn`) | Không loại ký tự vô hình (U+200B…). `slice(500)` có thể cắt đôi emoji (cặp surrogate) | Thấp: thêm bước bỏ ký tự vô hình | Phù hợp |
| 2 | Phân loại intent bằng Gemini + JSON schema | **Đã triển khai** | Schema `ai-chat.prompt.ts:134-186`; instruction `:109-132`; gọi `ai-chat.service.ts:167-205`; kiểm tra kiểu `ai-chat.format.ts:107-165` | Bắt buộc trả JSON theo schema. JSON lỗi, mảng, intent lạ thì coi là `ngoai_pham_vi`. Mọi trường được kiểm tra kiểu và whitelist. Chặn các key kế thừa như `toString` bằng `Object.hasOwn` | Lần chạy thật trước (có sự đồng ý của người dùng): 10/10 câu mẫu đúng. Lần kiểm toán này **không chạy lại** | Gửi tối đa 20 tin cũ, nên ý định cũ có thể lẫn vào câu mới. Độ chính xác phụ thuộc model. Model nhẹ có lúc trả 503 | Trung bình: theo dõi trạng thái hội thoại (#7) để giảm phụ thuộc vào lịch sử | Phù hợp |
| 3 | Nới điều kiện và xếp hạng kết quả | **Đã triển khai (phần nới); xếp hạng chưa đầy đủ** | `ai-chat.service.ts:591-653`; độ ưu tiên `ai-chat.format.ts:28-40`; dựng bộ lọc `:524-639` | Không có phòng khớp đủ thì bỏ từng điều kiện phụ theo độ ưu tiên (tiện ích 1 → sao 2 → giường 3 → phòng tắm 4 → phòng ngủ 5 → loại hình 6 → thú cưng 7 → khách 8 → giá 9). Mỗi lần nới lấy 20 phòng, xếp theo `distance` rồi cắt 5. Vẫn không có thì bỏ hết điều kiện phụ. Có ngày thì tra lại không lọc ngày để phân biệt "kín lịch" | Đúng theo test. Luôn giữ địa điểm, tên phòng và ngày | Lần nới tất cả không xếp theo khoảng cách. Một câu hỏi có thể chạy tới khoảng 9 truy vấn; khi có điều kiện sao thì **mỗi lần nới quét toàn bộ phòng khớp** (`:668-673`) | Trung bình: xếp hạng tổng hợp (#8), giới hạn số lần nới | Phù hợp với dữ liệu nhỏ; quét toàn bộ sẽ thành vấn đề khi dữ liệu lớn |
| 4 | Giao khoảng thời gian, đêm trống, gộp dải ngày | **Đã triển khai** | Lọc phòng trống `room-query.utils.ts:129-172`; lịch tháng `ai-chat.service.ts:378-442`; gộp dải `ai-chat.format.ts:380-396`; ghép câu `:398-417` | Đơn còn hiệu lực = `buildActiveBookingHoldWhere` (confirmed, checked_in, pending đã trả tiền hoặc còn hạn giữ chỗ). Giao nhau: `ngay_den < hết tháng 12:00` và `ngay_di > đầu kỳ 14:00`. Đêm bận = các ngày (giờ Việt Nam) từ `ngay_den` đến trước `ngay_di` | Khớp điều kiện với bộ lọc tìm phòng của app. Có test cho tháng hiện tại (tính từ hôm nay), tháng đã qua và gộp dải | Cách quy đổi phụ thuộc giờ lưu của `ngay_den`/`ngay_di`: app gửi `toUtc().toIso8601String()` (`app_stayly/lib/services/booking_service.dart:692`); giờ thực tế trong DB **CHƯA XÁC MINH**. `thang` sai định dạng thì lặng lẽ dùng tháng hiện tại (`ai-chat.service.ts:385-390`) | Thấp | Phù hợp |
| 5 | Giới hạn tần suất cửa sổ trượt | **Đã triển khai** | `ai-chat.service.ts:95-96, 109, 683-696` | Lọc các mốc thời gian trong 10 phút; từ 20 trở lên thì trả 429 | Có test (user khác không bị ảnh hưởng) | Lưu RAM: mất khi khởi động lại, chỉ đúng khi chạy một server. Không dọn key của user đã ngừng dùng. **Không có giới hạn tổng** cho mọi user | Thấp (capstone chạy một server) | Phù hợp |
| 6 | So khớp mờ Levenshtein | **CHƯA triển khai** | Hiện chỉ có `findByUnaccented` (`ai-chat.format.ts:98-105`): so bằng nhau rồi tới chuỗi con hai chiều | Dùng cho địa điểm và loại hình. Tên phòng dùng `contains` của DB rồi chọn phòng trùng tên, không có thì lấy `items[0]` (`ai-chat.service.ts:293-303`) | Gõ sai như "Da Lta" thì không khớp; hiện chỉ trông vào Gemini sửa chính tả | **Có nhiều ứng viên thì chọn cái đầu tiên mà không hỏi lại.** Khớp chuỗi con hai chiều có thể nhầm với tên ngắn. `findRoomByName` có thể lặng lẽ chọn sai phòng | **Cao**: Levenshtein + ngưỡng + hỏi lại khi có nhiều ứng viên | Phù hợp (danh sách địa điểm và loại hình nhỏ) |
| 7 | Trạng thái hội thoại, giữ điều kiện qua lượt | **CHƯA triển khai** (chỉ có `recentRooms`) | `ai-chat.service.ts:111, 139-163` | Việc giữ điều kiện cũ hiện nhờ Gemini đọc lại các tin trước (ngầm định) | Phụ thuộc model. Không có cơ chế xóa điều kiện rõ ràng ("bỏ điều kiện hồ bơi") | Ý cũ lẫn vào câu mới; khó kiểm thử chính xác | **Cao**: lưu điều kiện phía server, ghi đè hoặc xóa theo từng trường | Phù hợp |
| 8 | Điểm Bayes + xếp hạng đa tiêu chí | **CHƯA triển khai** | Điểm trung bình thường `ai-chat.format.ts:214-231`; sắp xếp theo đánh giá của RoomService: trung bình trước, rồi số lượt (`room.service.ts:301-311`) | Phòng chưa có đánh giá: `average` rỗng, tính như 0 khi lọc sao, đứng cuối khi sắp xếp | Phòng 1 đánh giá 5★ đứng trên phòng 50 đánh giá 4,8★ | Lệch thứ hạng khi ít dữ liệu | Trung bình: điểm Bayes **chỉ trong lớp chat** (không sửa sắp xếp của RoomService vì API khác đang dùng) | Phù hợp; số lượt đánh giá thực tế trong DB **CHƯA XÁC MINH** |
| 9 | Phân loại intent bằng luật | **CHƯA triển khai** | Không có | Gemini lỗi (cả model dự phòng) thì trả 503 cho mọi câu, kể cả câu chào | — | Chat không dùng được khi Gemini quá tải (lần chạy thật trước gặp 503 trên **cả hai** model ở 2/10 câu) | **Cao**: luật hẹp cho intent không cần trích thông tin (chào hỏi, chính sách, làm thay, dữ liệu cá nhân) dùng làm đường tắt và dự phòng | Phù hợp |

---

## 5. Bảng lỗi và rủi ro phát hiện được

| ID | Mức | Phát hiện | Vị trí | Hệ quả | Hướng xử lý |
|---|---|---|---|---|---|
| H1 | **HIGH** | Không có chế độ giảm cấp khi Gemini lỗi: mọi câu, kể cả "xin chào" hay câu hỏi chính sách, đều phụ thuộc Gemini | `ai-chat.service.ts:154, 167-205` | Khi cả hai model quá tải (đã gặp thực tế), chatbot trả "đang bận" cho mọi câu | Phân loại bằng luật (#9) trước và sau khi gọi Gemini |
| M1 | MEDIUM | Không có timeout cho Gemini: client tạo không có `httpOptions.timeout`, request không có `abortSignal` | `ai-chat.module.ts:27`, `ai-chat.service.ts:176` | Một lần gọi bị treo giữ request tới khi SDK hoặc mạng ngắt; Flutter đã báo lỗi sau 30 giây nhưng server vẫn chờ | Đặt timeout khoảng 15 giây; quá hạn thì chuyển model dự phòng hoặc dùng luật |
| M2 | MEDIUM | Khớp địa điểm và loại hình chọn ứng viên đầu tiên khi có nhiều ứng viên; khớp chuỗi con hai chiều; không có khoảng cách chỉnh sửa | `ai-chat.format.ts:98-105` | Có thể chọn sai khu vực mà không báo; gõ sai chính tả thì không khớp | Levenshtein + ngưỡng + hỏi lại khi điểm sát nhau (#6) |
| M3 | MEDIUM | `findRoomByName` không có phòng trùng tên chính xác thì lấy phòng đầu tiên chứa chuỗi | `ai-chat.service.ts:293-303` | "Villa" có thể trả chi tiết hoặc so sánh nhầm phòng | Khi nhiều phòng khớp mà không trùng hẳn, liệt kê để người dùng chọn |
| M4 | MEDIUM | Không có trạng thái hội thoại; gửi lại tối đa 20 tin cũ | `ai-chat.service.ts:134-146` | "Bỏ điều kiện hồ bơi", "đổi sang 4 người" phụ thuộc model; ý cũ có thể lẫn vào | Trạng thái điều kiện phía server (#7), chỉ gửi vài tin gần nhất |
| M5 | MEDIUM | Lọc sao quét toàn bộ phòng khớp ở mỗi lần nới (có thể tới khoảng 9 lần) | `ai-chat.service.ts:614-625, 668-673` | Chậm khi dữ liệu lớn | Lấy dữ liệu một lần rồi lọc trong bộ nhớ, hoặc giới hạn số lần nới khi có điều kiện sao |
| M6 | MEDIUM | Xếp hạng theo điểm trung bình thường (ít lượt vẫn đứng đầu); lần nới tất cả không có thứ tự | `room.service.ts:301-311`, `ai-chat.service.ts:620-623` | "Đánh giá tốt nhất" có thể gây hiểu nhầm | Điểm Bayes trong lớp chat (#8) |
| L1 | LOW | `requestLog` và `recentRooms` lưu RAM, không dọn; không giới hạn tổng số lần gọi Gemini của mọi user | `ai-chat.service.ts:109-111, 683-696` | Bộ nhớ tăng dần; nhiều user cùng lúc có thể dùng hết quota | Dọn key quá hạn; thêm giới hạn tổng (tùy chọn) |
| L2 | LOW | Tên phòng do host đặt được đưa vào ngữ cảnh gửi Gemini (đã bỏ `< >`, cắt 200 ký tự) | `ai-chat.format.ts:86-96` | Host có thể đặt tên phòng chứa câu lệnh để làm Gemini phân loại sai. Hệ quả giới hạn: Gemini chỉ trả JSON, server kiểm tra lại, dữ liệu cá nhân luôn theo JWT | Chấp nhận được; có thể chỉ gửi số thứ tự kèm tên đã lọc ký tự |
| L3 | LOW | Kiểm tra trống trong chi tiết phòng chỉ lấy 20 phòng trùng tên rồi tìm theo `id` | `ai-chat.service.ts:315-323` | Hơn 20 phòng chứa cùng chuỗi tên thì có thể báo nhầm "kín lịch" | Lọc thêm theo `id` hoặc tăng giới hạn |
| L4 | LOW | Hoàn tiền chỉ xét 20 đơn đã hủy gần nhất | `ai-chat.service.ts:262-270` | Bỏ sót khoản hoàn cũ | Phân trang hoặc nêu rõ "20 đơn gần nhất" |
| L5 | LOW | Giờ 14:00/12:00 lặp lại ở hai nơi | `ai-chat.prompt.ts:41, 50-51` và `room-query.utils.ts:140-144` | Đổi một chỗ mà quên chỗ kia thì bot nói sai | Dùng chung một hằng số |
| L6 | LOW | `thang` sai định dạng thì dùng tháng hiện tại mà không báo | `ai-chat.service.ts:385-390` | Trả lịch của tháng khác với ý người hỏi | Hỏi lại tháng |
| L7 | LOW | Lỗi không phải BadRequest từ service dữ liệu cá nhân (ví dụ `NotFoundException` của FavoriteService) không được đổi thành câu thân thiện | `ai-chat.service.ts:239-245` | Trả 404 thay vì câu trả lời trong chat | Bắt thêm lỗi trong `personal()` |
| L8 | LOW | Không loại ký tự vô hình khi chuẩn hóa | `ai-chat.format.ts:60-79` | So khớp hụt nếu chuỗi có ký tự vô hình | Bỏ `​-‍﻿` |
| I1 | INFO | Đọc dữ liệu cá nhân có ghi DB (hành vi sẵn có của service, không phải code chat): xem VIP có thể tạo hồ sơ VIP lần đầu; xem voucher đánh dấu voucher quá hạn | `vip.service.ts:208-210`, `vouchers.service.ts:850-859` | Giống hệt khi user mở các màn hình đó trong app | Chấp nhận |
| I2 | INFO | `rooms` trả về là item đầy đủ của `findAllRooms` (kèm `BinhLuan`) | `room.service.ts:289-294` | Giống API công khai `GET /room`, không lộ thêm dữ liệu | — |
| I3 | INFO | Tin nhắn người dùng được gửi tới Google Gemini | Flutter `chat_screen.dart` có dòng chú thích | Người dùng có thể tự gõ thông tin cá nhân | Đã có chú thích |
| I4 | INFO | DTO cho 2000 ký tự, server cắt còn 500, Flutter giới hạn 500 | `chat.dto.ts:13`, `ai-chat.prompt.ts:15` | Không ảnh hưởng | — |
| I5 | INFO | Collation của bảng `Phong`, ảnh hưởng tới việc `contains` có phân biệt dấu hay không | — | **CHƯA XÁC MINH** (không truy vấn DB trong lần kiểm toán) | Kiểm tra `SHOW FULL COLUMNS FROM Phong` |

**Không phát hiện lỗi mức CRITICAL.**

---

## 6. Kết quả kiểm tra bảo mật và độ chính xác

| Câu hỏi | Kết luận | Bằng chứng |
|---|---|---|
| Gemini có thể bịa giá phòng không? | **Không.** Giá luôn lấy từ `room.gia_tien` trong DB; chữ Gemini viết không được dùng | `ai-chat.format.ts:246-279`; test "phạm vi và chống bịa" (7 test) |
| Bot có thể giới thiệu phòng không tồn tại không? | **Không.** Danh sách phòng chỉ đến từ `findAllRooms` (đã duyệt, chưa xóa, chủ nhà hoạt động). Từ khóa người dùng gõ chỉ được nhắc lại trong dòng "Mình tìm theo…", kèm thông báo "Không tìm thấy" | `room.service.ts:280-287`, `ai-chat.service.ts:646-652` |
| Bot có thể báo phòng trống sai không? | **Rủi ro thấp.** Dùng chung điều kiện với bộ lọc của app. Phụ thuộc Gemini đổi ngày đúng; dòng "Mình tìm theo… nhận phòng…" giúp người dùng tự kiểm tra. Còn trường hợp L3 | `room-query.utils.ts:129-172`, `ai-chat.service.ts:573-579` |
| Có kiểm tra ngày nhận và trả hợp lệ không? | **Có:** ngày nhận không ở quá khứ; ngày trả phải sau ngày nhận và ở tương lai; định dạng sai thì báo lỗi; tối thiểu 1 đêm. Chưa giới hạn số đêm tối đa | `ai-chat.service.ts:708-718`, `room-query.utils.ts:129-160`, `ai-chat.format.ts:197-202` |
| Có nguy cơ SQL injection không? | **Không phát hiện.** Không có `$queryRaw`/`$executeRaw` trong ai-chat, RoomService hay room-query (đã tìm). Mọi giá trị đi qua Prisma có tham số hóa, và đã được kiểm tra kiểu trước đó | Tìm `queryRaw` không có kết quả |
| Có nguy cơ chèn lệnh từ mô tả phòng của host không? | **`mo_ta` không bao giờ được gửi cho Gemini.** Chỉ có tên phòng được gửi (rủi ro thấp, L2) | `ai-chat.format.ts:86-96`; test "không gửi dữ liệu DB cho Gemini" |
| Có rò rỉ thông tin giữa các user không? | **Không phát hiện.** `recentRooms` và `requestLog` tách theo `userId`. Dữ liệu cá nhân luôn dùng `userId` từ JWT | `ai-chat.service.ts:140-162, 249-290` |
| Có truy cập được đơn đặt phòng của người khác không? | **Không.** Gemini không chọn được user (`userId` trong JSON bị bỏ qua, có test). Câu "đơn của user id 5" được phân loại `ngoai_pham_vi` (đã xác nhận ở lần chạy thật trước) | Test "đơn đặt phòng của tôi: … bỏ userId do Gemini đưa ra" |
| Có kiểm soát dữ liệu cá nhân và phân quyền không? | **Có:** `@Roles(2)`, dùng lại các service vốn đã lọc theo chủ sở hữu. Dữ liệu cá nhân không gửi cho Gemini | `ai-chat.controller.ts:13-14` |
| Có xử lý Gemini 429, 500, 503 và timeout không? | 429/503: **có** chuyển model dự phòng một lần. 500/400: trả 503 "đang bận" (đúng thiết kế). **Timeout: không có (M1).** Không có retry hay backoff | `ai-chat.service.ts:174-204`, `ai-chat.format.ts:167-179` |
| Có chống gọi Gemini quá nhiều không? | **Có theo từng user:** 20 request / 10 phút, tối đa 2 lần gọi Gemini mỗi request. Không có giới hạn tổng (L1) | `ai-chat.service.ts:683-696` |

---

## 7. Kết quả kiểm thử

| Lệnh | Kết quả | Ghi chú |
|---|---|---|
| `npx jest src/modules-api/ai-chat` | **PASS 97/97** | Chi tiết theo nhóm ở bảng dưới |
| `npx tsc --noEmit -p tsconfig.json` | **PASS** (không có lỗi) | |
| `npx eslint src/modules-api/ai-chat/` | **PASS** (không có lỗi hay cảnh báo) | |
| `flutter test test/chat_test.dart` | **PASS 13/13** | Provider, service (`MockClient`), widget |
| Test e2e `test/phase1-flows.e2e-spec.ts` | **NOT RUN** trong lần kiểm toán | Lần chạy trước: 2 test lỗi **không thuộc AI Chat** (VietQR `.png`/`.svg`; checkout kỳ vọng 400 nhưng nhận 201). App khởi động bình thường với module AI Chat |
| Gọi Gemini thật | **NOT RUN** (chưa được cho phép trong lần này) | Lần chạy trước có sự đồng ý: 10/10 intent đúng, gặp 503 trên cả hai model ở 2 câu |

Kết quả 97 test theo nhóm (tất cả PASS):

| Nhóm | Số test | Nhóm | Số test |
|---|---|---|---|
| chuẩn hóa tin nhắn | 4 | dữ liệu của chính người hỏi | 7 |
| gọi Gemini | 2 | so sánh phòng | 4 |
| trích intent và truy vấn DB | 10 | lịch trống theo tháng | 4 |
| gợi ý phòng gần nhất | 4 | nhiều địa điểm và gần địa danh | 3 |
| tiện ích, phòng tắm, giường, sắp xếp | 5 | thiếu thông tin thì hỏi lại | 5 |
| chào hỏi | 1 | lỗi và giới hạn | 3 |
| câu hỏi nối tiếp (phòng vừa hiển thị) | 3 | model dự phòng (429, RESOURCE_EXHAUSTED, 503, 400, 500) | 6 |
| chi tiết một phòng | 4 | phạm vi và chống bịa | 7 |
| quy định chung | 10 | ChatDto | 6 |
| MEDIUM (ngân sách, trẻ em, thú cưng, số sao, làm thay) | 7 | LOW (ngày quá khứ, năm không rõ) | 2 |

**Khoảng trống của test:**
- Toàn bộ test dùng Gemini giả lập, nên không đo được độ chính xác khi trích thông tin thật.
- Không có test cho timeout (vì chưa có cơ chế timeout).
- Không có test hội thoại nhiều lượt có điều kiện thay đổi (vì chưa có trạng thái hội thoại).

---

## 8. Đánh giá 10 tình huống hội thoại

Cột **"Hiện tại"** mô tả hành vi theo code. Phần Gemini tự hiểu từ lịch sử là **CHƯA XÁC MINH** với model thật. Cột **"Sau cải tiến"** là hành vi mong đợi khi có trạng thái hội thoại (#7).

| # | Câu | Intent và trường trích được | Giữ lại / cập nhật | Truy vấn DB | Hiện tại | Sau cải tiến |
|---|---|---|---|---|---|---|
| 1 | "Tìm phòng ở Đà Lạt dưới 1 triệu." | `tim_phong`, `dia_diem=Đà Lạt`, `gia_toi_da=1000000` | Mới: địa điểm, giá | `ViTri` (khớp địa điểm), `findAllRooms{ten_phong:'Đà Lạt', maxPrice}` | Đúng (có test tương tự) | Như cũ; lưu trạng thái {địa điểm, giá} |
| 2 | "Cho 2 người nhé." | `tim_phong`, `khach=2` | Giữ: Đà Lạt, giá. Mới: khách | `findAllRooms{…, khach:2}` | Gemini phải tự gộp từ tin trước: **CHƯA XÁC MINH** | Trạng thái gộp chắc chắn: {Đà Lạt, ≤1tr, 2 khách} |
| 3 | "Có hồ bơi không?" | `tim_phong`, `tien_ich=[ho_boi]` (hoặc hỏi về phòng đang xem) | Giữ: Đà Lạt, giá, 2 khách. Mới: hồ bơi | `findAllRooms{…, ho_boi:true}`, không có thì nới tiện ích trước | Mơ hồ: lọc danh sách hay hỏi về một phòng? Phụ thuộc model | Mặc định thêm điều kiện hồ bơi vào tìm kiếm; nếu vừa xem chi tiết 1 phòng thì trả lời về phòng đó |
| 4 | "Còn Nha Trang thì sao?" | `tim_phong`, `dia_diem=Nha Trang` | Giữ: giá, khách, hồ bơi. **Đổi**: địa điểm | `ViTri`; Nha Trang không có trong DB thì liệt kê các địa điểm đang có | Có Nha Trang trong `ViTri` không: **CHƯA XÁC MINH**. Việc giữ các điều kiện khác phụ thuộc model | Đổi riêng địa điểm, giữ các điều kiện còn lại |
| 5 | "Tìm phòng rẻ hơn." | `tim_phong`, `gia_toi_da` thấp hơn giá thấp nhất trong danh sách vừa hiển thị | Giữ toàn bộ; cập nhật giá tối đa | `findAllRooms{…, maxPrice: min−1}` | Instruction có hướng dẫn và danh sách phòng có giá, nhưng **phụ thuộc model** tính đúng | Server tự tính `maxPrice = giá thấp nhất vừa hiển thị − 1` khi có `yeu_cau: re_hon` |
| 6 | "Phòng nào được đánh giá tốt nhất?" | `tim_phong`, `sap_xep=danh_gia` | Giữ toàn bộ | `findAllRooms{…, sort:'rating_desc'}` (backend quét toàn bộ để sắp xếp) | Chạy được; nhưng xếp theo trung bình thường (M6) | Xếp theo điểm Bayes; ghi rõ "x,x★ (n lượt)" |
| 7 | "So sánh 3 phòng đầu tiên." | `so_sanh_phong`, `cac_phong_so=[1,2,3]` | Dùng `recentRooms` | `findAllRooms` theo từng tên (3 lần) | Chạy được (có test với 2 phòng; giới hạn 3 phòng). Rủi ro M3 khi tên phòng trùng một phần | Như cũ, cộng thêm "phù hợp nhất" theo điểm |
| 8 | "Phòng này còn trống từ ngày 20 đến ngày 23 không?" | `kiem_tra_phong_trong`, `phong_so=?`, `ngay_nhan`, `ngay_tra` | Cần biết "phòng này" là phòng nào | `findAllRooms{ten_phong, checkIn, checkOut}`; không có thì tra lại không lọc ngày | Có nhiều phòng trong danh sách thì "phòng này" mơ hồ; tháng của "ngày 20" do Gemini tự chọn (instruction: lần gần nhất chưa qua) | Trạng thái lưu "phòng đang xem gần nhất"; mơ hồ thì hỏi lại "phòng số mấy?" |
| 9 | "Tôi muốn đổi sang 4 người." | `tim_phong`, `khach=4` | Giữ phần còn lại; **ghi đè** khách | `findAllRooms{…, khach:4}` | Phụ thuộc model đọc lịch sử | Ghi đè đúng một trường |
| 10 | "Bỏ điều kiện hồ bơi đi." | `tim_phong` + yêu cầu bỏ `tien_ich:ho_boi` | **Xóa** hồ bơi, giữ phần còn lại | `findAllRooms` không có `ho_boi` | **Chưa có cơ chế xóa điều kiện rõ ràng**; Gemini phải tự bỏ qua câu "có hồ bơi" trong lịch sử | Trường mới `bo_dieu_kien[]` trong schema; server xóa khỏi trạng thái |

**Kết luận phần này:** các câu 1, 6, 7 chạy được ngay. Các câu 2–5 và 8–10 đúng hay sai **tùy model** vì chưa có trạng thái hội thoại phía server. Đây là khoảng trống lớn nhất về độ mượt của hội thoại.

---

## 9. Kiến trúc đề xuất sau cải tiến

```mermaid
flowchart TD
    IN[Tin nhắn đã chuẩn hóa] --> RB{Luật hẹp khớp chắc chắn?<br/>chào hỏi · chính sách · làm thay · dữ liệu của tôi}
    RB -- có --> ANS
    RB -- không --> GM[Gemini JSON schema<br/>timeout 15s · dự phòng 429/503/timeout]
    GM -- lỗi --> RB2{Luật dự phòng khớp?}
    RB2 -- có --> ANS
    RB2 -- không --> BUSY[Đang bận]
    GM --> ST[Trạng thái hội thoại theo userId<br/>gộp · ghi đè · xóa điều kiện · đổi chủ đề thì xóa]
    ST --> FZ[Khớp mờ Levenshtein<br/>địa điểm · loại hình · tên phòng<br/>mơ hồ thì hỏi lại]
    FZ --> DB[findAllRooms / DatPhong / service cá nhân]
    DB --> RK[Điểm Bayes trong lớp chat<br/>xếp gợi ý và chọn 'phù hợp nhất']
    RK --> ANS[Ghép câu trả lời theo trọng tâm<br/>trả lời thẳng ý hỏi · tóm tắt · gợi ý câu tiếp]
```

**Những gì giữ nguyên:**
- Gemini chỉ trích JSON; server tự trả lời từ DB.
- Contract `{reply, rooms}`.
- Không đụng tới database, schema Prisma, RoomService hay BookingsService.

---

## 10. Lộ trình triển khai đề xuất

**Đánh giá lại 5 giai đoạn đề xuất trước:**

| Giai đoạn | Giá trị thực tế | Trùng lặp hoặc không cần | Phụ thuộc | Nguy cơ API / Flutter / DB |
|---|---|---|---|---|
| Khớp mờ | Cao với địa điểm gõ sai. Với tên phòng, Gemini đã sửa được một phần (lần chạy thật: "Palce" thành "Palace") | Trùng một phần với khả năng sửa chính tả của Gemini; vẫn cần làm lưới an toàn phía server | Không | Không |
| Phân loại bằng luật | **Cao nhất về độ ổn định** (khi Gemini 503) | Không | Không | Không |
| Điểm Bayes + đa tiêu chí | Trung bình. **Điểm Bayes đáng làm; điểm đa tiêu chí có trọng số thì không bắt buộc** (cần tinh chỉnh, khó giải thích) | Trùng với sắp xếp `rating_desc` của RoomService, nên chỉ áp dụng trong lớp chat | Nên làm sau trạng thái hội thoại để dùng cho "tốt nhất trong các điều kiện hiện tại" | Không (tính trong bộ nhớ) |
| Trạng thái hội thoại | **Cao nhất về độ mượt** (giải quyết các câu 2–5, 8–10) | Thay một phần việc gửi 20 tin cũ cho Gemini | Là nền tảng cho giai đoạn gợi ý câu tiếp | Không (lưu RAM); cần thêm trường `bo_dieu_kien` vào schema của Gemini (không phải schema DB) |
| Trả lời theo trọng tâm + gợi ý câu tiếp | Trung bình đến cao (trải nghiệm) | — | Cần trạng thái hội thoại (để gợi ý đúng ngữ cảnh) và trường `thuoc_tinh_hoi` | Nếu hiện gợi ý thành **nút bấm** thì cần thêm trường `suggestions` (chỉ thêm, không phá contract) và **sửa Flutter**; nếu ghép vào `reply` thì không cần sửa Flutter |

**Thứ tự tối ưu:**

| Bước | Nội dung | Lý do |
|---|---|---|
| 0 | Sửa nhanh: timeout cho Gemini (M1), `findRoomByName` mơ hồ thì hỏi lại (M3), bắt lỗi `personal()` (L7), dùng chung hằng số giờ (L5) | Rủi ro thấp, xử lý các lỗi đã thấy |
| 1 | Phân loại bằng luật (đường tắt + dự phòng) | Độc lập; khắc phục H1 |
| 2 | Khớp mờ Levenshtein + hỏi lại khi mơ hồ | Độc lập; khắc phục M2 |
| 3 | Trạng thái hội thoại (gộp, ghi đè, xóa, đổi chủ đề) + chỉ gửi vài tin gần nhất | Nền tảng cho bước 5; khắc phục M4 |
| 4 | Điểm Bayes trong lớp chat (bỏ phần trọng số đa tiêu chí, hoặc để tùy chọn) | Khắc phục M6; dùng kết quả của bước 3 |
| 5 | Trả lời theo trọng tâm + gợi ý câu tiếp (mặc định ghép vào `reply`) | Phụ thuộc bước 3 và 4 |

---

## 11. Tiêu chí nghiệm thu từng giai đoạn

| Bước | Tiêu chí nghiệm thu |
|---|---|
| 0 | Gemini chạy quá timeout thì chuyển model dự phòng hoặc trả "đang bận" trong khoảng ≤ 20 giây (có test giả lập). Tên phòng khớp nhiều phòng thì bot liệt kê để chọn, không tự chọn. Lỗi 404 từ service cá nhân thành câu trả lời trong chat. Toàn bộ test cũ PASS |
| 1 | Câu "xin chào", "cảm ơn", "hủy trước 5 ngày hoàn bao nhiêu", "voucher của tôi" trả lời được **mà không gọi Gemini**. Khi Gemini lỗi (giả lập 503 cả hai model), các câu thuộc luật vẫn được trả lời. Câu tìm phòng **không bao giờ** bị luật trả lời. Có test cho ≥ 5 câu dễ bị nhận nhầm |
| 2 | "Da Lta" khớp "Đà Lạt"; "Đà" (khớp nhiều nơi) thì hỏi lại "Ý bạn là Đà Lạt hay Đà Nẵng?". Khoảng cách vượt ngưỡng thì báo không có, kèm danh sách địa điểm. Có test cho ngưỡng và trường hợp mơ hồ |
| 3 | 10 tình huống ở mục 8 chạy đúng với Gemini giả lập trả về từng lượt. Hai user khác nhau không thấy trạng thái của nhau. Cuộc trò chuyện mới (1 tin) thì xóa trạng thái. Có test cho gộp, ghi đè, xóa và đổi chủ đề |
| 4 | Phòng 1 đánh giá 5★ xếp sau phòng 50 đánh giá 4,8★. Phòng chưa có đánh giá dùng điểm trung bình hệ thống, không tính là 0 hay ∞. Không sửa RoomService. Có test với dữ liệu thiếu đánh giá |
| 5 | Câu hỏi về một thuộc tính được trả lời thẳng ở câu đầu. Kết quả tìm kiếm có dòng tóm tắt (khoảng giá, rẻ nhất, đánh giá cao nhất) đúng với dữ liệu. Mỗi câu trả lời có tối đa 3 gợi ý phù hợp ngữ cảnh. Nếu chọn nút bấm: Flutter hiển thị chip và bấm vào thì gửi đúng câu hỏi |

---

## 12. Danh sách file dự kiến cần sửa (giai đoạn triển khai)

| Bước | File | Thay đổi |
|---|---|---|
| 0 | `src/modules-api/ai-chat/ai-chat.module.ts` | Thêm `httpOptions.timeout` cho `GoogleGenAI` |
| 0 | `src/modules-api/ai-chat/ai-chat.service.ts` | Xử lý timeout trong `generate`; `findRoomByName` mơ hồ thì hỏi lại; bắt lỗi trong `personal` |
| 0 | `src/modules-api/ai-chat/ai-chat.prompt.ts` (+ có thể `room-query.utils.ts` để dùng chung hằng số giờ) | Dùng chung hằng số giờ nhận/trả. **Việc sửa `room-query.utils.ts` cần xác nhận riêng vì nằm ngoài module AI Chat** |
| 1 | `ai-chat.prompt.ts`, `ai-chat.format.ts`, `ai-chat.service.ts` | Bảng luật trên bản không dấu, hàm `classifyByRules`, gọi trước và sau Gemini |
| 2 | `ai-chat.format.ts`, `ai-chat.service.ts` | Hàm `levenshtein` và `fuzzyMatch` (trả về các ứng viên kèm điểm); xử lý hỏi lại |
| 3 | `ai-chat.service.ts`, `ai-chat.prompt.ts` | Lưu trạng thái điều kiện theo user; trường `bo_dieu_kien` và `yeu_cau` (ví dụ `re_hon`) trong `INTENT_SCHEMA`; gửi ít tin gần nhất |
| 4 | `ai-chat.format.ts` | Hàm `bayesianScore`; dùng khi xếp gợi ý, so sánh, "tốt nhất" |
| 5 | `ai-chat.prompt.ts`, `ai-chat.format.ts`, `ai-chat.service.ts` | Trường `thuoc_tinh_hoi`; câu trả lời theo trọng tâm; tóm tắt; gợi ý câu tiếp |
| 5 (tùy chọn) | `app_stayly/lib/models/chat/chat_message_model.dart`, `app_stayly/lib/screens/chat/chat_screen.dart` | Chỉ khi chọn hiện gợi ý thành nút bấm (trường `suggestions` chỉ thêm, không phá contract) |
| Mọi bước | `src/modules-api/ai-chat/ai-chat.service.spec.ts` | Test cho từng tiêu chí nghiệm thu |

Không bước nào cần sửa database, `schema.prisma`, migration, API endpoint, RoomService hay BookingsService.

---

## 13. Kết luận

1. **Chatbot hiện tại đã hoạt động đúng theo thiết kế chưa?**
   **Đúng với thiết kế "Gemini chỉ trích ý định, server trả lời từ DB"**: 97/97 test PASS, `tsc` và `eslint` sạch, và (ở lần chạy thật trước) 10/10 intent đúng. Không phát hiện lỗi CRITICAL hay rò rỉ dữ liệu. Hai điểm yếu chính là độ ổn định khi Gemini lỗi (H1, M1) và độ mượt khi hội thoại nhiều lượt (M4).

2. **5 thuật toán hiện có đã triển khai đầy đủ chưa?**
   - **Đầy đủ:** #1 (chuẩn hóa), #2 (Gemini + JSON schema), #4 (giao khoảng thời gian, đêm trống, gộp dải), #5 (cửa sổ trượt).
   - **#3 mới đầy đủ ở phần nới điều kiện.** Phần xếp hạng chỉ dừng ở sắp xếp theo khoảng cách (khi nới một điều kiện) và thứ tự của DB; chưa có điểm tổng hợp. Ngoài ra còn các điểm cần cải thiện M5, M6.

3. **4 thuật toán mới có cần triển khai toàn bộ không?**
   **Không bắt buộc.**
   - Nên làm: #9 (luật), #6 (khớp mờ), #7 (trạng thái hội thoại), và **phần điểm Bayes** của #8.
   - **Phần chấm điểm đa tiêu chí có trọng số không cần cho capstone**: khó tinh chỉnh, khó giải thích, ít giá trị khi dữ liệu nhỏ.

4. **Thuật toán nào đem lại giá trị thực tế cao nhất?**
   - **#7 Trạng thái hội thoại**: độ mượt, giải quyết 7/10 tình huống đang phụ thuộc model.
   - **#9 Phân loại bằng luật**: độ ổn định khi Gemini 503, vốn đã gặp thực tế.

5. **Có cần thay đổi kiến trúc hiện tại không?**
   **Không cần thay đổi nền tảng.** Chỉ bổ sung các lớp: luật trước và sau Gemini, trạng thái hội thoại, khớp mờ, điểm Bayes. Tất cả nằm trong module AI Chat.

6. **Có triển khai được mà không sửa database và Flutter không?**
   **Có.** Toàn bộ bước 0–5 không cần sửa database. Flutter chỉ cần sửa nếu chọn hiện gợi ý thành nút bấm (tùy chọn). Riêng việc dùng chung hằng số giờ với `room-query.utils.ts` nằm ngoài module, cần xác nhận riêng hoặc bỏ qua.

7. **Lộ trình tối ưu cho đồ án capstone:**
   **Bước 0** (sửa nhanh: timeout, hỏi lại khi tên phòng mơ hồ) → **Bước 1** (luật) → **Bước 3** (trạng thái hội thoại) → **Bước 2** (khớp mờ) → **Bước 4** (điểm Bayes) → **Bước 5** (trả lời theo trọng tâm + gợi ý, ghép vào `reply`).
   - Nếu thời gian hạn chế: **làm bước 0, 1, 3** là đủ để chatbot ổn định và hội thoại mượt.
   - Bước 2, 4, 5 là phần nâng cao để trình bày thuật toán.
