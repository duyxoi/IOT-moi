# Trợ lý cây trồng: ra lệnh bằng chữ hoặc giọng nói

Trợ lý trả lời câu hỏi về vườn như trước. Khi bật thêm `CHAT_ACTIONS_ENABLED`, trợ lý còn nhận lệnh điều khiển. Ví dụ: "Tưới thử 3 giây", "Bật tưới tự động mỗi 1 phút, ngưỡng 30%", "Giả lập trời sắp mưa", "Chụp ảnh cây và phân tích".

## Bật tính năng

Thêm vào file `.env` ở thư mục gốc, rồi khởi động lại backend.

```dotenv
CHAT_ENABLED=true
CHAT_ACTIONS_ENABLED=true
CHAT_CLOUD_MODEL=gpt-5.4-nano
CHAT_CLOUD_API_KEY=sk-...
```

Model trong `CHAT_CLOUD_MODEL` phải có trong tài khoản OpenAI và hỗ trợ Structured Outputs.

Trên giao diện có hai chỗ dùng trợ lý:

- Trang **Trợ lý cây trồng** (`/chat`).
- Nút **💬 Trợ lý** ở góc phải dưới của mọi trang khác. Nút này giúp ra lệnh khi đang xem trang Lịch tưới hoặc Phân tích AI.

## Các lệnh hỗ trợ

| Lệnh | Ví dụ | Cách thực hiện | API được gọi |
| --- | --- | --- | --- |
| Bật bơm N giây (1–15) | "Tưới thử 3 giây" | Cần xác nhận | `POST /irrigation/commands` |
| Tắt bơm | "Tắt bơm" | Chạy ngay | `POST /irrigation/commands` |
| Đổi lịch tưới tự động | "Hẹn tưới lúc 6h và 17h30", "Tưới tự động mỗi 1 phút, ngưỡng 30%, tưới 4 giây, nghỉ 30 giây", "Tắt tưới tự động" | Cần xác nhận | `PUT /irrigation/policy` |
| Đổi thời tiết dùng cho lịch | "Giả lập trời sắp mưa", "Giả lập không mưa", "Dùng dự báo thật" | Chạy ngay | `PUT /weather/mode` |
| Chụp ảnh và phân tích | "Chụp ảnh cây và phân tích" | Chạy ngay | `POST /stream/capture-esp32`, dự phòng `POST /stream/capture` |

Khi một thao tác đang chờ xác nhận, bạn có ba cách xử lý:

- Bấm **Xác nhận**.
- Nói hoặc gõ "xác nhận", "đồng ý", "ok" để thực hiện. Câu xác nhận không được gửi lên LLM.
- Nói hoặc gõ "hủy", "thôi" để bỏ qua.

Mỗi đề xuất hết hạn sau 2 phút.

"Hẹn giờ" là lịch có điều kiện. Đến giờ hẹn, hệ thống chỉ tưới khi đất khô dưới ngưỡng, không có dự báo mưa và các kiểm tra an toàn đều đạt. Trợ lý chưa hỗ trợ lệnh tưới một lần vô điều kiện như "tưới sau 5 phút".

## Cơ chế an toàn

1. LLM chỉ phân loại câu nói thành ý định và tham số theo JSON schema. Nó không gọi được API nào.
2. Backend kiểm tra và soạn đề xuất trong [chat_actions.py](../backend/app/modules/chat_actions.py):
   - giới hạn thời lượng và giá trị lịch dùng chung `PolicyRequest` với trang Lịch tưới;
   - mỗi lệnh bơm có sẵn `command_id`, nên bấm lặp không tạo lệnh mới.
3. Trình duyệt gọi đúng API mà các trang Điều khiển, Lịch tưới và Phân tích AI đang dùng. Backend vẫn kiểm tra như khi bấm nút trên các trang đó: thiết bị online, dữ liệu cảm biến còn mới, bơm đang OFF, đã hết thời gian nghỉ.
4. Kết quả thật của thiết bị (ACK, hoàn tất, từ chối) hiển thị ngay dưới thẻ thao tác.

Đặt `CHAT_ACTIONS_ENABLED=false` để quay lại chế độ chỉ đọc. Khi đó lệnh bơm chỉ hiện "xem trước".

## Giọng nói

Giọng nói dùng Web Speech API có sẵn trong trình duyệt, không cần thêm key.

- Bấm **🎤 Nói**, nói một câu tiếng Việt. Câu được gửi khi bạn ngừng nói.
- Bật **🔈 Đọc trả lời** để trợ lý đọc câu trả lời và kết quả thao tác.

Lưu ý khi demo:

- Nhận giọng nói cần Chrome hoặc Edge và có internet.
- Trang phải mở qua `http://localhost` hoặc `https`. Mở bằng `http://<IP LAN>` từ điện thoại thì trình duyệt chặn micro.
- Đọc trả lời cần máy có giọng tiếng Việt. Edge trên Windows có sẵn giọng "HoaiMy". Nếu máy không có, nút đọc bị khóa.

## Kiểm thử

```bash
cd backend && uv run --locked pytest -q tests/test_chat.py
cd frontend && npx playwright test tests/assistant.spec.ts   # cần `npm run dev` đang chạy
```
