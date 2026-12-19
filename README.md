# GameLens Translator

Ứng dụng desktop siêu nhẹ cho **Windows 10/11** hỗ trợ dịch lời thoại game theo thời gian thực với độ trễ thấp, sử dụng **Windows Native OCR (`Windows.Media.Ocr`)** chạy qua Persistent Worker và cơ chế dịch luân phiên **Google Translate ↔ Microsoft Azure Translator (Free F0)**.

---

## 1. Tính năng chính

- **Quét chọn vùng thoại (ROI) chuẩn DPI:** Hỗ trợ Windows DPI Scaling (100%, 125%, 150%...) và đa màn hình.
- **Nhận diện chữ siêu nhanh không cold-start:** Dùng worker C# WinRT (`OcrWorker.exe`) chạy ngầm giao tiếp qua binary `stdin/stdout`, không tạo file ảnh tạm ra ổ đĩa.
- **Chống gọi thừa & Cache cục bộ:**
  - *Image Diffing:* Bỏ qua bước OCR khi vùng thoại không thay đổi.
  - *Text Diffing & Normalization:* Chuẩn hóa xuống dòng và bỏ qua nếu câu thoại giống hệt câu vừa dịch.
  - *Local LRU Cache:* Trả kết quả tức thì (`0ms`) khi gặp lại câu đã dịch.
- **Dual-API + Local LLM Translation Router:**
  - **Dịch Local LLM (`Hy-MT2-1.8B-Q4_K_M.gguf` qua `llama-server.exe`):** Hỗ trợ stream từng token trực tiếp lên Overlay, giữ cứng System Prompt và bật **KV-Cache Prompt Caching** (TTFT thực tế ~32ms, tổng câu ~190–250ms trên RTX 4050).
  - Luân phiên **Round-Robin** giữa Google Translate và Azure Translator F0, hoặc ưu tiên Local LLM rồi tự **Auto-Fallback** sang Cloud khi cần.
  - Tự động **Auto-Fallback** sang nguồn còn lại và đặt cooldown 60s nếu gặp lỗi mạng hoặc HTTP 429.
  - Theo dõi quota ký tự Azure theo từng tháng (giới hạn gói F0: `2.000.000` ký tự/tháng).
- **Game Overlay tối ưu trải nghiệm:**
  - Nền đen mờ dễ đọc, tùy chỉnh màu chữ, cỡ chữ và độ mờ nền trong Settings.
  - **Tách riêng phần dịch hiện tại và lịch sử:** Câu mới luôn hiển thị ở khung dưới; câu cũ đẩy lên khung lịch sử phía trên (không bao giờ bị trùng với câu hiện tại).
  - Khung lịch sử mặc định ẩn cho gọn màn hình; bấm phím tắt để hiện và đưa chuột vào khung lịch sử để cuộn/kéo lên xem lại các câu trước.
  - Hỗ trợ **Click-through** để không cản chuột khi chơi game, hiện/ẩn App không cướp focus game.

---

## 2. Yêu cầu hệ thống & Chuẩn bị

- **Hệ điều hành:** Windows 10 (build 19041+) hoặc Windows 11 (64-bit).
- **Chế độ hiển thị game:** Chạy game ở chế độ **Borderless Windowed** hoặc **Windowed** (chế độ Exclusive Fullscreen mặc định của Windows có thể che cửa sổ overlay).
- **Cài gói ngôn ngữ OCR trên Windows (nếu dịch game tiếng Nhật, Trung, Hàn...):**
  1. Mở **Windows Settings → Time & language → Language & region**.
  2. Chọn **Add a language** và cài ngôn ngữ tương ứng của game (ví dụ: *Japanese*, *Chinese (Simplified)*, *Korean*), đảm bảo phần **Optical character recognition (OCR)** đã được tải về.
  3. Trong Settings của GameLens, chọn đúng mã ở mục **Windows OCR Language**.
