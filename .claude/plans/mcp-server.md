# Plan: MCP server cho Slidev Studio

Ngày: 2026-12-06 · Tier: **T3** (có xác thực bằng token, mở cổng mạng local, ghi file thay người dùng) · Trạng thái: rev 2. plan-critic trả về REVISE; đã sửa đủ 5 MUST-FIX và 6 SHOULD (đánh dấu [Cn] theo số của plan-critic)

## 1. Mục tiêu và phạm vi

Cho các agent (Codex, Claude Code, Antigravity) làm việc với các **deck Slidev mà Studio đang quản lý**. Agent đọc và sửa được từng slide, xem lỗi compile và **nhìn thấy slide đã render**. Các thao tác này đi qua app đang chạy, nên không đè lên bản nháp của người dùng.

Ưu tiên theo thứ tự: (1) không mất dữ liệu, (2) kết nối ổn định khi app khởi động lại hoặc đổi port, (3) độ trễ thấp.

**Không làm:** tool chạy shell tuỳ ý; quản lý source của chính Slidev Studio; chế độ headless khi app không chạy; viết lõi MCP bằng Rust (lý do ở mục 2).

## 2. Quyết định kiến trúc

```
Codex / Claude Code / Antigravity
        │ stdio (JSON-RPC theo dòng)
        ▼
 slidev-studio-mcp (shim)  ── đọc <configDir>/mcp/endpoint.json (url, token, version)
        │ HTTP POST 127.0.0.1:<port>/mcp, Bearer token, JSON response
        ▼
 Electron main: McpHost (Streamable HTTP, stateless)
        │ gọi trực tiếp
        ▼
 projectStore · processManager · collaborationService · pathGuard · slideIndex · PreviewCapture
        │ IPC 'documents:*'
        ▼
 Renderer: documentStore (bản nháp)
```

- **Lõi viết bằng TypeScript, chạy trong main process.** Trạng thái cần dùng (process, log, lỗi compile, project, webview) đều nằm ở đây. Mọi lời gọi tool đều thẳng vào service, không qua thêm hop nào. Mã chính bị giới hạn bởi I/O, đúng như kết luận trong `rust-anything-optimization.md`.
- **Stateless Streamable HTTP** (`sessionIdGenerator: undefined`, `enableJsonResponse: true`). App khởi động lại thì client không gặp lỗi "session not found". Không dùng SSE; tác vụ dài đi theo mô hình `taskId` + poll (mục 4).
- **Shim là đường kết nối chính.** Config của client chỉ cần một `command`, không chứa port hay token. Shim đọc `endpoint.json` ở mỗi request, nên đổi port hoặc xoay token không làm hỏng config. HTTP trực tiếp vẫn được hỗ trợ cho ai muốn dùng.
- **Shim v1 viết bằng Node, chạy qua chính binary của app** với `ELECTRON_RUN_AS_NODE=1`, nên không cần Node trong `PATH`. Repo chưa cấu hình Electron fuses, nên RunAsNode hiện đang bật. **Shim v2 viết bằng Rust (`rmcp`)** khi toolchain Rust đã vào CI (gắn với giai đoạn B của plan rust-anything). Hai bản giữ cùng giao thức, nên đổi bản này sang bản kia không ảnh hưởng gì.
- **Tái sử dụng đường tối ưu Rust:** tool slide gọi `parseSlideIndex`/`locateSource` qua cùng module TS mà renderer dùng. Khi bridge chuyển sang wasm, MCP được hưởng luôn.

## 3. Bước 0: chặn mất dữ liệu (làm trước mọi thứ, có giá trị ngay cả khi không có MCP)

Hiện trạng:
- `src/state/documentStore.ts` hàm `save()` gọi `io.writeFile` mà không so `entry.stamp` với file trên đĩa.
- `load()` chỉ chạy khi focus hoặc chuyển tab, và bỏ qua nếu đang dirty.

Hệ quả: một agent sửa file trực tiếp (Codex hoặc Claude đều làm vậy, kể cả khi không có MCP), người dùng đang có bản nháp, autosave chạy → **thay đổi của agent bị ghi đè mà không báo lỗi**.

0.1 Test trước (test-writer), gồm `tests/documentStore.test.ts`, `tests/fsOperations.test.ts`, `tests/closeCoordinator.test.ts`:
  - File trên đĩa đổi trong lúc entry dirty, gọi `save()`: không ghi, snapshot có `conflict`.
  - File đổi khi entry sạch: entry được reload.
  - `fs:writeFile` nhận `expectedStamp` lệch: từ chối với mã `STALE`, file trên đĩa không đổi.
  - Hai thay đổi khác file trong cùng một cửa sổ debounce: cả hai path đều được phát.
  - Thoát app khi có entry đang conflict: không ghi đè và không mất nháp (xem 0.5).
