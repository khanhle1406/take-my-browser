# Launch Kit & Chiến Lược PR Cho `take-my-browser`

Toàn bộ tài liệu chuẩn bị cho chiến dịch ra mắt `take-my-browser` (theo đúng playbook đã giúp `morluto/rea` và `Leonxlnx/taste-skill` bùng nổ lên GitHub Trending) được gom gọn trong **một thư mục `launch-kit/` duy nhất**.

> 🔒 **Quy tắc riêng tư:** Không push thư mục `launch-kit/` này lên nhánh public `main` của GitHub. Chỉ copy thư mục `launch-kit/readme/README_*.md` ra `docs/i18n/` khi bạn sẵn sàng công bố các bản dịch đa ngôn ngữ.

---

## 1. Mục Lục Tài Liệu Đã Chuẩn Bị

| Tệp / Thư mục | Nội dung sẵn sàng sử dụng |
| --- | --- |
| [`packaging/npm-and-skills-guide.md`](packaging/npm-and-skills-guide.md) | Kết quả đóng gói `npm pack --dry-run` (`38` tệp, `192.6 kB`), kiểm chứng `npx skills add`, lệnh `npm publish` & đẩy GitHub sạch (tránh `.yt*.mjs`). |
| [`video/demo-35s-storyboard.md`](video/demo-35s-storyboard.md) | Kịch bản từng giây cho clip 35 giây **Before (Playwright) vs After (`take-my-browser`)**, chữ overlay tắt tiếng vẫn hiểu, lệnh `ffmpeg` xuất MP4 1080p & GIF cho README. |
| [`posts/01-x-twitter.md`](posts/01-x-twitter.md) | Bài launch chính trên X (không đặt link ngoài ở tweet #1 để tránh bóp reach), chuỗi Reply #1–#3, Quote-Retweet sau 12h + bản Tiếng Việt cho group dev VN. |
| [`posts/02-reddit.md`](posts/02-reddit.md) | 4 bài viết tách biệt đúng văn phong từng subreddit: `r/ClaudeAI`, `r/cursor`, `r/codex`, `r/LocalLLaMA`. |
| [`posts/03-show-hn.md`](posts/03-show-hn.md) | Tiêu đề `Show HN` đúng chuẩn điềm tĩnh kỹ thuật + bình luận tác giả dài giải thích kiến trúc 4 lớp, benchmark và minh bạch các giới hạn hiện tại. |
| [`posts/04-devto-article.md`](posts/04-devto-article.md) | Bài blog kỹ thuật hoàn chỉnh có sẵn frontmatter Dev.to (`canonical_url` trỏ về `take-my-browser.vercel.app` để kéo thêm backlink SEO). |
| [`posts/05-asia-and-discord.md`](posts/05-asia-and-discord.md) | Bài đăng cộng đồng Trung Quốc (**V2EX / Zhihu**), Nhật (**Zenn / Qiita / X JP**), blurb **Discord `#showcase`** và mẫu email/DM gửi **YouTuber & Newsletter** (`daily.dev`, `TLDR AI`). |
| [`directories/submissions.md`](directories/submissions.md) | Thông tin copy-paste & PR mẫu để nộp lên **Official MCP Registry**, **`skills.sh`**, **Smithery**, **Glama**, **`awesome-mcp-servers`**, **Product Hunt** & **M8ven**. |
| [`directories/server.json`](directories/server.json) | Tệp metadata schema `2025-12-11` chuẩn của Official MCP Registry cho `io.github.khanhle1406/take-my-browser` (`v4.8.1`). |
| [`readme/README_vi.md`](readme/README_vi.md) | Bản dịch đầy đủ 100% `README.md` sang **Tiếng Việt** (`v4.8.1`). |
| [`readme/README_zh-CN.md`](readme/README_zh-CN.md) | Bản dịch đầy đủ 100% `README.md` sang **Tiếng Trung Giản Thể** (`v4.8.1`). |
| [`readme/README_ja.md`](readme/README_ja.md) | Bản dịch đầy đủ 100% `README.md` sang **Tiếng Nhật** (`v4.8.1`). |
| [`readme/README_ko.md`](readme/README_ko.md) | Bản dịch đầy đủ 100% `README.md` sang **Tiếng Hàn** (`v4.8.1`). |
| [`readme/language-bar-snippet.md`](readme/language-bar-snippet.md) | Thanh chuyển ngôn ngữ copy-paste vào `README.md` gốc + lệnh copy `docs/i18n/`. |

---

## 2. Thời Gian Biểu Launch 48 Giờ (Tối Ưu Lên GitHub Trending)

Thuật toán **GitHub Trending** tính **tốc độ tăng star trong 24 giờ**, vì vậy đừng đăng rải rác mỗi tuần 1 bài — hãy chuẩn bị xong xuôi ở **T-24h** rồi dồn lực bùng nổ trong cùng một cửa sổ thời gian vàng (**Thứ 3, Thứ 4 hoặc Thứ 5**).

### T-24h: Chuẩn bị hạ tầng (làm trước ngày đăng)
1. Copy `launch-kit/readme/README_*.md` sang `docs/i18n/`, cập nhật thanh ngôn ngữ trên `README.md` gốc, rồi commit & push code sạch `v4.8.1` lên GitHub (**tuyệt đối không stage `.yt*.mjs` hoặc `launch-kit/`**).
2. Chạy `npm login` rồi `(cd mcp-server && npm publish --access public)` -> kiểm tra ngay `npx -y take-my-browser@4.8.1 --help`.
3. Quay video demo **35 giây** theo [`video/demo-35s-storyboard.md`](video/demo-35s-storyboard.md) -> tạo file `.mp4` (`1080p`) và `.gif` (nhúng lên đầu `README.md` + upload video vào GitHub Release `v4.8.1`).
4. Claim listing miễn phí tại `https://m8ven.ai/mcp/khanhle1406/take-my-browser` nếu muốn nhận cảnh báo bảo mật sớm.

### H+0 (20:00 – 21:30 giờ Việt Nam / 08:00 – 09:30 US Eastern): Mồi lửa đồng loạt
1. **X (Twitter)**: Đăng **Option A** từ [`posts/01-x-twitter.md`](posts/01-x-twitter.md) kèm video MP4 gốc (**không** chèn link ngoài trong tweet đầu) -> trong vòng 30 giây tự reply **Reply #1** (GitHub + Website + `npx`) và **Reply #2–#3**.
2. **Hacker News (`Show HN`)**: Đăng theo mẫu [`posts/03-show-hn.md`](posts/03-show-hn.md) -> bình luận ngay **Author First Comment** trong vòng 2 phút.

### H+1 đến H+4 (21:30 – 00:30 giờ Việt Nam): Đánh Reddit & Discord
1. Đăng lần lượt lên Reddit theo [`posts/02-reddit.md`](posts/02-reddit.md), mỗi bài **cách nhau 35–45 phút** để tránh bộ lọc spam:
   - `r/ClaudeAI` -> `r/cursor` -> `r/codex` -> `r/LocalLLaMA`.
2. Đính kèm trực tiếp video 35s vào bài đăng Reddit.
3. Đăng blurb ngắn từ [`posts/05-asia-and-discord.md`](posts/05-asia-and-discord.md) vào kênh `#showcase` của các server Discord (MCP, Claude Code, Cursor, LocalLLaMA).
4. **Quy tắc vàng:** Trong 3 tiếng đầu tiên, trả lời toàn bộ bình luận kỹ thuật trên HN, Reddit và X trong vòng 10–15 phút.

### H+12 (08:30 – 10:00 sáng hôm sau, giờ Việt Nam / Châu Á): Sóng thứ hai tại Châu Á
1. Đăng **V2EX (`/go/share`)**, **Zhihu / Juejin**, và bản Nhật (**Zenn / Qiita / X JP**) từ [`posts/05-asia-and-discord.md`](posts/05-asia-and-discord.md).
2. Quote-Retweet lại bài X chính bằng mẫu **+12h Quote-Retweet** để đón múi giờ Châu Á & Châu Âu buổi sáng.
3. Đăng bài viết chi tiết lên **Dev.to** ([`posts/04-devto-article.md`](posts/04-devto-article.md)) và bài **Tiếng Việt** vào các cộng đồng dev Việt.

### H+24 đến H+48: Khóa dòng traffic dài hạn (Danh bạ & YouTuber)
1. Publish lên **Official MCP Registry** (`mcp-publisher publish launch-kit/directories/server.json`).
2. Chạy `npx skills add https://github.com/khanhle1406/take-my-browser` và nộp lên **Smithery**, **Glama**, mở PR vào **`awesome-mcp-servers`** (`punkpeye` & `wong2`).
3. Gửi email/DM ngắn cho các newsletter & YouTuber review AI coding theo mẫu trong [`posts/05-asia-and-discord.md`](posts/05-asia-and-discord.md).
4. Khi đã tích lũy được những đánh giá thực tế đầu tiên và có video hoàn chỉnh, đăng **Product Hunt** theo [`directories/submissions.md`](directories/submissions.md).

---

## 3. Các Quy Tắc Chống Bị Bóp Tương Tác / Khóa Bài

- **Trên X:** Không bao giờ chèn link `github.com` hay `vercel.app` ngay trong bài đăng đầu tiên — luôn thả link ở reply đầu tiên.
- **Trên Reddit:** Không rải 4 bài giống hệt nhau trong 2 phút, và tuyệt đối không ghi *"Please star my repo"* — hãy mời góp ý kỹ thuật.
- **Trên Hacker News:** Không dùng emoji hay tính từ giật tít trong tiêu đề `Show HN`; nêu thẳng trade-off kỹ thuật (yêu cầu Node 26.12.1+, cần load unpacked extension 1 lần, native host Windows cần registry thủ công) để giữ uy tín cao với cộng đồng kỹ sư HN.
- **Giữ số liệu nhất quán 100%:** Toàn bộ bài viết trong bộ kit này đều bám sát số liệu đo thực tế trong repo (`v4.8.1`, extension `v0.6.4`, `3.80x` browser exec, `51.9%` fewer input tokens, `75.4%` smaller schema với `--profile compact`). Không tự bịa thêm số đo ngoài file benchmark.
