# Directory, Registry & Marketplace Submissions — `take-my-browser`

Dưới đây là toàn bộ thông tin copy-paste sẵn để đưa `take-my-browser` lên các danh bạ và bảng xếp hạng thật sự mang lại traffic dev lâu dài.

> **Thứ tự làm đúng:** Push `v4.8.1` lên GitHub + Publish `take-my-browser@4.8.1` lên npm trước **rồi mới** nộp lên các danh bạ dưới đây (để hệ thống tự động crawl được `package.json`, `README.md` và badge hợp lệ).

---

## 1. Official MCP Registry (`registry.modelcontextprotocol.io`)

Đã chuẩn bị sẵn file [`server.json`](./server.json) theo schema chính thức `2025-12-11` (`io.github.khanhle1406/take-my-browser`).

**Cách publish (chạy sau khi đã `npm publish` gói `take-my-browser@4.8.1`):**
```sh
# 1. Cài CLI chính thức của Model Context Protocol Registry (macOS Homebrew)
brew install mcp-publisher

# 2. Xác thực qua GitHub OAuth (khớp namespace io.github.khanhle1406/*)
mcp-publisher login github

# 3. Publish từ file server.json đã chuẩn bị sẵn
mcp-publisher publish launch-kit/directories/server.json
```
*(Nếu muốn hiển thị badge xác nhận npm trên Registry, đảm bảo trong `mcp-server/package.json` giữ đúng `"repository"` trỏ về `https://github.com/khanhle1406/take-my-browser.git` hoặc thêm `"mcpName": "io.github.khanhle1406/take-my-browser"` nếu schema validator yêu cầu — file `mcp-server/package.json` hiện đã có sẵn `"repository"`.)*

---

## 2. `skills.sh` (Vercel Labs Agent Skills Leaderboard)

Đã kiểm tra trực tiếp bằng `npx --yes skills add . --list` trên repo hiện tại — CLI nhận diện chính xác:
- Skill name: `take-my-browser`
- Source path: `skill/SKILL.md` (+ `skill/references/cookbook.md`, `skill/references/tools.md`)