0.2 [C3] **So stamp ngay trong main, không làm ở renderer.** `fs:writeFile(path, content, expectedStamp?)`: main `stat` file ngay trước `atomicWriteFile`, nằm trong cùng mutex theo file (`electron/utils/fileMutex.ts`, xem [C4] ở mục 5). Stamp lệch thì ném lỗi `STALE`. `documentStore.save()` gửi kèm `entry.stamp`; nhận `STALE` thì đặt `conflict: { diskStamp }` và không coi là lỗi ghi. UI `EditorPane` có 2 nút: "Giữ bản của tôi" (ghi lại không kèm `expectedStamp`) và "Lấy bản trên đĩa" (`load(path, true)`, bỏ nháp). Lưu thủ công cũng đi qua kiểm tra này.
0.3 [C2] **Sửa watcher trước khi dùng.** Hiện `fs.ipc.ts:114-118` chỉ có 1 timer và chỉ phát path cuối cùng; mỗi webContents chỉ watch một root.
  - Gom các path thay đổi vào một `Set` theo từng cửa sổ debounce, rồi phát `fs:changed { root, paths: string[] }`. Giữ field `path` (path cuối) để `useFileTree` vẫn chạy.
  - Thêm `documents:watch(paths[])` riêng: main watch đúng các file đang mở bằng một chokidar watcher cho mỗi webContents, không gắn với root của file tree.
  - Dự phòng: `DocumentStore` kiểm tra stamp của các entry đang hiển thị mỗi 2 s. Chi phí rẻ vì chỉ `stat`. Nếu watcher bị lỡ sự kiện thì vẫn bắt được.
  - Entry sạch thì `load(path, true)`; entry dirty thì gắn `conflict` ngay.
0.4 Thêm `conflict?` vào `DocumentSnapshot` trong `shared/documents.ts`.
0.5 [C5] **Thoát app khi đang conflict.** `flushProject` và `flushAll` bỏ qua các entry đang conflict, không ghi. `prepareClose` gộp chúng vào danh sách hỏi người dùng, với nhãn "xung đột với thay đổi bên ngoài" và 3 lựa chọn: ghi đè / bỏ nháp / huỷ thoát. Không bao giờ ghi đè hoặc bỏ nháp mà không hỏi.

### 3.1 API chi tiết của bước 0 (hợp đồng cho test-writer)

`shared/documents.ts`
- `export const STALE_FILE_ERROR = 'STALE_FILE'`. Lỗi đi qua IPC sẽ mất class, nên renderer nhận diện lỗi này bằng `message.includes(STALE_FILE_ERROR)`.
- Thêm `conflict?: { detectedAt: number }` vào `DocumentSnapshot`.

`electron/utils/fileMutex.ts`
- `withFileLock<T>(key: string, fn: () => Promise<T>, timeoutMs = 5000): Promise<T>`: các lời gọi cùng `key` chạy **tuần tự** (người đến sau chờ, không ném lỗi), các `key` khác nhau thì chạy song song. Chờ quá `timeoutMs` thì reject với `Error` có message chứa `BUSY`, và `fn` của lời gọi đó **không** chạy. `fn` ném lỗi thì không chặn hàng đợi.
- `key` là canonical path. Trên Windows so sánh không phân biệt hoa thường, nên dùng `documentKey`-style lowercase khi `process.platform === 'win32'`.

`electron/utils/staleCheck.ts`
- `assertStamp(file: string, expected?: FileStamp): Promise<void>`: không có `expected` thì bỏ qua. File không tồn tại hoặc `mtimeMs`/`size` khác thì ném `Error` có message bắt đầu bằng `STALE_FILE`.
- `readStamp(file): Promise<FileStamp>`.

`electron/services/collaboration.ts`
- `writeFile(root, target, content, beforeWrite?: () => Promise<void>)`: gọi `beforeWrite` ngay trước `atomicWriteFile`, ở cả hai nhánh. Với project collab thì gọi bên trong `exclusive`.

`electron/ipc/fs.ipc.ts`
- `fs:writeFile(filePath, content, expectedStamp?)`: chạy toàn bộ trong `withFileLock(safePath)`, `beforeWrite = () => assertStamp(safePath, expectedStamp)`, **trả về `FileStamp` mới** (đọc bằng `stat` sau khi ghi, vẫn trong lock).
- `fs:watch`: gom mọi path trong một cửa sổ debounce, phát `{ root, path: <path cuối>, paths: string[] }`.
- `fs:watchDocuments(paths: string[])`: mỗi webContents có một watcher, gọi lại thì thay toàn bộ danh sách, mảng rỗng thì đóng watcher. Mỗi path phải qua `assertInsideAllowedRootAsync(…, 'read')`; path không hợp lệ thì bỏ qua và không ném lỗi. Debounce 150 ms, phát `fs:documents-changed { paths: string[] }`.

