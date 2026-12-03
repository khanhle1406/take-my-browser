# Hướng Dẫn Đóng Gói npm (`npx take-my-browser`), `skills.sh` & Release GitHub `v4.8.1`

Tài liệu này ghi lại trạng thái kiểm chứng thực tế của gói `take-my-browser` và toàn bộ lệnh để phát hành sạch sẽ lên **npm**, **skills.sh** và **GitHub Releases**.

---

## 1. Kết Quả Kiểm Chứng Đóng Gói (`npm pack --dry-run`)

Đã cấu hình sẵn:
- [`mcp-server/package.json`](../../mcp-server/package.json):
  - `"name": "take-my-browser"` (đã kiểm tra trên `registry.npmjs.org`: tên gói còn trống, chưa ai đăng ký — HTTP `404`).
  - `"version": "4.8.1"` (đồng bộ với `mcp-server/src/server.js:1086`).
  - `"bin": { "take-my-browser": "bin/browser-use.js", "browser-use": "bin/browser-use.js" }`.
  - `"homepage": "https://take-my-browser.vercel.app"`.
  - `"files": ["src", "bin", "extension", "skill", "rules", "README.md", "LICENSE"]`.
  - Hook `"prepack"` & `"postpack"` gọi [`mcp-server/scripts/stage-package.mjs`](../../mcp-server/scripts/stage-package.mjs).
- Kết quả chạy thực tế `(cd mcp-server && npm pack --dry-run)`:
  - **Tổng số tệp trong tarball:** `38` tệp
  - **Dung lượng nén (package size):** `192.6 kB` (`take-my-browser-4.8.1.tgz`)
  - **Dung lượng giải nén (unpacked size):** `722.9 kB`
  - **Bao gồm đầy đủ:** `src/*.js`, `bin/browser-use.js`, `bin/chrome-native-host.js`, `extension/*` (gồm `icons/icon-16/32/48/128.png`, `background.js`, `content-script.js`, `manifest.json`), `skill/SKILL.md`, `skill/references/cookbook.md`, `skill/references/tools.md`, `rules/browser_use.md`, `README.md`, `LICENSE`.
  - **Loại trừ sạch sẽ:** `test/`, `bench/`, `scripts/`, `.yt*.mjs`, `eslint.config.js`.
  - **Dọn dẹp tự động:** `postpack` đã tự xóa toàn bộ bản sao tạm (`skill/`, `rules/`, `README.md`, `LICENSE`) khỏi `mcp-server/` sau khi đóng gói.

> **Lưu ý khi chạy lệnh npm:** Do npm không áp dụng `--prefix` cho `npm pack` / `npm publish`, hãy luôn chạy từ bên trong `mcp-server` bằng `(cd mcp-server && ...)` như hướng dẫn bên dưới.

---

## 2. Kết Quả Kiểm Chứng `skills.sh` (`npx skills add`)

Đã kiểm chứng thực tế bằng `npx --yes skills add . --list` ngay tại thư mục gốc:
- CLI nhận diện **1 skill hợp lệ**: `take-my-browser` (tự động đọc từ `skill/SKILL.md` cùng mô tả đầy đủ của `v4.8.1` / extension `v0.6.4`).
- Không cần thêm cấu hình hay di chuyển thư mục.
- Sau khi `git push` code `v4.8.1` lên GitHub, ai cũng cài được skill bằng đúng 1 lệnh:
  ```sh
  npx skills add https://github.com/khanhle1406/take-my-browser
  ```

---

## 3. Các Bước Phát Hành Lên GitHub & npm

### Bước A — Push code sạch `v4.8.1` lên GitHub (KHÔNG commit file nháp)

> ⚠️ **Cảnh báo cực kỳ quan trọng:** Thư mục `mcp-server/` đang có các file thử nghiệm `.yt.mjs` đến `.yt6.mjs`, và thư mục `launch-kit/` chỉ dùng cho nội bộ chuẩn bị PR. **Không dùng `git add -A`** để tránh đẩy nhầm file riêng tư lên GitHub.

1. Nếu muốn đưa 4 bản dịch README ra public, copy vào `docs/i18n/` và gắn language bar vào `README.md`:
   ```sh
   mkdir -p docs/i18n && cp launch-kit/readme/README_*.md docs/i18n/
   ```
   *(Rồi dán dòng language bar từ `launch-kit/readme/language-bar-snippet.md` vào `README.md` và cập nhật badge `v4.8.0` -> `v4.8.1`, `0.6.2` -> `0.6.4` nếu muốn.)*
2. Stage có chọn lọc đúng các file sản phẩm rồi push:
   ```sh
   git add mcp-server/package.json mcp-server/scripts/stage-package.mjs mcp-server/src mcp-server/bin mcp-server/extension mcp-server/test chrome-extension/content-script.js rules/browser_use.md skill/SKILL.md docs/i18n README.md
   git status --short   # Kiểm tra lại lần cuối: đảm bảo KHÔNG có .yt*.mjs hay launch-kit/
   git commit -m "Release v4.8.1: tab-group polish, npm packaging, and i18n docs"
   git push origin main
   ```

### Bước B — Publish `take-my-browser@4.8.1` lên npm

```sh
# 1. Đăng nhập npm (nếu máy chưa login; kết quả check trước đó: ENEEDAUTH)
npm login

# 2. Kiểm tra lại danh sách tệp đóng gói lần cuối
(cd mcp-server && npm pack --dry-run)

# 3. Publish chính thức lên npmjs.org
(cd mcp-server && npm publish --access public)

# 4. Kiểm tra lại sau 15 giây xem npx đã tải và chạy được chưa
npx -y take-my-browser@4.8.1 --help
```

### Lưu ý giữa `npx -y take-my-browser` và `npm install -g take-my-browser`
Khi `npx -y take-my-browser install --client antigravity --write --skill` chạy, `buildConfig()` sẽ ghi đường dẫn tuyệt đối của `server.js` nằm trong `_npx` cache vào file cấu hình MCP của IDE/agent. Về sau nếu người dùng xóa sạch npm cache (`~/.npm/_npx`), đường dẫn trong cache đó có thể bị dọn mất.
- Vì vậy, trong các bài hướng dẫn dài hạn trên README / Docs, rất tốt nếu bạn gợi ý thêm lựa chọn cài global ổn định vĩnh viễn:
  ```sh
  npm install -g take-my-browser && take-my-browser install --client claude_code --write --skill --profile auto
  ```
- Còn trên bài PR X/Reddit, `npx -y take-my-browser ...` lại thắng tuyệt đối ở **15 giây thử ngay lần đầu** giống `morluto/rea`!

### Bước C — Tạo GitHub Release `v4.8.1` (đính kèm video demo)

Sau khi đã quay xong clip `take-my-browser-launch-1080p.mp4` theo kịch bản ở [`launch-kit/video/demo-35s-storyboard.md`](../video/demo-35s-storyboard.md):

```sh
gh release create v4.8.1 take-my-browser-launch-1080p.mp4 \
  --title "v4.8.1 — Real-Chrome MCP for Every Coding Agent" \
  --generate-notes
```
*(Hoặc tạo trực tiếp trên web tại `https://github.com/khanhle1406/take-my-browser/releases/new` và kéo thả file `.mp4` vào để lấy link video HTML5 nhúng lên `README.md`.)*