- *(Nếu tự build từ mã nguồn)* Cần **Node.js 20+** và **.NET 10 SDK** (hoặc chạy bản đã đóng gói trong `release\win-unpacked\`).

---

## 3. Hướng dẫn cài đặt & Chạy ứng dụng

### Cách A: Chạy bản đã đóng gói (Khuyên dùng khi chơi game)
1. Nếu chưa build gói chạy, chạy lệnh:
   ```powershell
   npm install
   npm run pack:win
   ```
2. Mở file thực thi tại `release\win-unpacked\GameLens Translator.exe`.
3. Ứng dụng sẽ hiện biểu tượng ở khay hệ thống (**System Tray**). Nhấp đúp vào icon ở System Tray (hoặc chuột phải → **Cài đặt (Settings)**) để mở giao diện cấu hình.

### Cách B: Chạy chế độ phát triển (Dev)
```powershell
npm install
npm run build:ocr
npm run dev
```
> **Lưu ý:** Nếu chạy từ terminal tích hợp trong VS Code hoặc IDE Electron có đặt sẵn biến môi trường `ELECTRON_RUN_AS_NODE=1`, hãy xóa biến này trước khi chạy Electron:
> ```powershell
> Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
> npm run dev
> ```

---

## 4. Hướng dẫn sử dụng nhanh

1. **Mở Settings** từ icon dưới khay hệ thống (**System Tray**).
2. Chọn **Windows OCR Language** khớp với ngôn ngữ chữ trong game, **Ngôn ngữ nguồn**, và **Ngôn ngữ đích** (mặc định `vi`).
3. *(Tùy chọn - Dịch Local siêu tốc)* Mở mục **Dịch Local LLM (Hy-MT2-1.8B · Streaming + KV-Cache)** trong Settings:
   - Đường dẫn mặc định đã trỏ sẵn tới `C:\Tools\llama\llama-server.exe` và `C:\AI-Models\Hy-MT2-1.8B\Hy-MT2-1.8B-Q4_K_M.gguf`.
   - Chọn chế độ luân phiên API là **Chỉ Local LLM (Hy-MT2-1.8B)** hoặc **Ưu tiên Local LLM → Dự phòng Cloud**, bật **Stream token** và **Prompt Caching (KV)**, rồi bấm **Khởi động Model**.
   - *(Tùy chọn Cloud)* Nhập **Azure Subscription Key** và **Azure Region** (ví dụ `eastasia`, `southeastasia`) nếu muốn dùng chế độ **Round-Robin** hoặc làm dự phòng Cloud. Key được mã hóa cục bộ bằng **Windows DPAPI (`safeStorage`)**.
4. Bấm **`Alt + R`** (hoặc bấm nút **Chọn vùng ROI** trong Settings) → kéo chuột khoanh vùng hộp thoại trong game → nhả chuột để lưu.
5. Bấm **`Alt + L`** nếu muốn kéo di chuyển hoặc kéo góc dưới-phải để đổi kích thước khung Overlay, sau đó bấm **`Alt + L`** lần nữa để khóa lại (click xuyên qua khung).
6. Trong Settings mục **Giao diện khung nội dung dịch**, tùy chỉnh **Màu chữ**, **Cỡ chữ** và **Độ mờ nền đen** theo ý thích.

---

## 5. Bảng phím tắt mặc định

Tất cả phím tắt có thể thay đổi trực tiếp trong mục **Phím tắt toàn cục** của Settings:

| Phím tắt mặc định | Chức năng | Ghi chú |
| :---: | :--- | :--- |
| `Alt + R` | **Chọn vùng cần dịch (ROI)** | Nhấn `Esc` hoặc chuột phải để hủy khi đang chọn. *(Nếu NVIDIA GeForce Experience đang chiếm `Alt+R`, Settings sẽ báo cảnh báo để bạn đổi sang phím khác như `Alt+Shift+R` hoặc `F8`)*. |
| `Alt + T` | **Bật / Tắt việc dịch** | Tạm dừng hoặc bật lại Auto-Watch và luồng dịch. |
| `Alt + Q` | **Dịch ngay 1 lần (Manual)** | Chụp và dịch tức thì vùng ROI hiện tại. |
| `Alt + H` | **Hiện / Ẩn khung Overlay** | Ẩn/hiện hộp dịch nhanh mà không làm mất focus game. |
| `Alt + U` | **Hiện / Ẩn lịch sử dịch phía trên** | Bung khung các câu đã dịch trước đó; di chuột vào khung lịch sử để kéo/cuộn lên xem lại. |
| `Alt + L` | **Khóa / Mở khóa vị trí khung** | Mở khóa để kéo thả vị trí và resize khung dịch, khóa lại để click-through. |

---

## 6. Các lệnh dành cho lập trình viên

| Lệnh | Mô tả |
| :--- | :--- |
| `npm run typecheck` | Kiểm tra TypeScript strict cho cả Node/Main và Web/Renderer |
| `npm test` | Chạy unit tests & integration test `OcrWorker.exe` bằng Vitest |
| `npm run build:ocr` | Biên dịch C# WinRT OCR Worker ra `resources/bin/OcrWorker.exe` |
| `npm run build` | Build OCR Worker + `electron-vite build` |
| `npm run pack:win` | Đóng gói thư mục chạy Windows vào `release/win-unpacked` |

---

## 7. Xử lý sự cố thường gặp

- **Không đăng ký được phím tắt (ví dụ `Alt + R`):** Một phần mềm khác (như NVIDIA Overlay, Unikey, Discord...) đang giữ phím tắt đó. Vào **Settings → Phím tắt toàn cục**, đổi sang tổ hợp khác rồi bấm **Áp dụng phím tắt**.
- **OCR không đọc được tiếng Nhật / Trung / Hàn:** Kiểm tra lại trong Windows Settings xem máy đã tải gói OCR của ngôn ngữ đó chưa, sau đó chọn lại trong **Windows OCR Language**.
- **Overlay không hiện lên trên game:** Đảm bảo game đang chạy ở **Borderless Windowed** (Không viền) thay vì **Fullscreen** độc quyền.