`src/state/documentStore.ts` (IO mở rộng: `writeFile(path, text, expectedStamp?) => Promise<FileStamp | unknown>`, `watch?(paths: string[]) => void`)
- `save(path, manual = true, force = false)`: gửi `entry.stamp` làm `expectedStamp`, trừ khi `force` hoặc chưa có stamp. Nếu kết quả trả về là `FileStamp` thì dùng nó làm stamp mới; nếu không thì `statFile` như cũ. Lỗi `STALE_FILE` thì đặt `conflict`, `saving: false`, giữ nguyên content và revision, rồi **ném** `Error` có message chứa `STALE_FILE`.
- Autosave (`schedule`) không chạy khi đang `conflict`.
- `checkDisk(path)`: bỏ qua nếu entry không tồn tại, đang `loading`, `saving` hoặc có `read` đang chạy. Entry sạch thì `load(path)` (reload nếu stamp khác). Entry dirty mà stamp trên đĩa khác `entry.stamp` thì đặt `conflict`.
- `handleExternalChange(paths: string[])`: gọi `checkDisk` cho các entry khớp (so sánh qua `documentKey`).
- `checkOpen()`: gọi `checkDisk` cho mọi entry đang có listener.
- `resolveConflict(path, 'mine' | 'disk')`: `'mine'` thì `save(path, true, true)` rồi xoá `conflict`. `'disk'` thì đọc file, cập nhật stamp, `content` = bản trên đĩa, `savedRevision = revision`, xoá `conflict`, `error` và `guard`.
- `flushProject(root)`: entry đang conflict thì **không ghi**. Sau khi lưu các entry còn lại, nếu còn entry conflict thì reject với lỗi chứa `STALE_FILE`.
- `prepareClose`: entry conflict luôn có mặt trong danh sách gửi cho `choose`, reason chứa "thay đổi bên ngoài". Chọn `'save'` thì entry conflict dùng `force = true`, entry khác vẫn kiểm tra stamp như thường. Chọn `'discard'` thì cập nhật stamp và xoá `conflict`. Chọn `'cancel'` thì giữ nguyên nháp và `conflict`.
- `io.watch(paths)` được gọi (gộp trong một microtask) mỗi khi tập path của các entry thay đổi.

`src/state/documents.ts`: nối `api.fs.onDocumentsChanged` vào `handleExternalChange`, chạy `setInterval(checkOpen, 2000)`.
`EditorPane`: banner xung đột với 2 nút "Giữ bản của tôi" và "Lấy bản trên đĩa".

## 4. Danh sách tool

Mọi tool nhận `projectId`. Kết quả trả về gọn: JSON nhỏ, log thì cắt bớt.

[C1] **Guard riêng cho MCP** (`electron/mcp/projectPath.ts`): **không** dùng `assertInsideAllowedRootAsync(…, 'read')`, vì guard đó cho đọc mọi project và cả `configDir`, mà token nằm trong `configDir`. Cách làm của guard mới:
- Chỉ nhận path tương đối.
- `path.resolve(project.path, rel)` → `canonicalPathAsync` để theo symlink → bắt buộc `isWithin(canonical(project.path))`.
- Luôn từ chối nếu path nằm trong `configDir` hoặc `userData` (phòng khi project được đăng ký ngay tại đó).
- Từ chối `.git/` và mọi file `.env*`.

**Pha 1, chỉ đọc (MVP):**

| Tool | Gọi vào | Ghi chú |
|---|---|---|
| `list_projects` | `projectStore.getProjects()` | id, tên, path, `entryFiles`, trạng thái process |
| `list_slides` | `parseSlideIndex` + `resolveSlideFile` | no, file, startLine, endLine, tiêu đề (dòng `#` đầu tiên); có xử lý `src:` |
| `read_slide` | đọc file, cắt theo range | [C6] trả về `content` (từ đĩa), `diskHash` (sha256 **toàn bộ file trên đĩa**), range; nếu đang dirty thì thêm `draft` và `draftHash` (mục 5). `expectedHash` của tool ghi luôn so với `diskHash` |
| `read_file` | `fs:readFileSafe` logic | chỉ đọc text, có giới hạn kích thước |
| `get_status` | `processManager.getStatus` | status, url, port, error |
| `get_compile_errors` | `CompileErrorAggregator` của project | cần thêm getter công khai, trả về các lỗi đang mở (file, line, slideNo, summary) |
| `get_logs` | `processManager.getLogs` | tham số `sinceSeq` và `limit` (mặc định 200), đã `stripAnsi` |
| `screenshot_slide` | `PreviewCapture` (mục 6) | PNG rộng 1280, trả về MCP `image` content |

**Pha 2, ghi (sau khi bước 0 xong):**

