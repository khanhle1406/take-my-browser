# Tầm Nhìn & Định Hướng Lâu Dài — `take-my-browser`

> **Mục tiêu tối thượng (North Star):**
> Biến `take-my-browser` thành dự án **browser-use số 1**, vượt xa mọi giải pháp hiện có — đạt **tốc độ làm việc nhanh ngang con người tự tay thực hiện**, đồng thời **thao tác trên website chính xác và hiệu quả hơn con người**.

---

## 5 Trụ Cột Phát Triển Dài Hạn

### 1. Tốc Độ Ngang Người Thật (Human-Speed Execution)
- Duy trì độ trễ phản hồi cục bộ mỗi lần gọi tool dưới **`50ms`** (không tính thời gian website tự tải/phản hồi), khởi động nhẹ, không tốn thời gian bật trình duyệt phụ.
- Loại bỏ polling thừa bằng kiến trúc event-driven (`Page.loadEventFired`, `Network.*`, CDP pipelining).
- Gom nhiều bước, vòng lặp phân trang/modal, tải dữ liệu song song nhiều tab vào một lần gọi duy nhất (`browser_run`, `browser_batch`) để triệt tiêu độ trễ vòng lặp suy nghĩ của LLM.

### 2. Độ Chính Xác & Hiệu Quả Vượt Con Người (Superhuman Accuracy & Efficiency)
- Hiểu trang web qua **Accessibility Tree** nén thông minh (`compact` / `interactive` / structural `diff`) thay vì dump HTML thô hay chụp ảnh liên tục, giúp giảm mạnh lượng token và nhiễu ngữ cảnh.
- Xử lý trọn vẹn các ca web khó mà agent thường trượt: Shadow DOM (open/lồng nhau), cross-origin iframe (OOPIF), bàn phím autocomplete (`keyEvents`), auto-wait trước overlay/nút disabled, Visibility Guard chống treo tab nền, đọc API response body (`dev.responseBody`), và truy vết component/source framework (`React Fiber` / `Vue` / `Svelte`).

### 3. Mọi Trình Duyệt & Mọi Coding Agent (Universal Browser & Agent Reach)
- Một chuẩn giao tiếp thống nhất cho **bất kỳ coding agent nào** (Codex CLI, Claude Code, Antigravity, Cursor, Windsurf, Copilot, Command Code, OpenCode, v.v.).
- Vận hành xuyên suốt trên **mọi trình duyệt phổ biến** với triết lý không phụ thuộc nặng:
  - Họ **Chromium** (`Chrome`, `Edge`, `Brave`, `Arc`, `Opera`, `Vivaldi`, `Comet`, `Dia`) qua Extension hoặc Direct CDP (`--autoConnect`).
  - Họ **Gecko** (`Firefox`, `Zen`, `Floorp`) qua W3C WebDriver BiDi hoặc Add-on.
  - **Apple Safari** trên macOS qua `/usr/bin/safaridriver`.

### 4. Không Làm Phiền & An Toàn Mặc Định (Zero-Friction & Safe-by-Default)
- Dùng trực tiếp trình duyệt thật của người dùng (giữ nguyên cookie, phiên đăng nhập sẵn có) nhưng **cô lập hoàn toàn** tab tác vụ vào Tab Group riêng, không bao giờ cướp focus khỏi tab người dùng đang làm việc.
- Bảo vệ bằng tường lửa CDP mặc định (chặn truy cập cookie/storage chéo site khi chưa cấp phép) và bộ lọc URL nội bộ trình duyệt.
- Tôn trọng ranh giới người dùng ở bước đăng nhập, 2FA, CAPTCHA (`handoff` để người dùng tự thao tác thay vì cố vượt qua).

### 5. Kiểm Chứng Khách Quan Bằng Dữ Liệu Thực (Benchmark-Driven #1 Bar)
- Mọi phiên bản nâng cấp lớn phải được đo kiểm minh bạch qua **Competitive Benchmark Arena (`0–100`)** ([BENCHMARK_VISION_FRONTIER.md](BENCHMARK_VISION_FRONTIER.md)) gồm cả tầng Engine (không LLM) và tầng Live LLM vô trùng đối đầu cùng model với các đối thủ hàng đầu.
- Chỉ giữ và chuẩn hóa những cải tiến thực sự chứng minh được lợi thế về **độ chính xác, tốc độ wall-clock, chi phí token, và độ ổn định**.

---

*Ghi chú: Lộ trình kỹ thuật chi tiết sau `v5.0.0` (như điều phối hành động song song/tiên đoán ở cấp độ tốc độ người thật) sẽ được thiết kế theo từng chặng dựa trên dữ liệu đo thực tế.*
