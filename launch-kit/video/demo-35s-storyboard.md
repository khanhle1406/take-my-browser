# Kịch Bản Quay Video Demo 35 Giây ("Before vs After") — `take-my-browser`

Mục tiêu: Video chạy tốt trên **X (Twitter)**, **Reddit**, **Product Hunt**, **YouTube Shorts** và xuất bản nhẹ **GIF** gắn thẳng lên đầu `README.md`. **90% người xem lướt feed ở chế độ tắt tiếng (muted)** nên toàn bộ câu chuyện phải hiểu được 100% qua hình ảnh + chữ chú thích lớn trên màn hình.

---

## 1. Setup Màn Hình Trước Khi Bấm Quay (Quan trọng!)

- **Độ phân giải quay:** `1920 × 1080` (16:9), `60 fps` (CleanShot X / Screen Studio / OBS).
- **Zoom UI vừa đủ đọc trên điện thoại:** Cửa sổ terminal đặt font size `16–18px`, Chrome đặt zoom `110%–125%`.
- **Dọn sạch trình duyệt trước khi quay:**
  - Mở sẵn 2 tab cá nhân bình thường (ví dụ: Google Docs / GitHub repo) để thấy rõ tab cá nhân **không hề bị động chạm**.
  - Đăng nhập sẵn 1 trang web có trạng thái thực (ví dụ: GitHub dashboard, Vercel dashboard, hoặc app local đang có data).
- **Hai cửa sổ đặt cạnh nhau (Split-screen 50/50):**
  - Bên trái: Terminal chạy **Claude Code** hoặc **Antigravity / Cursor**.
  - Bên phải: Cửa sổ **Chrome thật** của bạn (lộ rõ thanh Tab Bar ở trên cùng để thấy Chrome Tab Group màu xanh xuất hiện).

---

## 2. Phân Cảnh Chi Tiết (Tổng 35 giây)

### Cảnh 1 — Hook Nỗi Đau ("BEFORE" Playwright, 0:00 – 0:07)
- **Hình ảnh:**
  - Nửa trên/trái phát nhanh 2x cảnh **Playwright MCP** truyền thống: mở ra cửa sổ Chromium trắng tinh -> đụng màn hình *"Sign in to continue"* -> console terminal đổ ra hàng nghìn dòng DOM / text rác + tốn `5–6` lượt tool call liên tiếp.
- **Chữ overlay lớn trên màn hình (nền tối chữ trắng, viền rõ):**
  ```text
  Before: Playwright MCP
  ❌ Cold browser — loses all logins
  ❌ Slow turn-by-turn clicks + massive token dumps
  ```

### Cảnh 2 — Chuyển Cảnh "AFTER" (0:07 – 0:11)
- **Hình ảnh:** Chuyển cắt nhanh (`0.3s`) sang layout Split-screen: bên trái agent nhận 1 prompt duy nhất; bên phải là Chrome thật đang mở sẵn các tab cá nhân của bạn.
- **Prompt gõ/dán sẵn trong agent (rõ, ngắn):**
  ```text
  Open Vercel dashboard in a "QA Check" Chrome tab group, inspect the latest deployment table, check console/network errors, save a tight screenshot of the header card, and clean up.
  ```
- **Chữ overlay góc trên:**
  ```text
  After: take-my-browser (MIT)
  Controls your REAL signed-in Chrome
  ```

### Cảnh 3 — Hành Động Thật Trong Chrome (0:11 – 0:23)
- **Hình ảnh (cảnh ăn tiền nhất):**
  - Bên trái chỉ gọi đúng **1 lần `browser_run`** (không polling qua lại nhiều lượt).
  - Bên phải ngay lập tức xuất hiện **Chrome Tab Group màu cyan/xanh có nhãn `"QA Check"`** bên cạnh các tab cá nhân vẫn đứng yên nguyên vẹn.
  - Con trỏ ảo (virtual cursor) lướt gọn đến các nút, click mở, thu gọn bảng dữ liệu và chụp ảnh element chỉ trong `~3.5 giây`.
  - Kết thúc script: tab tạm tự đóng, để lại đúng tab deliverable hoặc dọn sạch, trả về terminal dòng kết quả gọn nhẹ kèm `saved_files` (ảnh chụp element vừa lưu).
- **Chữ overlay nổi bật các điểm chính:**
  - Lúc Tab Group hiện ra (`0:13`): `Named Tab Groups — personal tabs stay untouched`
  - Lúc hoàn thành script (`0:20`): `1 tool call · saved tight element screenshot locally`

### Cảnh 4 — Mở Ảnh Kết Quả + Bảng So Sánh Benchmark (0:23 – 0:30)
- **Hình ảnh:**
  - Hiển thị ảnh element screenshot sắc nét vừa chụp (`0:23–0:26`), rồi lướt qua bảng benchmark trên website `https://take-my-browser.vercel.app` (`0:26–0:30`).
- **Chữ overlay lớn:**
  ```text
  Same Model · Live Chrome (100/100 score)
  ⚡ 3.80x faster browser execution (3.48s vs 13.21s)
  🪙 51.9% fewer input tokens (305k vs 636k)
  📉 75.4% smaller MCP schema (--profile compact)
  ```

### Cảnh 5 — Outro & Lệnh Cài 1 Dòng (0:30 – 0:35)
- **Hình ảnh:** Fade gọn sang card kết thúc sạch (nền tối slate + terminal command).
- **Chữ trên màn hình:**
  ```text
  take-my-browser (100% Open Source · MIT)
  Works with Claude Code · Cursor · Codex · Antigravity · Windsurf

  npx -y take-my-browser install --client claude_code --write --skill

  take-my-browser.vercel.app
  ```

---

## 3. Lệnh `ffmpeg` Xuất File Chuẩn Để Đăng X, Reddit & Gắn Lên README

Sau khi quay xong file gốc (giả sử đặt tên `raw-demo.mov`):

### A. Xuất MP4 1080p siêu nét cho X / Reddit / GitHub Release (<15 MB)
```sh
ffmpeg -y -i raw-demo.mov \
  -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p \
  -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2" \
  -movflags +faststart -an \
  take-my-browser-launch-1080p.mp4
```
*(Nếu video có tiếng thuyết minh, bỏ cờ `-an` và thay bằng `-c:a aac -b:a 128k`.)*

### B. Xuất GIF nhẹ gắn thẳng lên đầu `README.md` (<5 MB, chạy mượt không vỡ chữ)
```sh
ffmpeg -y -i take-my-browser-launch-1080p.mp4 \
  -vf "fps=14,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3" \
  -loop 0 docs/assets/demo-launch.gif
```

> **Mẹo cực hay với GitHub README:** Bạn cũng có thể kéo thả thẳng file `.mp4` (dưới `10 MB` là mượt nhất) vào khung soạn issue/comment trên GitHub hoặc upload làm asset trong **GitHub Release `v4.8.1`** -> GitHub sẽ tạo URL `https://github.com/user-attachments/assets/...` tự động phát video HTML5 ngay trong `README.md` với chất lượng 1080p sắc nét hơn GIF gấp 10 lần!