| Tool | Ghi chú |
|---|---|
| `update_slide` | input gồm `slideNo`, `content`, `expectedHash` bắt buộc. Hash lệch thì trả về `STALE` kèm `diskHash` mới. [C6] **Phạm vi thay thế:** dòng `[contentStartLine, endLine)` của slide. Gồm frontmatter riêng của slide (nếu `content` có frontmatter thì thay cả khối đó), **không** gồm dấu `---` ngăn cách. Slide dạng `src:` thì ghi vào file đích. Slide 1 (headmatter của deck) bị từ chối, phải dùng `write_file`. Ghi qua `collaborationService.writeFile` để giữ các bảo vệ của collab. Lỗi busy của collab được map thành `COLLAB_BUSY` để agent thử lại |
| `write_file` | như trên cho file text trong project (component, style). Áp dụng `assertTextWrite` |
| `start_preview` / `restart_preview` | `processManager.start/restart` với `validateProject` (chuyển từ `process.ipc.ts` sang dùng chung). Trả về khi status là `running` hoặc `error`, timeout 90 s |
| `wait_for_compile` | đợi sự kiện compile `ok` hoặc `error` sau khi ghi, timeout 20 s. Dùng cho vòng lặp "sửa → kiểm" |

**Pha 3 (sau, không nằm trong phạm vi nghiệm thu đợt này):** `export_pdf` theo mô hình `taskId` (`start_export` + `get_task`), các thao tác collab. Mọi thao tác ra ngoài máy (`collab:submit`, `openPr`) cần người dùng xác nhận trong UI.

**Không có:** xoá hay đổi tên file, chạy lệnh, cài package, đăng nhập GitHub.

## 5. Phối hợp với bản nháp trong renderer

- Renderer đẩy trạng thái dirty lên main qua `documents:state` (path, dirty, revision), debounce 100 ms. Main giữ trong `DraftRegistry`.
- `read_slide` và `read_file`: luôn trả về bản trên đĩa. Nếu file đang dirty thì thêm `draft` và `draftHash`, lấy qua `documents:getDraft` sang renderer, timeout 1 s; quá hạn thì trả về `draftUnavailable: true`.
- [C4] **Compare-and-swap nguyên tử:** `fileMutex` (mutex async theo canonical path, **chờ** chứ không ném lỗi, timeout 5 s → `BUSY`) được dùng chung cho `fs:writeFile` và các tool ghi của MCP. Trong mutex lần lượt: kiểm tra `DraftRegistry` (dirty thì `EDITOR_DIRTY`) → đọc lại file và hash → so `expectedHash` → ghi. Như vậy agent và editor không chen được vào giữa nhau.
- `update_slide` và `write_file` khi file đang dirty: **từ chối** với `EDITOR_DIRTY`. Agent sẽ báo người dùng lưu hoặc huỷ nháp. Không ghi đè và không tự merge.
- Sau khi ghi: main gửi `documents:external-write` để renderer `load(path, true)`. Watcher, polling stamp và kiểm tra `STALE` ở bước 0 vẫn giữ an toàn nếu tin nhắn này bị trễ.

## 6. PreviewCapture

- [C9] Dùng `BrowserWindow` ẩn: `show: false`, `offscreen: true`, `sandbox: true`, `backgroundThrottling: false`, không có preload, `webSecurity` mặc định, `useContentSize` với kích thước **đúng 1280×720** (theo `aspectRatio` của deck nếu có), không resize sau khi chụp. Cửa sổ load `http://127.0.0.1:<port>/<no>?clicks=<n>`, chỉ chấp nhận URL qua `isAllowedPreviewUrl`. Deck có `password=` thì báo lỗi `PREVIEW_PROTECTED`.
- Không phụ thuộc vào webview của UI: tab ẩn hay pane đóng vẫn chụp được, và không làm nhảy preview của người dùng.
- Mỗi project dùng lại một cửa sổ. Chụp tuần tự theo hàng đợi.
- **Cách xác định đã sẵn sàng**: dùng `executeJavaScript`, chờ phần tử slide đang hiển thị xuất hiện (selector dùng chung với `tests/slidevDom.test.ts`), chờ `document.fonts.ready`, rồi chờ thêm 2 `requestAnimationFrame`. Có thêm `waitMs` tuỳ chọn cho animation. Sau đó `capturePage()` → PNG.
- Tham số `clicks` (mặc định 0, `"all"` = trạng thái cuối) để chụp slide có `v-click`.
- Đóng cửa sổ khi idle 60 s hoặc khi `processManager.stop`.
- B0 cho phần này: spike chụp 1 slide trên bản đã đóng gói trước khi viết đầy đủ. Nếu offscreen không ổn định trên Windows thì dùng `show: false` thường, đặt ngoài màn hình.
- Nếu project chưa chạy thì trả về lỗi `PREVIEW_NOT_RUNNING`, gợi ý `start_preview`.

## 7. McpHost: transport, bảo mật, vòng đời

