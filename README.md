<div align="center">

<img src="build/icon.png" alt="Slidev Studio" width="84" height="84" />

# Slidev Studio

**Ứng dụng desktop để soạn bài thuyết trình [Slidev](https://sli.dev/), báo cáo học thuật A4 (Markdown & LaTeX), cộng tác nhóm qua GitHub và kết nối AI Agent qua MCP.**

[![Validate CI](https://github.com/bachkhmt/Slidev-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/bachkhmt/Slidev-Studio/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-1.0.2-2563eb.svg)](https://github.com/bachkhmt/Slidev-Studio/releases)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.12.0-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Electron](https://img.shields.io/badge/Electron-44-47848F.svg?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.5-3178C6.svg?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[Tải bản phát hành](https://github.com/bachkhmt/Slidev-Studio/releases) · [Tính năng](#tính-năng-chính) · [Setup](#cài-đặt-và-setup) · [Lệnh thường dùng](#đóng-gói-và-kiểm-thử) · [Tài liệu](#tài-liệu-chi-tiết)

</div>

---

<table>
  <tr>
    <td align="center" width="50%">
      <img src="reports/exports/markdown/workspace.png" alt="Báo cáo Markdown A4" />
      <br /><sub>Báo cáo Markdown A4 & xem trước PDF</sub>
    </td>
    <td align="center" width="50%">
      <img src="reports/exports/latex/workspace.png" alt="Báo cáo LaTeX A4" />
      <br /><sub>Báo cáo LaTeX A4 biên dịch bằng Tectonic</sub>
    </td>
  </tr>
</table>

## Tính năng chính

- **Soạn thảo & Xem trước trực tiếp:** Monaco Editor đóng gói ngoại tuyến (có Tìm kiếm & Thay thế, Auto-save Guard), xem trước Slidev qua Vite HMR với 3 chế độ (**Theo trang**, **Cuộn dọc**, **Cuộn ngang**), Presenter mode và **Click-to-Source** (`Alt + Click`).
- **Đa dự án & Đa tab:** Mở thư mục có sẵn, clone Git hoặc khởi tạo từ **14 bộ mẫu** (10 mẫu Slidev gồm `hcmut-bach`, `git-collab`, `frankfurt-academic`…; 2 mẫu báo cáo Markdown A4 `dl-assignment-markdown`, `BK_style2_md`; 2 mẫu báo cáo LaTeX A4 `dl-assignment-report`, `BK_style2_latex`). Lưu bố cục chia khung theo từng dự án và tự quản lý tiến trình dev server.
- **Báo cáo học thuật A4:** Xuất PDF A4 từ Markdown (HTML/CSS bằng Electron hoặc Pandoc + Tectonic) và LaTeX (Tectonic/XeTeX, tắt shell escape, hỗ trợ tiếng Việt Unicode), tự giữ bản PDF thành công gần nhất khi có lỗi.
- **Tích hợp AI Agent (MCP):** Máy chủ MCP cục bộ trên `127.0.0.1` hỗ trợ đa provider (**Gemini CLI**, **Antigravity**, **ChatGPT Desktop / Codex**, **Claude Code / Desktop**, **OpenCode**, **VS Code / Copilot**, **Cursor / Windsurf**) qua Node STDIO shim, có cài tự động 1 chạm và ghi có bảo vệ (tắt ghi mặc định, kiểm tra SHA-256, không ghi đè bản nháp chưa lưu).
- **Cộng tác GitHub & Xuất bản:** Chia slide theo từng section (`git-collab`) với OAuth Device Flow, Lưu nháp / Đồng bộ / Gửi PR ngay trong app; xuất **PDF**, **PNG**, **PPTX**, **Markdown** và **web tĩnh**.

---

## Cài đặt và Setup

### 1. Yêu cầu hệ thống

- **Node.js `>= 22.12.0`** (khuyến nghị **22 LTS**) và **npm**
- **Git** (cần cho clone dự án và cộng tác GitHub)
- **Hệ điều hành:** Windows x64, macOS 13+ (yêu cầu của Electron 44), hoặc Linux
- **Tùy chọn:** **Pandoc** nếu dùng mẫu `BK_style2_md` (còn **Tectonic** cho LaTeX có thể cài trực tiếp trong app)

> **Dùng ngay không cần build:** Tải bộ cài mới nhất tại [GitHub Releases](https://github.com/bachkhmt/Slidev-Studio/releases). Máy vẫn cần có Node.js & npm để chạy dev server cho dự án Slidev.

### 2. Setup môi trường phát triển

```bash
# 1. Clone mã nguồn
git clone https://github.com/bachkhmt/Slidev-Studio.git
cd Slidev-Studio

# 2. Cài đặt dependencies
npm ci

# 3. Khởi chạy chế độ phát triển
npm run dev
```

Kiểm tra nhanh mã nguồn và build sản phẩm vào `out/`:

```bash
npm run lint && npm run typecheck && npm test && npm run build
npm run start # Mở bản vừa build
```

### 3. Setup các tính năng tùy chọn

#### Báo cáo LaTeX & `BK_style2_md`
1. Mở một dự án báo cáo LaTeX và bấm **Cài bộ biên dịch** để Studio tự tải & xác thực **Tectonic** (lưu tại `~/.slidev-studio/`). Lần biên dịch đầu cần Internet để tải gói TeX, có thể chạy offline khi đã tải đủ gói và font của tài liệu.
2. Nếu dùng mẫu `BK_style2_md`, cài thêm [Pandoc](https://pandoc.org/installing.html) trên máy rồi mở lại Studio.
3. Ở màn hình chính, bấm **Nhập .zip từ Overleaf** và chọn file tải về (Studio giải nén thành thư mục mới ngay cạnh file), hoặc mở thư mục đã giải nén có tệp .tex chứa \documentclass. Studio ưu tiên main.tex. Đổi **Tệp chính** để chọn tệp khác ở thư mục gốc. Với dự án có cả Slidev hoặc khai báo lớp tài liệu đặc biệt, có thể thêm studio-report.json
   ```json
   { "version": 1, "kind": "latex", "mainFile": "report.tex" }
   ```

4. Nhấn **Cmd/Ctrl + Enter** để lưu và biên dịch. Nhấp đúp vào nội dung PDF để mở dòng nguồn gần nhất hoặc đặt con trỏ rồi chọn **Tới PDF**. SyncTeX dựa trên bản biên dịch thành công gần nhất. Biên dịch lại sau khi sửa để cập nhật vị trí.
5. **Mục lục** theo các tệp con được khai báo trực tiếp bằng \input, \include và \subfile. Gõ \begin{, \ref{ hoặc \cite{ để nhận gợi ý. Studio lập chỉ mục tối đa 300 tệp .tex và .bib với ngân sách khoảng 12 MB. Biểu tượng nhật ký mở danh sách lỗi, cảnh báo và lỗi tràn khung.
6. Muốn dùng **pdfLaTeX**, **XeLaTeX** hoặc **LuaLaTeX**, cài TeX Live có latexmk và engine tương ứng rồi mở lại Studio. Chỉ dùng với dự án đáng tin cậy. Studio yêu cầu xác nhận theo thư mục trong mỗi phiên, không tự biên dịch với TeX Live, tắt shell escape và bỏ qua latexmkrc. Phiên bản TeX Live, font và gói cài trên máy có thể làm kết quả khác Overleaf.

#### Kết nối AI Agent (MCP) — Gemini, ChatGPT/Codex, Claude, OpenCode, Cursor…
1. Vào **Cài đặt → Agent (MCP)** hoặc bấm **Kết nối MCP** trên thanh công cụ và bật **Bật MCP server** (bật thêm **Cho phép agent ghi** nếu muốn agent sửa slide hoặc chạy preview).
2. Chọn provider (**Codex / ChatGPT**, **Claude Code**, **Claude Desktop**, **Gemini CLI**, **Antigravity**, **OpenCode**, **VS Code / Copilot**, **Cursor / JSON chuẩn**).
3. Bấm **Tự động cài** để Studio tự gộp cấu hình an toàn (có bản sao lưu) hoặc sao chép cấu hình/lệnh CLI, sau đó khởi động lại client để kết nối. Nhiều provider có thể kết nối song song cùng lúc.

#### Cộng tác nhóm qua GitHub (`git-collab`)
1. Điều phối tạo **GitHub OAuth App** có bật **Device Flow** và gửi Client ID cho nhóm.
2. Thành viên đăng nhập GitHub tại màn hình chính của Studio (token lưu trong keychain/keyring hệ điều hành), mở repo và chọn section phụ trách. Xem chi tiết tại [git-collab/README.md](electron/templates/git-collab/README.md).

---

## Đóng gói và Kiểm thử

| Mục đích | Lệnh |
| :--- | :--- |
| Chạy unit & component test | `npm test` |
| Chuẩn bị & chạy Electron E2E | `npm run test:desktop:prepare && npm run test:e2e` |
| Chuẩn bị Tectonic cho test LaTeX | `npm run build && npm run test:report:prepare` |
| So khớp mẫu báo cáo với PDF gốc | `npm run check:templates` *(xuất báo cáo tại `.cache/template-check/index.html`)* |
| Kiểm thử xuất PDF / PPTX / Web | `npm run test:export` |
| Đo hiệu năng desktop | `npm run test:benchmark` |
| Đóng gói Windows x64 (`.exe`) | `npm run build:win -- --publish never` |
| Đóng gói macOS (`.dmg`, `.app`) | `npm run build:mac -- --publish never` |
| Đóng gói Linux (`.AppImage`) | `npm run build:linux -- --publish never` |

> Chạy lệnh đóng gói trên đúng hệ điều hành tương ứng; bản build xuất ra `dist/` ([electron-builder.yml](electron-builder.yml)). Quy trình ký mã & phát hành xem tại [docs/release.md](docs/release.md).

---

## Cấu trúc mã nguồn

```text
Slidev-Studio/
├── electron/
│   ├── ipc/           # Xử lý IPC (projects, process, fs, scaffold, export, reports, collab, settings, mcp)
│   ├── mcp/           # Máy chủ MCP cục bộ, STDIO config & 12 công cụ đọc/ghi có bảo vệ
│   ├── services/      # ProcessManager, ReportManager, Scaffolder, MarkdownPdf, ReportPandoc, Collaboration…
│   ├── templates/     # 14 bộ mẫu Slidev, báo cáo Markdown A4 và LaTeX A4
│   └── utils/         # Atomic write, fileMutex, guardedWrite, pathGuard…
├── src/               # Giao diện React + TypeScript (pages, components, hooks, state, themes)
├── shared/            # Kiểu dữ liệu & hằng số dùng chung giữa Electron và Renderer
├── scripts/           # Build MCP shim, chuẩn bị E2E, benchmark & bộ kiểm mẫu báo cáo (template-check)
├── docs/              # Tài liệu kỹ thuật (preview debug, phát hành, thiết kế)
├── reports/           # Báo cáo kiểm chứng, benchmark và ảnh giao diện
└── tests/             # Vitest unit/component tests, fixtures & Playwright E2E
```

---

## Tài liệu chi tiết

- **Mẫu báo cáo:** [dl-assignment-markdown](electron/templates/dl-assignment-markdown/README.md) · [BK_style2_md](electron/templates/BK_style2_md/README.md) · [dl-assignment-report](electron/templates/dl-assignment-report/README.md) · [BK_style2_latex](electron/templates/BK_style2_latex/README.md)
- **Cộng tác nhóm:** [Thiết lập git-collab](electron/templates/git-collab/README.md) · [Hướng dẫn làm việc nhóm Git](HUONG_DAN_LAM_VIEC_NHOM_GIT.md)
- **Kỹ thuật & Phát hành:** [Debug Preview](docs/preview-debug.md) · [Phát hành desktop](docs/release.md) · [Bộ kiểm mẫu báo cáo](docs/superpowers/specs/2026-12-25-template-checker-design.md) · [Báo cáo kiểm chứng](reports/implementation.md)
