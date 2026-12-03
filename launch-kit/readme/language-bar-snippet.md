# Language Switcher Snippet (Khi Bạn Muốn Gắn Lên `README.md` Chính)

Các file dịch ở thư mục này (`README_vi.md`, `README_zh-CN.md`, `README_ja.md`, `README_ko.md`) đều dùng đường dẫn tương đối `../../...` nên **chúng chạy hoàn hảo cả khi nằm ở `launch-kit/readme/` lẫn khi bạn copy sang `docs/i18n/` để push lên GitHub**.

*(Trong 4 bản dịch cũng đã sửa sẵn badge phiên bản lên `MCP v4.8.1` và `Extension v0.6.4` khớp với code local hiện tại.)*

---

## 1. Lệnh copy toàn bộ 4 bản dịch ra thư mục public `docs/i18n/` trước khi commit

```sh
mkdir -p docs/i18n && cp launch-kit/readme/README_*.md docs/i18n/
```

---

## 2. Đoạn Markdown dán ngay dưới dòng tiêu đề phụ trong `README.md` gốc

```markdown
**English** · [Tiếng Việt](docs/i18n/README_vi.md) · [简体中文](docs/i18n/README_zh-CN.md) · [日本語](docs/i18n/README_ja.md) · [한국어](docs/i18n/README_ko.md)
```

*(Đặt ngay dưới dòng `**Codex's Browser Use feature is so good — so I cloned it and made a faster, open-source version for every coding agent.**` trong block `<div align="center">` ở đầu `README.md`, phía trên hàng badges.)*