Các file mới:
- `electron/mcp/host.ts` (HTTP server cùng transport)
- `electron/mcp/tools/*.ts` (mỗi nhóm một file, schema bằng `zod`)
- `electron/mcp/endpoint.ts`
- `electron/mcp/draftRegistry.ts`
- `electron/mcp/previewCapture.ts`
- `electron/ipc/mcp.ipc.ts` (bật/tắt, xoay token, lấy đoạn config)
- `scripts/mcp-shim.mjs` → build ra `out/mcp/shim.cjs`

Dependency: `@modelcontextprotocol/sdk`, `zod`.

- **Bind** chỉ `127.0.0.1`. Kiểm tra `Host` header phải là `127.0.0.1:<port>` hoặc `localhost:<port>` để chặn DNS rebinding. Từ chối mọi request có `Origin`, vì client MCP không gửi Origin còn trình duyệt thì có.
- **Token**: [C8] tạo mới 32 byte random **mỗi lần app khởi động** (và khi bấm nút xoay trong Settings), lưu trong `<configDir>/mcp/endpoint.json` với mode `0600` (trên Windows dùng ACL mặc định của profile). So sánh bằng `timingSafeEqual`. Shim đọc lại file này ở mỗi request nên không bị đứt. Nếu app crash và file còn sót, token trong đó không còn hiệu lực ở lần chạy sau. Shim chỉ gửi token khi `pid` trong file còn sống **và** `GET /mcp/health` (không cần token) trả về đúng `instanceId` ghi trong file. Kiểm tra này giảm, nhưng không loại bỏ hoàn toàn, khả năng một process local khác giành port rồi nhận token.
- **Giao thức** [C7]: tạo mới `McpServer` cùng `StreamableHTTPServerTransport` **cho mỗi request**, theo đúng cách SDK hướng dẫn cho chế độ stateless. Chỉ nhận `POST /mcp`; `GET` và `DELETE` trả về 405. Kiểm tra `Mcp-Protocol-Version`.
- **Port**: mặc định cố định (ví dụ 47821) và cấu hình được. Nếu bị chiếm thì dùng `get-port` lấy port khác và ghi vào `endpoint.json`; shim tự đọc lại nên vẫn chạy.
- **Settings**: thêm `mcp: { enabled: false, port: 47821, allowWrite: false }` vào `shared/settings.ts` và `settingsSanitizer.ts`. Mặc định **tắt**, ghi file cần bật riêng.
- **Vòng đời**: khởi động sau khi IPC đăng ký xong trong `main.ts`, và chỉ khi `enabled`. Đóng server trong `closeCoordinator` trước `processManager.stopAll`. Xoá `endpoint.json` khi thoát; nếu file còn sót do app crash, shim kiểm tra `pid` còn sống hay không.
- **Bảo vệ handler**: mỗi tool có timeout (đọc 10 s, chụp 30 s, start 90 s) và bọc try/catch để trả về lỗi MCP (`isError: true`, có mã lỗi). Không để exception lọt ra event loop. Giới hạn 4 request đồng thời, request thứ 5 nhận lỗi `BUSY`. Body tối đa 2 MB.
- **Nhật ký**: mỗi lời gọi tool ghi vào `diag('mcp-call', { tool, projectId, ms, ok })`, không ghi nội dung file. UI có badge "Agent đang kết nối" kèm thời điểm gọi gần nhất.

## 8. Shim

- Đọc stdin theo dòng, mỗi dòng là một JSON-RPC message, rồi POST lên `endpoint.url` với Bearer token. Ghi response ra stdout, một dòng một message. Notification (không có `id`) chỉ POST, không chờ body.
- **stdout chỉ chứa dữ liệu giao thức**, log ghi ra stderr.
- [C7] Header mỗi request: `Accept: application/json, text/event-stream` (thiếu thì SDK trả 406), `Content-Type: application/json`, `Authorization`. Sau `initialize` thì thêm `Mcp-Protocol-Version` đã thoả thuận. HTTP 202 không có body là thành công với notification. Response 4xx/5xx có body JSON-RPC thì chuyển nguyên cho client.
- Đọc lại `endpoint.json` khi gặp lỗi kết nối hoặc 401. Retry với backoff 250 ms → 4 s, tổng cộng tối đa 10 s, **chỉ khi request chắc chắn chưa tới server** (`ECONNREFUSED`, `ENOENT` của endpoint, 401 do token cũ). Timeout, reset hay mất kết nối giữa chừng thì **không retry** và trả về lỗi, vì tool ghi có thể đã chạy rồi. `expectedHash` cho phép agent đọc lại rồi thử lại an toàn. Hết thời gian thì trả về JSON-RPC error rõ ràng: "Slidev Studio chưa chạy hoặc chưa bật MCP".
- Khi `initialize`, so `protocolVersion` và `version` của app với shim, lệch major thì báo lỗi.
- Đóng gói: `extraResources` → `mcp/shim.cjs`. Settings có đoạn config sẵn để copy cho từng client:
  - Claude Code [C11]: `claude mcp add slidev-studio -e ELECTRON_RUN_AS_NODE=1 -- "<exe>" "<resources>/mcp/shim.cjs"`
  - Codex: `~/.codex/config.toml` → `[mcp_servers.slidev-studio]` có `command`, `args`, `env`
  - Antigravity: `mcp_config.json` có `command`, `args`, `env`. **Cần kiểm tra trên bản Antigravity thật** trước khi ghi vào UI.