**Cách kích hoạt index lên `skills.sh` sau khi push lên GitHub:**
Chỉ cần chạy lệnh cài từ URL GitHub (mỗi lượt cài qua CLI giúp tăng thứ hạng trên bảng xếp hạng `skills.sh`):
```sh
npx skills add https://github.com/khanhle1406/take-my-browser
```
Khuyến khích bạn ghim luôn lệnh này trong Tweet trả lời (#1) và cuối README để cộng đồng cài skill qua `skills.sh`.

---

## 3. Smithery (`smithery.ai`)

- **URL nộp:** https://smithery.ai/new
- **GitHub Repo:** `https://github.com/khanhle1406/take-my-browser`
- **Website:** `https://take-my-browser.vercel.app`
- **Category:** `Browser Automation` / `Developer Tools`
- **Short Tagline:**
```text
Fast local MCP bridge giving Claude Code, Cursor & Codex your real signed-in Chrome (3.8x faster, 52% fewer tokens).
```
- **Local Stdio Command (if asked for manual config):**
  - Command: `npx`
  - Args: `["-y", "take-my-browser", "install"]` *(hoặc chạy `npx -y take-my-browser --help` / stdio runtime `take-my-browser`)*
  - Lưu ý ghi rõ trên Smithery đây là **Local Stdio MCP** cần chạy trên máy người dùng (kèm extension Chrome cục bộ), không chạy cloud hosted container.

---

## 4. Glama (`glama.ai/mcp/servers`)

- **URL nộp:** https://glama.ai/mcp/servers (bấm **Submit Server**)
- **Repository URL:** `https://github.com/khanhle1406/take-my-browser`
- **Homepage URL:** `https://take-my-browser.vercel.app`
- **Description:**
```text
Open-source (MIT) local MCP server + MV3 Chrome extension that connects any coding agent (Claude Code, Cursor, Codex, Antigravity, Windsurf, Copilot, OpenCode) directly to your running Chrome browser over Unix sockets and Native Messaging. Preserves cookies/logins, isolates agent tabs in named Chrome Tab Groups, supports 300s persistent multi-step scripts, parallel tab reads, compact AX snapshots (-81.7%), and --profile compact (-75.4% tool schema).
```

---

## 5. GitHub `awesome-mcp-servers` (Open Pull Requests)

Hai repo tổng hợp có lượng truy cập lớn nhất:
1. `https://github.com/punkpeye/awesome-mcp-servers`
2. `https://github.com/wong2/awesome-mcp-servers`

*(Kiểm tra đúng mục **Browser Automation** và giữ đúng thứ tự chữ cái alphabet trong file `README.md` của repo đích trước khi mở PR.)*

**Dòng Markdown sẵn để copy vào PR (phần Browser Automation):**
```markdown
- [khanhle1406/take-my-browser](https://github.com/khanhle1406/take-my-browser) 📇 🏠 - Open-source local MCP + MV3 Chrome extension letting any coding agent control your real signed-in Chrome with named Tab Groups, compact AX snapshots, and `--profile compact` (TypeScript/Node.js, MIT).
```

*(Nhớ kiểm tra legend emoji đầu file `README.md` của `punkpeye/awesome-mcp-servers` — thường `📇` = JavaScript/TypeScript, `🏠` = Local service — điều chỉnh icon cho khớp 100% quy ước hiện hành của repo đó.)*

**PR Title:**
```text
Add take-my-browser (local real-Chrome MCP server)
```

**PR Description:**
```markdown
Adds [take-my-browser](https://github.com/khanhle1406/take-my-browser) under **Browser Automation**.

- **What it does:** Local MIT MCP server + Chrome MV3 bridge letting any coding agent (Claude Code, Cursor, Codex, Antigravity, Windsurf, Copilot, OpenCode) control the user's running Chrome browser with isolated named Tab Groups, zero-debugger passive tab reads, 300s multi-step scripts, and compact AX snapshots (`--profile compact` reduces schema size by 75.4%).
- **Website:** https://take-my-browser.vercel.app
- **Package:** https://www.npmjs.com/package/take-my-browser
```

---

## 6. Product Hunt (Tuỳ chọn — nên đăng sau khi đã có clip 35s + vài chục GitHub stars)

- **Name:** `take-my-browser`
- **Tagline (<= 60 chars, hiện 59 chars):**
```text
Give any AI coding agent your real Chrome browser, locally
```
- **Description (<= 260 chars, hiện 254 chars):**
```text
Open-source local MCP bridge that connects Claude Code, Cursor, Codex, Antigravity & Windsurf directly to your signed-in Chrome. Keeps personal tabs safe in named Tab Groups, cuts browser tokens by 51.9%, and runs 3.80x faster than stock Chrome plugins.
```
- **Topics:** `Developer Tools`, `Artificial Intelligence`, `Open Source`, `Chrome Extensions`
- **Website Link:** `https://take-my-browser.vercel.app`
- **GitHub Link:** `https://github.com/khanhle1406/take-my-browser`
- **First Maker Comment:** Dùng lại cấu trúc bản `Show HN` (ngắn gọn hơn một chút: giới thiệu lý do làm từ Playwright frustration -> kiến trúc local zero-cloud -> kết quả benchmark -> cảm ơn & xin góp ý).

---

## 7. M8ven Trust Index (`m8ven.ai`)

- Sau khi `git push` code `v4.8.1` lên GitHub `main`:
  1. Mở `https://m8ven.ai/mcp/khanhle1406/take-my-browser`
  2. Điền email GitHub để bấm **Claim listing** (nhận cảnh báo bảo mật tự động miễn phí, không bắt buộc).
  3. **Không** cần gắn badge M8ven vào `README.md` (giữ README gọn gàng theo chuẩn `rea` / `taste-skill`: chỉ giữ Website, Node.js, MIT License, Stars, npm).