## 9. Tiêu chí nghiệm thu, mỗi tiêu chí gắn với một kiểm tra

| # | Tiêu chí | Kiểm tra |
|---|---|---|
| A1 | Editor không ghi đè thay đổi từ bên ngoài khi đang có nháp; `fs:writeFile` có `expectedStamp` lệch thì nhận `STALE` | `documentStore.test.ts`, `fsOperations.test.ts` (0.1) |
| A2 | File sạch tự reload khi đổi trên đĩa; 2 file đổi trong cùng một cửa sổ debounce đều được báo | `editorLifecycle.test.tsx`, `fsOperations.test.ts` |
| A2b | Thoát app khi đang conflict thì luôn hỏi người dùng, không ghi đè và không mất nháp | `closeCoordinator.test.ts`, `documentStore.test.ts` |
| A3 | Không có token, sai token, token cũ sau khi xoay, có `Origin` hoặc sai `Host` đều nhận 401/403; `GET`/`DELETE` nhận 405 | `tests/mcpHost.test.ts` (HTTP thật trên port ngẫu nhiên) |
| A4 | Từ chối ở mọi tool: path có `..`, path tuyệt đối, path tới **project khác**, `configDir`/`endpoint.json`, symlink trỏ ra ngoài, `.git/`, `.env` | `tests/mcpTools.test.ts` |
| A5 | `list_slides` khớp `parseSlideIndex` trên deck bench, kể cả `src:` | `tests/mcpTools.test.ts` |
| A6 | `update_slide`: `expectedHash` lệch thì nhận `STALE`; file dirty thì nhận `EDITOR_DIRTY`; thay đúng range kể cả khi có frontmatter riêng của slide, giữ nguyên `---`, slide `src:` ghi vào file đích, slide 1 bị từ chối; 2 lần ghi song song cùng `expectedHash` thì đúng 1 lần thành công | `tests/mcpTools.test.ts` |
| A6b | `allowWrite=false` thì tool ghi bị từ chối; request đồng thời thứ 5 nhận `BUSY`; body > 2 MB nhận 413; tool quá timeout trả về lỗi có mã mà server vẫn sống | `tests/mcpHost.test.ts` |
| A7 | Client SDK gọi qua shim → host, app restart (port và token đổi) giữa hai lần gọi, lần gọi thứ hai vẫn thành công sau retry; timeout giữa chừng thì **không** retry | `tests/mcpShim.test.ts` (spawn shim bằng Node, host chạy trong test) |
| A8 | Shim không in gì ra stdout ngoài JSON-RPC | `tests/mcpShim.test.ts` |
| A9 | MCP tắt (mặc định) thì không có port nào mở | `tests/mcpHost.test.ts` |
| A10 | `screenshot_slide` trả về PNG cho deck fixture đang chạy | Playwright e2e `tests/e2e/mcp.spec.ts` |
| A11 | Kết nối thật từ Claude Code và Codex: list → read → update → wait_for_compile → screenshot | Kiểm tra tay, ghi kết quả vào PR |
| A12 | Độ trễ `read_slide` qua shim dưới 30 ms (p95, deck 109 KB) | Script bench nhỏ, ghi số vào PR |

Cổng cuối: `npm test`, `npm run typecheck`, `npm run lint`, `npm run test:e2e` (qua test-runner); reviewer tập trung vào **security** (transport/auth/path) và **data integrity** (draft/conflict).

## 10. Thứ tự thực hiện

1. **[XONG, commit `871c660` trên `feat/mcp-server`]** Bước 0 (A1, A2, A2b) cùng `fileMutex`. Các phần đã có, các bước sau dùng lại:
   - `withFileLock` (`electron/utils/fileMutex.ts`)
   - `guardedWrite` và `UNKNOWN_STAMP` (`electron/utils/guardedWrite.ts`): compare-and-swap theo stamp, kiểm tra kích thước sau khi ghi
   - `assertStamp`, `readStamp`, `isFileStamp` (`electron/utils/staleCheck.ts`)
   - `createPathBatcher` (`electron/utils/pathBatcher.ts`)
   - `fs:watchDocuments`
   - `DocumentStore`: `checkDisk`, `resolveConflict`, `conflict`
   - `STALE_FILE_ERROR` và `isStaleFileError` (`shared/documents.ts`)

   Gate lúc commit: vitest 262/262, typecheck sạch, lint 0 lỗi. reviewer: PASS-WITH-NOTES, MUST-FIX đã sửa.

   Note còn mở, không chặn: (a) `checkOpen` chưa có ai gọi, tab dirty không hiển thị chỉ dựa vào watcher; (b) file bị xoá bên ngoài thì "Lấy bản trên đĩa" báo lỗi đọc; (c) khoá theo file trên macOS phân biệt hoa thường; (d) chưa kiểm tra tay trong app thật.
2. Test bảo mật (A3, A4, A6b, A9) do test-writer viết trước, rồi đến `host.ts`, `endpoint.ts`, `projectPath.ts` và settings.
   - **[XONG một phần] `electron/mcp/projectPath.ts` (A4).** API là `resolveProjectPath({ projectRoot, deniedRoots }, relative)`. Hàm trả về path tuyệt đối đã canonical, sai thì ném lỗi `PATH_DENIED: …`.
     - Chỉ nhận path tương đối.
     - Theo symlink rồi mới kiểm tra.
     - Chặn `..`, path tuyệt đối, path dạng ổ đĩa và UNC, ký tự NUL, `.git`, `.env*`, chính thư mục gốc của project, và mọi `deniedRoots`.
     - So sánh không phân biệt hoa thường trên darwin và win32.
     - Có 25 test trong `tests/mcpProjectPath.test.ts`.
     - Hàm thuần, không import Electron. **Người gọi phải tự lấy `projectRoot` từ `projectStore.getProject(projectId)`**, và truyền `deniedRoots = [projectStore.getConfigDir(), app.getPath('userData')]`.
   - **[XONG `2344008`] Settings `mcp: { enabled: false, port: 47821, allowWrite: false }`.**
     - Sanitizer: chỉ nhận boolean thật; port là số nguyên trong khoảng 1024–65535.
     - Settings có panel "Agent (MCP)" tối thiểu. Đoạn config mẫu và nút xoay token thuộc bước 7.
     - Test: `tests/mcpSettings.test.ts`.
   - **[XONG `419af91`] `electron/mcp/endpoint.ts`.**
     - `publishEndpoint({ configDir, port, appVersion })` ghi `<configDir>/mcp/endpoint.json` (mode 0600, qua file tạm cũng 0600) gồm `{ url, healthUrl, token, instanceId, pid, appVersion, protocol: 1 }`. Token 256 bit và instanceId được tạo mới ở mỗi lần gọi.
     - `removeEndpoint` chỉ xoá file nếu instanceId khớp.
     - `tokenMatches(token, authorizationHeader)` so sánh bằng `timingSafeEqual`.
     - Test: `tests/mcpEndpoint.test.ts`.
   - **[XONG `068df76` + commit runtime kế tiếp] Host, runtime và phần nối vào main. Bước 2 coi như xong, chỉ còn `mcp.ipc.ts` (chuyển sang bước 7).**
     - SDK `@modelcontextprotocol/sdk@1.32.2`, `zod@4.6.7`. Import dùng đường dẫn `…/server/mcp.js` và `…/server/streamableHttp.js`.
     - `electron/mcp/host.ts`: `createMcpHost({ token, instanceId, createServer, maxConcurrent=4, maxBodyBytes=2MB })` → `{ listen, close, setToken, setInstanceId, address }`. Test A3/A6b (21 test, có cả bài dùng SDK client thật) trong `tests/mcpHost.test.ts`.
     - `electron/mcp/runtime.ts`: `startMcpRuntime({ settings, configDir, appVersion, createServer(context) })` trả về `null` khi tắt (A9). Port bận thì dùng port 0. Gọi `publishEndpoint`, rồi `setToken`. Test trong `tests/mcpRuntime.test.ts`.
     - `electron/mcp/server.ts`: `createStudioServer(context, appVersion)`. **Hiện CHƯA CÓ TOOL nào**, bước 3 sẽ đăng ký tool ở đây. `context.allowWrite` dùng cho tool ghi.
     - `electron/main.ts`: `startMcp()` chạy sau khi đăng ký IPC (lỗi chỉ ghi `diag`, không làm hỏng app). `closeCoordinator` gọi `mcpRuntime.stop()` đầu tiên.
     - Đã sửa: `tokenMatches` từ chối token rỗng. Trước đó, trong khoảng ngắn trước khi gán token, `Bearer ` (rỗng) sẽ lọt qua.
     - Settings đổi thì phải khởi động lại app mới có hiệu lực. Xoay token và đoạn config mẫu thuộc bước 7.
   - **(Ghi chú cũ, chỉ để tham khảo)**
     - Cài `@modelcontextprotocol/sdk` và `zod`.
     - Viết test A3, A6b trước (`tests/mcpHost.test.ts`, HTTP thật trên port 0), rồi code `electron/mcp/host.ts`: `createMcpHost({ token, allowWrite, registerTools })` trả về `{ listen(port), close() }`.
     - Thứ tự kiểm tra request: path và method (chỉ `POST /mcp`, cùng `GET /mcp/health` không cần token và chỉ trả về `{ instanceId }`; các trường hợp khác 404/405) → `Host` phải là `127.0.0.1:<port>` hoặc `localhost:<port>` → có `Origin` thì 403 → `tokenMatches` (sai thì 401) → body > 2 MB thì 413 → quá 4 request đồng thời thì 503 `BUSY`.
     - Mỗi request tạo mới `McpServer` và `StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`.
     - Sau đó viết `electron/ipc/mcp.ipc.ts` và nối vào `main.ts`: khởi động sau khi đăng ký IPC, chỉ khi `settings.mcp.enabled` (A9); port bận thì dùng `get-port`; gọi `publishEndpoint`; khi thoát, đóng server và gọi `removeEndpoint` trong `closeCoordinator` trước `processManager.stopAll`.
     - `deniedRoots` cho `resolveProjectPath` là `[projectStore.getConfigDir(), app.getPath('userData')]`.
3. Các tool pha 1 cùng getter compile error trong `processManager` (A5).
   - **[XONG `9b4749d`]** Đã đăng ký 7 tool chỉ đọc (không chụp), giới hạn theo project và có timeout. Kiểm tra A4/A5 và timeout A6b trong `tests/mcpTools.test.ts`.
4. Shim và đóng gói (A7, A8); kiểm tra trên bản `electron-builder --dir` đã đóng gói.
   - **[XONG `1c5608d`]** Shim stdio, kiểm tra A7/A8 và chạy shim bằng binary Electron đã đóng gói (`npm run build:unpack`).
5. `PreviewCapture` (A10).
   - Bỏ qua theo phạm vi ticket (cần Electron có giao diện).
6. Pha 2: `DraftRegistry`, tool ghi, `wait_for_compile` (A6), gắn với `allowWrite`.
   - **[XONG `b5cc970`]** Draft registry, tool ghi có guard và checkpoint compile; kiểm tra A6 và phần từ chối ghi A6b trong `tests/mcpTools.test.ts`.
   - **[SỬA `e707a0f`]** `update_slide` giữ dòng trống sau dấu phân cách slide thường và xuống dòng trước dấu phân cách tiếp theo. Test SDK bao phủ slide cạnh `src:`, slide rỗng, frontmatter, slide đầu và cuối.
   - **[SỬA `0fd4f54`]** Preview khởi chạy mặc định với `--log info` để nhận sự kiện HMR cho `wait_for_compile`. Giữ mức log do người dùng đặt; mức thấp hơn có thể làm timeout khi HMR thành công. Khởi động lại preview đang chạy để dùng mặc định mới.
   - **[SỬA `196fbde`]** Gộp log HMR/compile trong cửa sổ yên 500 ms; lỗi transform hoặc reload trong cùng đợt được ưu tiên hơn HMR. Chốt lỗi đã nhận trước khi lấy checkpoint ghi mới để không trả lại lỗi cũ. Hai ca hồi quy nằm trong `tests/processManager.test.ts`.
7. UI Settings: bật/tắt, xoay token, đoạn config cho từng client, badge kết nối.
   - **[XONG `ede8120`]** Bật/tắt MCP không cần khởi động lại, xoay token, sao chép cấu hình Claude Code/Codex và hiển thị lần gọi gần nhất. Kiểm tra điều khiển trong `tests/mcpControls.test.ts`.
   - **TIẾP THEO:** giữ PR #5 ở dạng draft, kiểm tra lại vòng lặp MCP ghi lỗi Vue → nhận `error` → sửa → nhận `ok` trên preview Electron đóng gói và theo dõi CI/review.
8. A11 và A12, cổng cuối, reviewer.
   - Bỏ qua theo phạm vi ticket. Không chạy Electron e2e.

## 11. Rủi ro còn lại

- **RunAsNode**: nếu sau này bật Electron fuses để hardening (tắt RunAsNode) thì shim v1 hỏng. Khi đó chuyển sang shim Rust.
- **Offscreen BrowserWindow** thêm khoảng 50–100 MB RAM khi đang chụp. Đã giảm nhẹ bằng cách đóng khi idle 60 s.
- **Agent sửa file trực tiếp**, không qua MCP: bước 0 bảo vệ phía editor, nhưng MCP không kiểm soát được những lần ghi này.
- **Cấu hình MCP của Antigravity** chưa được kiểm chứng.
- **Nhiều agent cùng ghi một file**: `expectedHash` chặn được. Agent bị từ chối thì phải đọc lại.
- **Token lưu dạng plaintext** trong file `0600`. Tương đương cách các CLI khác lưu credential local. Không dùng `safeStorage`, vì shim chạy ngoài app và không giải mã được.
