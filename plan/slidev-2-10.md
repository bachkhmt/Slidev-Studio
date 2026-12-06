# Báo cáo Audit & Kế hoạch cải thiện hiệu năng / quản lý — Slidev Studio

*Ngày review: 02/10/2026 · Phạm vi: đọc kỹ main process (services, IPC, utils) và các thành phần renderer trọng yếu; các phần còn lại chỉ lướt hoặc chưa đọc (xem mục 6).*

---

## 1. Tổng quan

- **Stack**: Electron 31 + electron-vite + React 18 + TypeScript + Tailwind + Monaco Editor; điều khiển Slidev CLI qua `execa`; có module cộng tác GitHub (tự gọi `git` qua `execa`).
- **Quy mô**: 78 file TS/TSX (khoảng 10.000 dòng, chưa tính `electron/templates/`), 12 file test (~970 dòng). File lớn nhất: `ProjectWorkspace.tsx` (796 dòng), `processManager.ts` (605), `projectStore.ts` (586), `webview-preload.ts` (529).
- **Kiểm tra tự động đã chạy được**:
  - Parse cú pháp toàn bộ 78 file TS/TSX bằng TypeScript compiler API: **0 lỗi cú pháp**.
  - `npm install` thất bại (HTTP 403 từ registry trong môi trường review) → **không chạy được** `npm run lint`, `typecheck`, `build`, `test`. Mọi phát hiện bên dưới **dựa trên đọc code**, chưa đo bằng profiler hay chạy app thật. Các con số hiệu năng chỉ là nhận định; mỗi mục hiệu năng đều có "cách xác nhận" để bạn tự đo trước và sau khi sửa.
- **Cách đọc báo cáo này**: bạn yêu cầu kế hoạch cải thiện **hiệu năng** và **quản lý**. "Quản lý" ở đây mình hiểu gồm: quản lý tiến trình/tài nguyên (dev server, cổng, log), quản lý dự án và file, quản lý cấu hình/dữ liệu, và quản lý chất lượng mã nguồn (lint, test, CI, cấu trúc code). Nếu bạn muốn nghĩa khác (ví dụ quản lý công việc/nhóm), báo lại để mình điều chỉnh.

## 2. Tóm tắt vấn đề

| Mức độ | Số lượng | Ghi chú |
|---|---|---|
| Critical | 0 | Không thấy lỗi làm sập app hoặc lỗ hổng khai thác trực tiếp |
| High | 3 | Mất dữ liệu cấu hình, editor phụ thuộc CDN, re-render toàn workspace |
| Medium | 12 | Hiệu năng, quản lý tài nguyên, mô hình tin cậy, tech debt |
| Low | 6 | Tối ưu nhỏ, độ bền trên Windows, bí mật lưu thô |
| **Tổng** | **21** | |

Danh sách theo mã: **H1–H3** (High), **M1–M12** (Medium), **L1–L6** (Low). Mỗi mục có một **Prompt P#**; số P# là thứ tự nên làm (không trùng với thứ tự mức độ).

## 3. Lộ trình đề xuất (thứ tự thực hiện)

Ước lượng công: **S** < nửa ngày · **M** 0,5–2 ngày · **L** > 2 ngày (cho một người, đã có AI hỗ trợ).

| Giai đoạn | Prompt | Mã lỗi | Việc chính | Công | Phụ thuộc |
|---|---|---|---|---|---|
| 0. Lưới an toàn | P1 | M10a | Bật ESLint thật, thêm CI, viết test cho `projectStore`, `processManager`, `pathGuard`, `installQueue` | M | — |
| 1. An toàn dữ liệu & độ tin cậy | P2 | H3 | Ghi `projects.json` atomic, khôi phục khi hỏng, flush khi thoát | S | P1 (test) |
| | P3 | H1 | Đóng gói Monaco cục bộ + CSP, chạy được offline | M | — |
| | P4 | M1 | Chặn mở/ghi file nhị phân hoặc quá lớn trong editor | S | — |
| 2. Hiệu năng render | P5 | H2 | Tách store log khỏi status, `memo` cho các pane nặng | M | — |
| | P6 | M7 | Bỏ re-render theo từng phím trong `EditorPane` | M | P5 |
| 3. Quản lý tiến trình | P7 | M2 | Giới hạn số dev server song song, khởi động lười, tự dừng tab nền | M | P5 |
| | P8 | M4, L6 | Hàng đợi hộp thoại tin cậy, sửa thứ tự đóng tab | S | — |
| | P9 | M3 | Áp dụng "tin cậy" cho cả `start`/`export` | M | P8 |
| | P10 | M8 | Export/scaffold có timeout, huỷ, khoá, rollback | M | — |
| | P16 | L1, L2 | Sửa runner dự phòng và reaper trên Windows | S | — |
| 4. Quản lý file & dự án | P11 | M6 | Cây thư mục tải lười + file watcher | M | — |
| | P12 | M12 | Làm sạch danh sách dự án (bỏ khỏi danh sách ≠ xoá thư mục) | M | — |
| | P13 | M12 | Thao tác file trong cây (tạo/đổi tên/xoá) | M | P11 |
| 5. Cộng tác & quan sát | P14 | M5 | Giảm số lần spawn `git` khi autosave và polling | M | P1 |
| | P15 | M9 | Logger có xoay vòng, tôn trọng `logLevel` | S | — |
| | P17 | L3 | Bảo vệ mật khẩu remote | S | — |
| | P18 | L4, L5 | Tối ưu nhỏ (realpath đồng bộ, đọc cả file, interval 500 ms, console) | S | P5 |
| 6. Tái cấu trúc | P19 | M10b | Tách `ProjectWorkspace`, `projectStore` | L | P1, P2, P5, P6, P11 |
| | P20 | M11 | Nâng Electron, ký ứng dụng, cập nhật | M | P1 (CI) |

### Cách đo trước/sau (nên làm trước P5)

Chưa có số đo nào trong báo cáo này, nên hãy ghi baseline để biết mỗi bước có hiệu quả không:

1. **Render**: mở React DevTools Profiler, mở dự án có ≥ 30 slide, gõ liên tục 10 giây trong editor khi dev server đang chạy. Ghi số lần render của `ProjectWorkspace`, `EditorPane`, `PreviewPane`.
2. **Bộ nhớ/tiến trình**: mở 4 tab dự án cùng lúc, đọc tổng RAM của các tiến trình `node`/`slidev` trong Task Manager hoặc Activity Monitor.
3. **Khởi động**: thời gian từ lúc mở app đến lúc editor gõ được (chạy một lần có mạng, một lần ngắt mạng).
4. **Main process**: ghi thời gian `fs:listTree` trên thư mục có > 2.000 file (ví dụ `public/` nhiều ảnh).

---

## 4. Danh sách vấn đề (sắp theo mức độ giảm dần)

### [High] H1 — Monaco Editor được nạp từ CDN lúc chạy; app không soạn thảo được khi offline

- **Nhóm**: Performance / Reliability (kèm Security)
- **Vị trí**: `src/components/EditorPane.tsx` dòng 2 (import `@monaco-editor/react`) và dòng 387–391 (`<Editor … />`); `index.html` (không có Content-Security-Policy); `package.json` (không có `monaco-editor`); không có lệnh `loader.config(...)` nào trong `src/` (đã grep).
- **Mô tả**: theo mặc định, `@monaco-editor/react` tải Monaco từ CDN (jsDelivr) khi component được mount. Trong một ứng dụng desktop, điều này nghĩa là editor phụ thuộc Internet và phụ thuộc bên thứ ba. Renderer của app lại có `sandbox: false` và preload mở nhiều API (`electron/main.ts` dòng 122–131), nên mã tải từ CDN chạy trong ngữ cảnh khá đặc quyền, và `index.html` không có CSP để chặn.
- **Ảnh hưởng**: offline (lớp học, hội trường, mạng chặn CDN) → khung editor kẹt ở trạng thái "Loading…" dù dev server chạy bình thường; mỗi lần khởi động lạnh phải tải vài MB; rủi ro chuỗi cung ứng nếu CDN bị xâm phạm.
- **Cách xác nhận** (chưa chạy được app trong lúc review): ngắt mạng → mở dự án → quan sát editor; hoặc mở DevTools → Network → thấy request tới `cdn.jsdelivr.net`.

**Kế hoạch sửa:**
1. Thêm `monaco-editor` vào `dependencies`; tạo `src/lib/monacoSetup.ts` gọi `loader.config({ monaco })` (từ `@monaco-editor/react`) và khai báo `self.MonacoEnvironment.getWorker` dùng worker của Vite (`?worker`).
2. Chỉ nạp ngôn ngữ cần dùng (markdown, html cho `.vue`, json, typescript/javascript, css, yaml) để giảm kích thước bundle.
3. Import `monacoSetup` một lần ở `src/main.tsx`.
4. Thêm CSP vào `index.html` (cho phép `worker-src blob:`, font/ảnh `data:`; xử lý script inline ở đầu `index.html` bằng hash hoặc chuyển ra file riêng) và kiểm tra cả chế độ dev (`electron-vite dev` cần websocket HMR).
5. Kiểm tra bằng cách ngắt mạng và build bản đóng gói.

**Prompt P3 — đưa cho AI để sửa:**
````text
Bối cảnh: dự án Electron + React + Vite (electron-vite) tên "Slidev Studio". File `src/components/EditorPane.tsx` dùng `import Editor from '@monaco-editor/react'` (dòng 2) và render `<Editor height="100%" path={filePath} defaultLanguage={language} value={content} ... />` (dòng 387-391). Hiện KHÔNG có `loader.config(...)` ở đâu trong `src/`, và `package.json` không có `monaco-editor`, nên Monaco bị tải từ CDN jsDelivr lúc chạy. Hậu quả: offline thì editor kẹt "Loading...". `index.html` cũng không có Content-Security-Policy, trong khi BrowserWindow ở `electron/main.ts` dòng 121-131 dùng `sandbox: false`, `contextIsolation: true`, `webviewTag: true`.

Yêu cầu:
1. Thêm `monaco-editor` vào `dependencies` trong package.json (chọn phiên bản tương thích với `@monaco-editor/react` ^4.6.0).
2. Tạo `src/lib/monacoSetup.ts`: `import * as monaco from 'monaco-editor'` (hoặc `monaco-editor/esm/vs/editor/editor.api` + chỉ các contribution cần thiết cho: markdown, html (dùng cho .vue), json, typescript/javascript, css, yaml); cấu hình `self.MonacoEnvironment = { getWorker }` dùng worker của Vite (`import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker'` và worker json/css/html/ts tương ứng); gọi `loader.config({ monaco })` từ '@monaco-editor/react'.
3. Import `./lib/monacoSetup` một lần trong `src/main.tsx` trước khi render.
4. Thêm CSP `<meta http-equiv="Content-Security-Policy">` vào `index.html`: default-src 'self'; script-src 'self' (+ hash cho script inline đầu file đọc `studio-theme-cache`, hoặc chuyển script đó thành file riêng); style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; font-src 'self' data:; img-src 'self' data:; connect-src 'self' (+ ws://localhost:* và http://localhost:* CHỈ khi chạy dev). Đảm bảo `npm run dev` (electron-vite dev, HMR) vẫn chạy được.
5. Không đổi props/hành vi của EditorPane (autosave, guard markdown, reveal, markers, theme `defineTheme`).
Ràng buộc: giữ nguyên `getLanguageByPath`; không đổi API IPC; bundle không được kéo toàn bộ ngôn ngữ của Monaco nếu không cần.
Kiểm chứng: (a) `npm run typecheck` và `npm run build` pass; (b) ngắt mạng, chạy bản build, mở một dự án -> editor hiển thị và gõ được; (c) DevTools -> Network không còn request tới cdn.jsdelivr.net; (d) báo cáo kích thước bundle renderer trước/sau.
````

---

### [High] H2 — Mỗi lô log (100 ms) làm re-render toàn bộ `ProjectWorkspace`, kể cả khi console đang đóng

- **Nhóm**: Performance
- **Vị trí**: `src/pages/ProjectWorkspace.tsx` dòng 66–77 (`useProcessSnapshot` + `useMemo` có phụ thuộc `processSnapshot.logs`), dòng 631–635 (badge đếm log), dòng 706–707 (`EditorPane` nhận callback inline); `src/state/processStore.ts` dòng 37–47 (`appendLogs` tạo mảng mới mỗi lô); `electron/services/processManager.ts` dòng 124–131 (gom và gửi log mỗi 100 ms).
- **Mô tả**: `ProjectWorkspace` đăng ký nhận toàn bộ snapshot (`status` + `logs` + `compileError`) của dự án. Mỗi khi dev server in log (và Vite in log rất nhiều khi HMR hoặc biên dịch), `processStore.appendLogs` tạo snapshot mới → `useSyncExternalStore` kích hoạt render lại toàn bộ `ProjectWorkspace`, kéo theo `FileTree`, `EditorPane`, `PreviewPane`, `ExportDialog`. Các pane này không bọc `React.memo`, và nhiều prop là hàm inline (ví dụ `onFileChange` ở dòng 707) nên có bọc memo cũng không hiệu quả nếu không sửa. Trong khi đó chỉ `ProcessConsole` (chỉ mount khi console mở) và một con số badge thật sự cần `logs`.
- **Ảnh hưởng**: khi người dùng đang gõ, HMR sinh log, workspace render tới ~10 lần/giây; editor và webview bị giật hơn mức cần thiết, tốn CPU/pin. Đây là nhận định từ đọc code, cần Profiler để xác nhận mức độ.
- **Cách xác nhận**: React DevTools Profiler → "Record why each component rendered" → gõ trong editor khi server đang chạy; số commit/giây của `ProjectWorkspace` sẽ gần 10 nếu log liên tục.

**Kế hoạch sửa:**
1. Tách `processStore` thành hai kênh đăng ký: `status/compileError` và `logs`; thêm `useProcessStatus(projectId)` và `useProcessLogs(projectId)`, cùng `useLogCount(projectId)` (chỉ re-render khi số lượng đổi, có thể throttle 250 ms).
2. Bỏ `logs` khỏi `currentTab` trong `ProjectWorkspace`; `ProcessConsole` tự gọi `useProcessLogs`; nút Console tách thành component nhỏ `ConsoleToggle` tự gọi `useLogCount`.
3. Bọc `React.memo` cho `EditorPane` (đã có `forwardRef`, dùng `memo(forwardRef(...))`), `PreviewPane`, `FileTree`; ổn định các callback bằng `useCallback`.
4. (Tuỳ chọn) trong store, dùng bộ đệm vòng thay vì `[...previous.logs, ...fresh].slice(-1500)` mỗi lô.
5. Đo lại bằng Profiler: mục tiêu là `EditorPane` render 0 lần khi chỉ có log mới đến.

**Prompt P5 — đưa cho AI để sửa:**
````text
Bối cảnh: app Electron + React 18 (dự án "Slidev Studio"). Vấn đề hiệu năng: component `ProjectWorkspace` (src/pages/ProjectWorkspace.tsx) re-render mỗi khi có log mới từ dev server, vì:

```ts
// src/pages/ProjectWorkspace.tsx dòng 66-77
const processSnapshot = useProcessSnapshot(selectedTab?.project.id)
const liveStatus = processSnapshot.status
const currentTab = useMemo(() => selectedTab ? {
  ...selectedTab,
  status: liveStatus?.status || selectedTab.status,
  /* ... */
  logs: processSnapshot.logs
} : selectedTab, [selectedTab, liveStatus, processSnapshot.logs])
```
và `src/state/processStore.ts` dòng 37-47:
```ts
public appendLogs(projectId: string, logs: LogEntry[]): void {
  /* ... lọc theo seq ... */
  const merged = [...previous.logs, ...fresh].slice(-1500)
  this.update(projectId, { ...previous, logs: merged })
}
```
Main process (electron/services/processManager.ts dòng 124-131) gửi lô log mỗi 100 ms, nên workspace (kèm FileTree, EditorPane, PreviewPane) render lại ~10 lần/giây khi server in log. Chỉ `ProcessConsole` (chỉ mount khi console mở, xem `{isConsoleOpen && <ProcessConsole .../>}` ở cuối file) và badge `currentTab.logs.length` (dòng ~631) thật sự cần logs.

Yêu cầu:
1. Trong `processStore.ts`: tách listener thành hai kênh độc lập theo projectId: (a) status + compileError, (b) logs. Thêm hooks `useProcessStatus(projectId)` (trả về `{status, compileError}`), `useProcessLogs(projectId)` (trả về mảng log) và `useLogCount(projectId)` (trả về số, dùng `useSyncExternalStore` với snapshot là number, ổn định theo giá trị). Giữ nguyên API hiện có (`setStatus`, `appendLogs`, `setCompileError`, `clearCompileError`, `dismissCompileError`, `clearLogs`, `getSnapshot`) để không vỡ chỗ khác (App.tsx dùng setStatus/appendLogs/setCompileError/clearCompileError/getSnapshot).
2. Trong `ProjectWorkspace.tsx`: bỏ `logs` khỏi `currentTab`; thay `useProcessSnapshot` bằng `useProcessStatus`; tách nút Console (dòng ~620-636) thành component `ConsoleToggle` tự gọi `useLogCount`; `ProcessConsole` tự gọi `useProcessLogs(projectId)` thay vì nhận `logs` qua props (cập nhật props và chỗ dùng).
3. Bọc `React.memo` cho `EditorPane` (hiện là `forwardRef` -> dùng `memo(forwardRef(...))`, nhớ giữ `displayName`), `PreviewPane`, `FileTree`. Ổn định callback truyền xuống bằng `useCallback`: `onFileChange` (dòng ~707), `onSelectFile` (dòng ~694), `onRestoreComplete`, `onRetry`, `onOpenConsole`, `onDismissCompileError`, `onGotoError`.
4. Không đổi hành vi hiển thị, không đổi IPC, không đổi type `OpenTab` export (App.tsx import nó).
Kiểm chứng: `npm run typecheck`, `npm test` pass. Mô tả cách đo bằng React Profiler: khi dev server chỉ in log, `EditorPane`/`PreviewPane`/`FileTree` phải render 0 lần; số commit của `ProjectWorkspace` giảm rõ rệt. Ghi lại số liệu trước/sau.
````

---

### [High] H3 — `projects.json` ghi không nguyên tử; file hỏng bị âm thầm thay bằng danh sách rỗng; cấu hình đang chờ lưu bị mất khi thoát

- **Nhóm**: Logic bug / Data loss
- **Vị trí**: `electron/services/projectStore.ts` dòng 96–102 (`save` dùng `fs.writeJsonSync` trực tiếp), dòng 55–94 (`init`, khối `catch` ở dòng 91–93), dòng 217–223 (`scheduleSettingsSave` trễ 300 ms); `electron/main.ts` dòng 209–220 (`before-quit` không flush).
- **Mô tả**: (1) `writeJsonSync` ghi đè trực tiếp file đích; nếu app bị kill, mất điện hoặc đầy đĩa giữa chừng, file có thể bị cắt cụt. (2) Khi `JSON.parse` lỗi ở lần khởi động sau, `init()` chỉ `console.error` và giữ dữ liệu mặc định trong bộ nhớ; ngay lần `save()` kế tiếp (thêm một dự án, đổi cổng…), file hỏng bị ghi đè bằng danh sách rỗng, mất toàn bộ danh sách dự án và cài đặt, không có bản sao lưu (chỉ có `.bak-v1` cho lần migrate). (3) `updateSettings` chỉ hẹn giờ 300 ms để lưu; nếu người dùng đổi cài đặt rồi thoát ngay, `app.exit(0)` không chờ nên thay đổi bị mất.
- **Ảnh hưởng**: mất danh sách dự án (không mất thư mục thật nhưng người dùng phải thêm lại từng dự án, mất `trusted`, `preferredPort`); đổi cài đặt "không ăn" sau khi thoát nhanh. Khả năng xảy ra thấp nhưng hậu quả lớn và cách sửa rẻ.
- **Ghi chú**: repo đã có sẵn `atomicWriteFile` (`electron/utils/atomicWrite.ts`) và `pidRegistry.write` dùng mẫu tmp + rename; `projectStore` chưa dùng.

**Kế hoạch sửa:**
1. Ghi theo mẫu: ghi ra `projects.json.tmp-<pid>` → `fsync` → `rename` đè lên file đích; trước khi ghi, giữ lại bản `projects.json.bak` của lần đọc/ghi thành công gần nhất.
2. Khi `JSON.parse` lỗi: đổi tên file hỏng thành `projects.json.corrupt-<timestamp>`, thử nạp `.bak`, nếu không có thì khởi tạo mới nhưng **thông báo** cho renderer (cùng cơ chế như `settings:import-warnings`).
3. Thêm `flushSync()` (huỷ timer và ghi ngay), gọi trong `before-quit`, `cleanupOnSignal`, `process.on('exit')`.
4. Cho phép tiêm `configDir` qua constructor (mặc định `~/.slidev-studio`) để viết test với thư mục tạm.

**Prompt P2 — đưa cho AI để sửa** (nên làm sau P1 để có test chạy được):
````text
Bối cảnh: file `electron/services/projectStore.ts` (class ProjectStore, singleton `export const projectStore = new ProjectStore()`) lưu danh sách dự án + cài đặt vào `~/.slidev-studio/projects.json`.

Hiện trạng (trích):
```ts
// dòng 96-102
private save(): void {
  try { fs.writeJsonSync(this.configPath, this.data, { spaces: 2 }) }
  catch (err) { console.error('Failed to save project store:', err) }
}
// init(): dòng 91-93
} catch (err) { console.error('Failed to initialize project store:', err) }   // giữ dữ liệu mặc định; lần save() sau sẽ ghi đè file hỏng
// dòng 217-223
private scheduleSettingsSave(): void {
  if (this.settingsSaveTimer) clearTimeout(this.settingsSaveTimer)
  this.settingsSaveTimer = setTimeout(() => { this.settingsSaveTimer = null; this.save() }, 300)
}
```
`electron/main.ts` dòng 209-220: `app.on('before-quit', ...)` chỉ gọi `processManager?.stopAll()` rồi `app.exit(0)`; không flush cấu hình. Đã có mẫu ghi tmp+rename ở `electron/services/pidRegistry.ts` (hàm `write`) và `electron/utils/atomicWrite.ts` (bất đồng bộ).

Yêu cầu:
1. `save()` phải ghi nguyên tử và đồng bộ: ghi ra file tạm cùng thư mục (`projects.json.tmp-${process.pid}`), `fsync` (mở fd, `fs.fsyncSync`), rồi `fs.renameSync` đè file đích. Trước khi đè, nếu file đích hợp lệ thì copy thành `projects.json.bak` (giữ 1 bản mới nhất). Lỗi ghi phải được lưu lại (ví dụ `this.lastSaveError`) và phát sự kiện/ghi `diag` để UI biết, không chỉ console.error.
2. `init()`: khi file tồn tại nhưng parse lỗi hoặc sai cấu trúc: đổi tên thành `projects.json.corrupt-<ISO-timestamp>`, thử nạp `projects.json.bak`; nếu cũng hỏng thì khởi tạo mặc định. Trong mọi trường hợp lưu một cảnh báo (`this.startupWarnings: string[]`) và thêm method `consumeStartupWarnings()`; hiển thị cảnh báo qua IPC hiện có (ví dụ gửi kênh `settings:import-warnings` hoặc tạo kênh mới `store:warning`) khi cửa sổ sẵn sàng.
3. Thêm `flushSync(): void` (huỷ `settingsSaveTimer` nếu có và gọi `save()` ngay nếu có thay đổi chưa lưu — thêm cờ `dirty`). Gọi `flushSync()` trong `before-quit` (trước `app.exit(0)`), trong `cleanupOnSignal` và trong handler `process.on('exit')` ở `electron/main.ts`.
4. Cho phép tiêm đường dẫn: `constructor(configDir = path.join(os.homedir(), '.slidev-studio'))`; vẫn export singleton mặc định; export thêm `class ProjectStore` để test. Đừng đổi hành vi migrate v1->v2, dedupe dự án theo `samePath`, hay `.bak-v1`.
5. Viết test vitest trong `tests/projectStore.test.ts` dùng thư mục tạm (không đụng ~/.slidev-studio thật): (a) file hỏng -> được đổi tên `.corrupt-*`, nạp `.bak` nếu có, có warning; (b) mô phỏng crash giữa lúc ghi (file tmp còn sót) -> init không bị ảnh hưởng; (c) `updateSettings` rồi `flushSync()` -> file chứa giá trị mới; (d) không có gì thay đổi khi dữ liệu hợp lệ.
Ràng buộc: không đổi định dạng JSON; không đổi chữ ký các method public đang được `projects.ipc.ts`/`settings.ipc.ts` dùng; không thêm dependency.
Kiểm chứng: `npm run typecheck` và `npm test` pass.
````

---

### [Medium] M1 — Chọn file nhị phân hoặc rất lớn trong cây thư mục sẽ mở nó như văn bản; gõ vào là autosave làm hỏng file

- **Nhóm**: Logic bug / Data loss
- **Vị trí**: `src/components/FileTree.tsx` dòng 87–100 (mọi file đều gọi `onSelectFile`); `src/components/EditorPane.tsx` dòng 173 (`api.fs.readFile`); `electron/ipc/fs.ipc.ts` dòng 53–55 (`fs:readFile` đọc UTF-8, không kiểm tra loại hay kích thước) và dòng 57–69 (`fs:writeFile` ghi lại không kiểm tra).
- **Mô tả**: dự án Slidev thường có ảnh, font, PDF, video trong `public/`. Bấm vào một ảnh sẽ đọc nhị phân bằng UTF-8 (byte lỗi thành U+FFFD) rồi nạp vào Monaco. Chỉ cần gõ hoặc dán một ký tự, autosave sẽ ghi chuỗi đã biến dạng đè lên file gốc, không thể khôi phục (nếu chưa có Git). File văn bản rất lớn (log, JSON hàng chục MB) cũng làm editor đơ.
- **Ảnh hưởng**: hỏng tài nguyên của người dùng; treo giao diện.

**Kế hoạch sửa:**
1. Thêm IPC mới `fs:readFileSafe(path)` trả về `{ kind: 'text' | 'binary' | 'too-large', content?, size }` (phát hiện nhị phân bằng danh sách đuôi + byte NUL trong 8 KB đầu; ngưỡng văn bản mặc định 2 MB). Giữ nguyên `fs:readFile` để các chỗ khác (parse slide) không vỡ.
2. `EditorPane`: nếu không phải `text` → hiển thị trạng thái chỉ xem ("Không thể chỉnh sửa tệp nhị phân/quá lớn") kèm nút "Mở bằng ứng dụng mặc định" và "Hiện trong thư mục"; tắt autosave và `readOnly` cho file đó.
3. `fs:writeFile`: kiểm tra `typeof content === 'string'` và giới hạn kích thước hợp lý.

**Prompt P4 — đưa cho AI để sửa:**
````text
Bối cảnh: Electron app. Renderer `src/components/FileTree.tsx` cho phép bấm bất kỳ file nào (dòng 87-100 gọi `onSelectFile(node.path)`). `src/components/EditorPane.tsx` (dòng ~173) gọi `api.fs.readFile(filePath)` và đưa nội dung vào Monaco, có autosave. Main process `electron/ipc/fs.ipc.ts`:
```ts
ipcMain.handle('fs:readFile', async (_event, filePath: string): Promise<string> => {
  return fs.readFile(assertInsideAllowedRoot(filePath, 'read'), 'utf8')
})
ipcMain.handle('fs:writeFile', async (_event, filePath: string, content: string): Promise<boolean> => { /* assertInsideAllowedRoot + collaborationService.writeFile / atomicWriteFile */ })
```
Vấn đề: bấm vào ảnh/font/PDF/video sẽ đọc nhị phân thành chuỗi UTF-8 rồi nạp vào editor; chỉ cần gõ 1 ký tự là autosave ghi đè file gốc bằng dữ liệu đã biến dạng. File văn bản rất lớn cũng làm đơ editor.

Yêu cầu:
1. Thêm handler IPC mới `fs:readFileSafe` trong `electron/ipc/fs.ipc.ts` (vẫn dùng `assertInsideAllowedRoot(path, 'read')`): trả về `{ kind: 'text', content, size } | { kind: 'binary', size } | { kind: 'too-large', size }`. Quy tắc: (a) đuôi thuộc danh sách nhị phân đã biết (png, jpg, jpeg, gif, webp, ico, bmp, pdf, mp4, webm, mov, mp3, wav, woff, woff2, ttf, otf, zip, ... ) -> 'binary' mà không đọc nội dung; (b) `fs.stat().size` > 2 MB (hằng số có tên `MAX_EDITABLE_BYTES`) -> 'too-large'; (c) còn lại đọc Buffer, nếu 8 KB đầu có byte 0x00 -> 'binary'; ngược lại decode UTF-8. SVG vẫn là text.
2. Expose qua `electron/preload.ts` và `src/ipc-client.ts` + `src/env.d.ts` (`api.fs.readFileSafe`). KHÔNG đổi `api.fs.readFile` vì `ProjectWorkspace.tsx` dùng nó để parse markdown.
3. `EditorPane.tsx`: dùng `readFileSafe` khi nạp file. Nếu kind != 'text': không nạp vào Monaco, hiển thị panel thông tin (tên file, kích thước, lý do) với nút "Hiện trong thư mục" (dùng `api.fs.showInFolder` nếu đã expose, nếu chưa thì thêm tương tự) và ghi chú đây là file chỉ xem; đảm bảo `isDirty` luôn false, không autosave, `flush()` không ghi.
4. `fs:writeFile`: từ chối nếu `typeof content !== 'string'` hoặc độ dài vượt `MAX_EDITABLE_BYTES * 4`; giữ nguyên luồng collab (`collaborationService.writeFile`).
5. Test (vitest) cho hàm phân loại file (tách thành hàm thuần `classifyFile(buffer|path, size)` trong `electron/utils/fileKind.ts`) với các ca: png, text UTF-8 có tiếng Việt, file có NUL, file > ngưỡng.
Ràng buộc: không làm chậm việc mở file .md thông thường; thông báo bằng tiếng Việt, đồng nhất với UI hiện có; không thêm dependency.
Kiểm chứng: typecheck + test pass; thủ công: bấm vào một .png trong `public/` -> thấy panel chỉ xem, file không bị thay đổi (so sánh hash).
````

---

### [Medium] M2 — Mỗi tab mở (kể cả tab nền hoặc tab khôi phục khi khởi động) chạy ngay một dev server; không có giới hạn đồng thời

- **Nhóm**: Performance / Quản lý tài nguyên
- **Vị trí**: `src/App.tsx` dòng 46–87 (`handleOpenProject` luôn gọi `api.process.start`), dòng 118–129 (khôi phục tab khi khởi động gọi `handleOpenProject` cho từng dự án); `electron/services/installQueue.ts` dòng 10 (`MAX_CONCURRENT_INSTALLS = 1`, chỉ áp dụng cho cài đặt); `electron/services/processManager.ts` (không giới hạn số instance).
- **Mô tả**: chỉ việc cài dependencies được xếp hàng; việc chạy dev server (Vite + Node, kèm Monaco/Slidev) thì mở song song không giới hạn. Với `restoreTabsOnLaunch` bật và 5–6 tab, app khởi động 5–6 server cùng lúc, kể cả những tab người dùng chưa xem. Tab nền cũng chạy mãi đến khi đóng tab.
- **Ảnh hưởng**: tiêu tốn RAM/CPU (mỗi server Slidev thường vài trăm MB — con số này mình chưa đo, hãy kiểm tra bằng baseline ở mục 3), khởi động chậm, quạt quay trên máy yếu; dễ chạm trần cổng/bộ nhớ khi mở nhiều tab.

**Kế hoạch sửa:**
1. Thêm cài đặt `server.maxConcurrentServers` (mặc định 3) và `server.idleStopMinutes` (mặc định 0 = tắt).
2. Trong `ProcessManager`, thêm hàng đợi khởi động (semaphore) với trạng thái mới `queued`; khi vượt giới hạn, tự dừng tab nền cũ nhất (LRU) hoặc xếp hàng, tuỳ cấu hình.
3. Khởi động lười: tab được khôi phục khi mở app chỉ chạy server khi người dùng chọn tab đó.
4. Hiển thị trạng thái `queued` trong tab bar và Preview.

**Prompt P7 — đưa cho AI để sửa** (sau P5):
````text
Bối cảnh: Electron app quản lý nhiều dự án Slidev theo tab. Mỗi tab chạy một dev server qua `ProcessManager` (electron/services/processManager.ts). Hiện trạng:
- `src/App.tsx` `handleOpenProject` (dòng 46-87) luôn gọi `api.process.start(project.id, project.path, defaultEntry)`.
- Khi `settings.projects.restoreTabsOnLaunch` bật, effect ở dòng 118-129 gọi `handleOpenProject` cho TẤT CẢ tab đã lưu -> khởi động đồng thời N dev server.
- `electron/services/installQueue.ts` chỉ giới hạn việc cài đặt (`MAX_CONCURRENT_INSTALLS = 1`), không giới hạn dev server.
- `ProcessStatusType` hiện là `'idle' | 'installing' | 'starting' | 'running' | 'error' | 'stopped'` (processManager.ts dòng 21; renderer khai báo lại union này ở src/env.d.ts dòng 34, còn src/ipc-client.ts dòng 89 chỉ suy ra `ProcessStatusType` từ đó).

Yêu cầu:
1. Cài đặt mới trong `shared/settings.ts` + `sanitizeSettings` (electron/services/projectStore.ts, cùng kiểu `safeNumber`) + SettingsPage (src/pages/SettingsPage.tsx, nhóm "Máy chủ"): `server.maxConcurrentServers` (int 1-10, mặc định 3) và `server.idleStopMinutes` (int 0-240, mặc định 0 = tắt tính năng).
2. `ProcessManager`: thêm hàng đợi khởi động giới hạn số instance có status 'starting'|'installing'|'running' đồng thời theo `maxConcurrentServers`. Khi vượt giới hạn: instance mới vào trạng thái mới `'queued'` (thêm vào mọi nơi khai báo `ProcessStatusType`) và log "[Slidev Studio] Đang xếp hàng...". Khi một server dừng, đẩy hàng đợi. Giữ nguyên cơ chế `pendingStarts` (dedupe), `generation`, `abortController`; `stop()` trên instance 'queued' phải huỷ khỏi hàng đợi.
3. Tab nền: nếu `idleStopMinutes > 0`, server của tab không active quá X phút tự `stop(projectId, 'idle')` và chuyển trạng thái 'stopped'; khi người dùng chọn lại tab thì khởi động lại (có thể dùng nút Start hiện có, hoặc tự start nếu setting mới `server.autoStartOnSelect` — không bắt buộc).
4. Khởi động lười khi khôi phục tab: trong App.tsx, với tab khôi phục khi mở app, chỉ tab được chọn (đầu tiên) gọi start ngay; các tab còn lại tạo ở trạng thái 'stopped' và start khi người dùng chọn tab (trong `onSelectTab`). Tab do người dùng chủ động mở vẫn start ngay như cũ.
5. UI: tab bar (ProjectWorkspace.tsx dòng ~425-468) và PreviewPane hiển thị trạng thái 'queued' (màu/biểu tượng riêng + chữ "Đang chờ").
6. Test vitest cho hàng đợi (logic thuần, mock execa/portAllocator) trong `tests/processQueue.test.ts`: không vượt giới hạn; hàng đợi chạy theo thứ tự; stop trong hàng đợi; lỗi start không làm kẹt hàng đợi.
Ràng buộc: không đổi IPC hiện có (chỉ thêm giá trị status); giữ `keepServersOnQuit`; không phá `restart/recompile`.
Kiểm chứng: typecheck + test pass; thủ công: đặt max = 2, mở 4 dự án -> chỉ 2 chạy, 2 hiển thị "Đang chờ".
````

---

### [Medium] M3 — Cờ "tin cậy" (`trusted`) chỉ chặn bước cài đặt; mã của dự án vẫn được chạy khi Start/Export

- **Nhóm**: Security
- **Vị trí**: `electron/services/processManager.ts` dòng 155–158 và 187–195 (chỉ `runInstall` hỏi tin cậy); dòng 298–386 (`startInternal` chạy Slidev CLI không kiểm tra `trusted`); `electron/ipc/export.ipc.ts` dòng 159–170 (`export:run`/`runBatch` không kiểm tra); `electron/services/projectStore.ts` dòng 403–437 (dự án thêm từ thư mục mặc định `trusted = false`).
- **Mô tả**: Slidev khi chạy sẽ nạp `vite.config.*`, `setup/*.ts`, các component `.vue` và plugin trong `node_modules` của dự án — tất cả là mã tuỳ ý. Hộp thoại "Xác nhận cài dependencies" khiến người dùng tin rằng dự án chưa tin cậy thì chưa chạy mã gì; thực tế nếu thư mục đã có sẵn `node_modules` (ví dụ giải nén từ zip), `start` chạy ngay mà không hỏi. Với dự án clone từ Git, `npm install --ignore-scripts` ngăn lifecycle script nhưng không ngăn mã trong `vite.config`.
- **Ảnh hưởng**: mở một dự án lạ có thể thực thi mã tuỳ ý với quyền người dùng mà không có cảnh báo; mô hình tin cậy gây cảm giác an toàn sai.

**Kế hoạch sửa:** mở rộng cùng cơ chế `process:needs-trust` để hỏi trước **mọi** hành động chạy mã dự án (start, restart, recompile, export, cài package export) khi `trusted === false`, với nội dung rõ ràng; hoặc nếu không muốn đổi hành vi, đổi nhãn UI để nói rõ chỉ ảnh hưởng đến script cài đặt. Khuyến nghị phương án 1.

**Prompt P9 — đưa cho AI để sửa** (sau P8, vì cùng đụng hộp thoại tin cậy):
````text
Bối cảnh: Electron app "Slidev Studio". Dự án có cờ `trusted?: boolean` (electron/services/projectStore.ts, interface ProjectItem). Hiện chỉ `ProcessManager.runInstall` (electron/services/processManager.ts dòng 187-195) gọi `requestInstallTrust` (dòng 155-175) khi `project.trusted === false`; renderer hiển thị hộp thoại ở src/App.tsx (khối `trustRequest`, dòng ~241-253). Nhưng `startInternal` (dòng 298-386) và `electron/ipc/export.ipc.ts` (`export:run`, `export:runBatch`, `export:installDeps`) chạy Slidev CLI của dự án (nạp vite.config, setup/*.ts, plugin trong node_modules = mã tuỳ ý) mà KHÔNG kiểm tra `trusted`. Hậu quả: dự án chưa tin cậy vẫn chạy mã khi Start/Export nếu đã có sẵn node_modules.

Yêu cầu:
1. Tổng quát hoá yêu cầu tin cậy: thêm field `action: 'install' | 'run' | 'export'` vào payload `process:needs-trust` (và type ở src/env.d.ts, electron/preload.ts, src/ipc-client.ts). Nội dung hộp thoại thay đổi theo action, nêu rõ "Dự án này chưa được đánh dấu tin cậy. Chạy Slidev sẽ thực thi mã trong vite.config, setup/, và node_modules của dự án."; checkbox "Bỏ qua script cài đặt" chỉ hiện với action 'install'.
2. Trong `ProcessManager.startInternal`, trước khi spawn Slidev (sau bước cài đặt/verifyTheme), nếu `projectStore.getProject(projectId)?.trusted === false` thì chờ `requestTrust(projectId, 'run', ...)`; nếu bị từ chối ném lỗi mã `STOPPED_BY_USER` hoặc lỗi tiếng Việt rõ ràng "Chưa được phép chạy dự án chưa tin cậy" và instance chuyển 'stopped'/'error' đúng cách. Chọn "Đồng ý & nhớ" đặt `trusted: true` như hiện tại.
3. Trong `export.ipc.ts`: trước `runSingleExport`/`export:installDeps`, kiểm tra tương tự (cần có cách gửi hộp thoại tới cửa sổ gọi; tái dùng kênh trust của processManager qua một hàm `processManager.ensureTrusted(projectId, action, signal?)` để không nhân đôi logic; `export:*` hiện nhận `projectPath`, hãy tra `projectId` từ `projectStore.getProjects()` bằng `samePath`).
4. Giữ nguyên hành vi cho dự án `trusted !== false` (tạo từ template = true, migrate cũ = true). Giữ timeout 5 phút và huỷ khi `abortController` kích hoạt.
5. Test vitest: `ensureTrusted` với trusted=false -> chờ phản hồi; từ chối -> start không spawn (mock execa); chấp nhận 'remember' -> cập nhật project.trusted.
Ràng buộc: không làm thay đổi luồng cho dự án đã tin cậy; không thêm dependency; text UI tiếng Việt.
Kiểm chứng: typecheck + test pass; thủ công: thêm dự án từ thư mục có sẵn node_modules -> Start phải hỏi xác nhận.
````

---

### [Medium] M4 — Hộp thoại tin cậy chỉ có một "ô"; yêu cầu thứ hai ghi đè yêu cầu thứ nhất và làm treo dự án đầu tiên tới 5 phút

- **Nhóm**: Logic bug
- **Vị trí**: `src/App.tsx` dòng 20 (`trustRequest` là một giá trị đơn), dòng 94–97 (`onNeedsTrust` ghi đè), dòng 101–106; `electron/services/processManager.ts` dòng 155–175 (timeout 5 phút).
- **Mô tả**: khi hai dự án chưa tin cậy cùng cần cài đặt (dễ xảy ra khi khôi phục nhiều tab cùng lúc, xem M2), yêu cầu thứ hai `setTrustRequest(request)` thay thế yêu cầu thứ nhất. Người dùng chỉ trả lời được yêu cầu thứ hai; promise của yêu cầu đầu chỉ kết thúc khi hết 5 phút, và dự án đó đứng ở trạng thái "Installing…" suốt thời gian đó. Ngoài ra, nếu cửa sổ renderer bị reload, các yêu cầu đang chờ không bị huỷ ngay.
- **Ảnh hưởng**: dự án tưởng như bị treo; người dùng không hiểu vì sao.

**Kế hoạch sửa (gộp M4 và L6, xem L6 ở phần Low):**
1. Chuyển `trustRequest` thành hàng đợi FIFO; hiển thị yêu cầu đầu hàng, ghi rõ tên dự án; yêu cầu mới cùng `projectId` được gộp.
2. Phía main: mỗi `projectId` chỉ có tối đa một yêu cầu đang chờ (trả cùng promise); khi `webContents` bị reload/đóng, huỷ toàn bộ yêu cầu đang chờ.
3. Trong `handleCloseTab`, chuyển bước cập nhật `localStorage` xuống sau khi `removeTabState` thành công.

**Prompt P8 — đưa cho AI để sửa:**
````text
Bối cảnh: `src/App.tsx` (Electron + React). Hiện trạng:
```ts
const [trustRequest, setTrustRequest] = useState<{ requestId: string; projectId: string; command: string } | null>(null)   // dòng 20
// dòng 94-97
const offNeedsTrust = api.process.onNeedsTrust((request) => { setIgnoreInstallScripts(true); setTrustRequest(request) })
```
Nếu hai dự án chưa tin cậy cùng cần cài đặt, yêu cầu thứ hai ghi đè yêu cầu thứ nhất; promise của yêu cầu đầu (electron/services/processManager.ts `requestInstallTrust`, dòng 155-175, timeout 5 phút) không bao giờ được trả lời -> dự án đầu kẹt 'installing' tới 5 phút.
Ngoài ra `handleCloseTab` (dòng 143-168) cập nhật `localStorage['slidev-studio-open-tabs']` (dòng 149-151) TRƯỚC khi `api.process.stop` thành công; nếu stop thất bại thì hàm return, tab vẫn mở nhưng đã bị gỡ khỏi danh sách khôi phục.

Yêu cầu:
1. App.tsx: đổi `trustRequest` thành hàng đợi (`useState<TrustRequest[]>`), hiển thị phần tử đầu; mỗi phần tử thêm `projectName` (tra từ `openTabs` hoặc `api.projects.list()`), hiển thị tên dự án trong hộp thoại; yêu cầu mới có cùng `projectId` và cùng `command` thì không thêm trùng. Sau khi trả lời (`respondToTrustRequest`), bỏ phần tử đầu và hiển thị phần tử kế tiếp; reset `ignoreInstallScripts = true` cho mỗi yêu cầu mới.
2. processManager.ts: trong `requestInstallTrust`, nếu đã có yêu cầu đang chờ cho cùng `projectId` thì trả lại cùng một promise (map `pendingTrustByProject`). Thêm hàm `cancelAllPendingTrust(reason)` và gọi nó khi `webContents` của cửa sổ đã đăng ký phát sự kiện `destroyed` hoặc `did-start-navigation` (reload) — thêm vào `registerWindow`. Giữ timeout 5 phút.
3. `handleCloseTab`: chỉ cập nhật `slidev-studio-open-tabs` sau khi `stop` thành công (hoặc khi `stopServerOnTabClose` tắt) và ngay trước/sau `removeTabState`; nếu thất bại thì không đụng tới danh sách.
4. Test: tách logic hàng đợi thành hàm thuần (reducer) và test bằng vitest (không cần DOM); test `requestInstallTrust` dedupe theo project bằng mock.
Ràng buộc: không đổi chữ ký IPC `process:confirmTrust`; text tiếng Việt; không thêm dependency.
Kiểm chứng: typecheck + test pass; thủ công: mở 2 dự án chưa tin cậy cùng lúc -> thấy lần lượt 2 hộp thoại, cả hai đều trả lời được.
````

---

### [Medium] M5 — Cộng tác: mỗi lần autosave và mỗi lần polling 30 giây đều spawn hàng loạt tiến trình `git`

- **Nhóm**: Performance
- **Vị trí**: `electron/ipc/fs.ipc.ts` dòng 57–69 (`fs:writeFile` đi qua `collaborationService.writeFile`); `electron/services/collaboration.ts` dòng 59–72 (`assertWritable`: đọc manifest, `role()` gọi `git branch`, rồi gọi `git branch` lần nữa) và dòng 83–135 (`inspect` gọi khoảng 10 lệnh `git` tuần tự); `src/components/CollaborationBar.tsx` dòng 41–49 (`setInterval(refresh, 30000)` không kiểm tra cửa sổ có đang hiển thị); `electron/services/collabGit.ts` dòng 15–95 (mỗi lệnh `run` tạo một tiến trình `git` mới, có thể tạo cả thư mục tạm cho askpass khi `network = true`).
- **Mô tả**: với dự án cộng tác, mỗi lần autosave (khoảng 1,2 giây sau lần gõ cuối) tốn ít nhất 2 lần spawn `git` chỉ để xác minh nhánh; `inspect` chạy tuần tự `status`, `rev-parse`, `diff`, `rev-list`×2, `diff`, `conflicts`, `merging`, `remote get-url` và gọi GitHub API (2 lần mỗi 30 giây khi có PR). Việc spawn tiến trình trên Windows đặc biệt đắt.
- **Ảnh hưởng**: độ trễ lưu file, CPU nền, và chạm giới hạn rate của GitHub API khi để app mở lâu. Số liệu chưa đo.
- **Lưu ý quan trọng**: phần kiểm tra phạm vi (scope) và quyền sửa section là **lớp bảo vệ nghiệp vụ**; tối ưu không được làm yếu chúng.

**Kế hoạch sửa:**
1. Cache kết quả `branch` + manifest theo `root` với TTL ngắn (vài giây) và vô hiệu khi chính app chạy lệnh đổi nhánh (`select`, `sync`, `finishMerge`…).
2. Gộp lệnh: `git status --porcelain=v2 --branch -z` trả nhánh và ahead/behind; chạy các lệnh độc lập bằng `Promise.all`.
3. Polling: bỏ qua khi `document.hidden` hoặc cửa sổ mất focus, và thêm backoff khi lỗi liên tiếp.
4. Với autosave: chỉ chạy kiểm tra nặng khi `target` là file section/asset của người dùng; giữ nguyên toàn bộ kiểm tra khi `saveDraft`/`submit`.

**Prompt P14 — đưa cho AI để sửa** (sau P1):
````text
Bối cảnh: module cộng tác GitHub của Electron app "Slidev Studio". Các file: electron/services/collaboration.ts (class CollaborationService), electron/services/collabGit.ts (class CollabGit, mỗi `run()` spawn một tiến trình `git` qua execa), electron/ipc/fs.ipc.ts (handler `fs:writeFile` gọi `collaborationService.writeFile` nếu file thuộc một dự án đã đăng ký), src/components/CollaborationBar.tsx (polling).

Vấn đề hiệu năng (cần giữ nguyên ngữ nghĩa bảo mật):
- `CollaborationService.writeFile` -> `exclusive` -> `assertWritable` (collaboration.ts dòng 59-79): đọc manifest, gọi `role()` (spawn `git branch --show-current`), rồi lại `git.branch()` lần nữa. Tức mỗi lần autosave (EditorPane lưu sau ~1200 ms) tốn ≥ 2 lần spawn git.
- `inspect()` (dòng 83-135) chạy ~10 lệnh git tuần tự + (nếu đã đăng nhập) 2 request GitHub; CollaborationBar.tsx dòng 41-49 gọi nó mỗi 30 giây bằng `setInterval(refresh, 30000)`, kể cả khi cửa sổ bị ẩn.

Yêu cầu:
1. Trước khi sửa, ĐỌC các test hiện có (tests/collaboration.test.ts, tests/collabScaffolder.test.ts, tests/githubService.test.ts, tests/collabCi.test.ts) và đảm bảo chúng vẫn pass; mọi kiểm tra scope/quyền (isSectionFile, assertScope, role, forbiddenFiles, validateSectionMarkdown, từ chối symlink, từ chối ghi khi `busy`) phải giữ nguyên hiệu lực — không được nới lỏng.
2. Thêm cache nhỏ trong CollaborationService: `getBranch(root)` với TTL 2 giây và bị vô hiệu hoá ngay trước/sau mọi thao tác thay đổi nhánh/merge do chính service thực hiện (select, sync, finishMerge, abortMerge, resolveConflict). `role()` và `assertWritable` dùng cache này thay vì spawn lại. Cache manifest theo mtime của slidev-collab.json.
3. `inspect()`: chạy các lệnh git độc lập song song bằng `Promise.all` (changedFiles, behind/ahead, mainChanges, conflicts, merging), hoặc dùng `git status --porcelain=v2 --branch -z` để lấy nhánh + ahead/behind trong một lần. Kết quả `CollabStatus` giữ nguyên hình dạng.
4. `CollaborationBar.tsx`: không poll khi `document.visibilityState === 'hidden'` hoặc cửa sổ mất focus; refresh ngay khi cửa sổ quay lại; nếu `refresh` lỗi liên tiếp thì tăng khoảng cách (30s -> 60s -> 120s, tối đa 5 phút) và reset khi thành công. `findPr` (GitHub API) chỉ gọi mỗi ≥ 60 giây hoặc sau thao tác submit/sync.
5. Thêm test (vitest) cho cache: TTL, vô hiệu hoá sau select; và kiểm tra rằng một lần `writeFile` liên tiếp 3 lần chỉ gọi `git branch` tối đa 1 lần (mock CollabGit.run, đếm lần gọi).
Ràng buộc: không đổi IPC/preload; không đổi định dạng `CollabStatus` trong shared/collab.ts; không thêm dependency.
Kiểm chứng: typecheck + toàn bộ test pass; báo cáo số lần spawn git trước/sau cho: 1 lần autosave và 1 lần inspect.
````

---

### [Medium] M6 — Cây thư mục: duyệt đệ quy tuần tự toàn bộ cây, mở sẵn tất cả, không tự cập nhật

- **Nhóm**: Performance / Quản lý file
- **Vị trí**: `electron/ipc/fs.ipc.ts` dòng 16–50 (`buildTree` đệ quy, `await` tuần tự theo từng thư mục, độ sâu tối đa 6, không giới hạn số mục, danh sách bỏ qua chỉ có `node_modules`, `.git`, `dist`, `.DS_Store`, `.slidev`, `.output`, `.temp`); `src/components/FileTree.tsx` dòng 45 (`useState(true)`: thư mục mặc định mở) và dòng 104–134 (không ảo hoá); `src/pages/ProjectWorkspace.tsx` dòng 205–218 và 654, 695 (chỉ làm mới khi đổi dự án hoặc bấm nút).
- **Mô tả**: thư mục `export/` (do chính app tạo), `public/` nhiều ảnh, `sections-assets/`… đều bị đọc hết và dựng thành hàng nghìn node React đã mở sẵn. Cây không thấy file mới tạo bên ngoài (do AI, do Export, do Git) cho đến khi bấm làm mới. Không có thao tác tạo/đổi tên/xoá file (xem M12).
- **Ảnh hưởng**: mở dự án lớn chậm và đơ lúc dựng cây; thông tin cũ gây nhầm lẫn khi cộng tác với công cụ khác.
- **Cách xác nhận**: thêm vào `public/` 3.000 ảnh nhỏ rồi đo thời gian `fs:listTree` và số lần commit React khi mở dự án.

**Prompt P11 — đưa cho AI để sửa:**
````text
Bối cảnh: Electron + React app. Cây thư mục dự án hiện được dựng bằng handler `fs:listTree` (electron/ipc/fs.ipc.ts dòng 16-75):
```ts
const IGNORED_NAMES = new Set(['node_modules', '.git', 'dist', '.DS_Store', '.slidev', '.output', '.temp'])
async function buildTree(dirPath: string, depth = 0): Promise<FileNode[]> {
  if (depth > 6) return []
  const entries = await fs.readdir(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    /* ... */
    if (entry.isDirectory()) { const children = await buildTree(fullPath, depth + 1); nodes.push({ ..., children }) }
    /* ... */
  }
}
```
Renderer: `src/components/FileTree.tsx` (mỗi thư mục `useState(true)` = mở sẵn; không ảo hoá), `src/pages/ProjectWorkspace.tsx` dòng 205-218: `refreshFileTree` chỉ chạy khi đổi dự án hoặc bấm nút (và sau `onReload` của CollaborationBar).

Yêu cầu:
1. Main: thêm `fs:listDir(dirPath)` (không đệ quy, vẫn qua `assertInsideAllowedRoot(…,'read')`) trả về các mục cấp 1 (name, path, isDirectory), sắp xếp thư mục trước; dùng `Promise.all` hạn chế song song nếu cần stat. Mở rộng IGNORED_NAMES: thêm `.vite`, `.cache`, `coverage`, `.vscode`, `.idea`, và thư mục xuất mặc định `export` (cho phép bật hiện qua cài đặt `projects.showExportFolder`, mặc định false). Giữ `fs:listTree` cũ để tương thích (đánh dấu deprecated), nhưng không còn dùng ở ProjectWorkspace.
2. Renderer: FileTree tải con khi mở thư mục lần đầu (lazy), cache theo path, mặc định chỉ mở cấp gốc; lưu trạng thái mở/đóng theo dự án vào localStorage (khoá `slidev-tree-open-${projectId}`); nếu một thư mục có > 300 mục thì chỉ render 300 + nút "Hiển thị thêm".
3. File watcher: main dùng `fs.watch(root, { recursive: true })` (Electron 31 có Node 20 nên hỗ trợ recursive trên Linux; nếu thấy không ổn thì dùng chokidar và nêu rõ) với debounce 250 ms, bỏ qua các tên trong IGNORED_NAMES, gửi sự kiện `fs:tree-changed` ({ projectPath, dirs: string[] }) tới renderer; renderer chỉ làm mới các thư mục đang mở bị ảnh hưởng. Tạo/huỷ watcher theo vòng đời tab (IPC `fs:watchProject(projectId)` / `fs:unwatchProject(projectId)`), tối đa 1 watcher/dự án, dọn khi tab đóng và khi app thoát.
4. Test vitest cho phần thuần: hàm lọc/sắp xếp mục và debounce gom sự kiện (tách khỏi Electron).
Ràng buộc: không đổi quyền truy cập (mọi đường dẫn vẫn qua pathGuard); không đổi cách chọn file (`onSelectFile`); không thêm dependency trừ khi bắt buộc (nếu dùng chokidar phải giải thích).
Kiểm chứng: typecheck + test pass; thủ công: dự án có 3.000 ảnh trong public/ mở nhanh (báo thời gian trước/sau); tạo file mới bằng terminal ngoài -> cây tự cập nhật trong ≤ 1 giây.
````

---

### [Medium] M7 — `EditorPane` cập nhật state React và nhiều effect ở mỗi lần gõ phím

- **Nhóm**: Performance
- **Vị trí**: `src/components/EditorPane.tsx` dòng 323–331 (`handleEditorChange` gọi `setContent(next)` ở mỗi phím), dòng 389 (`value={content}` — Monaco chạy ở chế độ có điều khiển), dòng 251–279 (effect autosave phụ thuộc `content`), dòng 290–308 (effect cập nhật marker phụ thuộc `content` và gọi `setModelMarkers` mỗi phím), dòng 211–216 (effect reveal phụ thuộc `content`).
- **Mô tả**: Monaco đã giữ văn bản trong model của nó; việc đồng bộ ngược từng phím vào state React khiến cả component (thanh trạng thái, nút Lưu, panel marker…) render lại ở mỗi ký tự, đồng thời chạy lại các effect không liên quan đến nội dung. Trên file dài, chi phí tăng theo kích thước.
- **Ảnh hưởng**: độ trễ gõ phím, đặc biệt khi kết hợp với H2. Cần Profiler để xác nhận.

**Kế hoạch sửa:** giữ nội dung trong ref/model; chỉ `setContent` khi nạp file; dùng `defaultValue` hoặc `model.setValue` khi đổi file; đổi các effect `content` thành phụ thuộc `fileVersion` (đếm số lần nạp), hẹn giờ autosave ngay trong `handleEditorChange`.

**Prompt P6 — đưa cho AI để sửa** (sau P5):
````text
Bối cảnh: `src/components/EditorPane.tsx` (Monaco qua @monaco-editor/react, autosave guard Markdown). Hiện trạng gây re-render theo từng phím:
```ts
// dòng 323-331
const handleEditorChange = (value?: string) => {
  if (readOnlyRef.current) return
  const next = value ?? ''
  currentContentRef.current = next
  setContent(next)            // <- render lại cả component mỗi phím
  setIsDirty(true); isDirtyRef.current = true; onDirtyChange?.(true)
}
// dòng 389: <Editor ... value={content} onChange={handleEditorChange} .../>
// Các effect phụ thuộc `content`: effect autosave (dòng 251-279, deps có `content`), effect markers biên dịch (dòng 290-308, deps [errorMarker, filePath, content, loading]), effect reveal (dòng 211-216).
```
Yêu cầu:
1. Bỏ `setContent` khỏi `handleEditorChange`. Giữ `content` state chỉ để nạp nội dung khi mở file/đổi `reloadToken` (hoặc đổi tên thành `initialContent` + `fileVersion` — số đếm tăng mỗi lần nạp xong). Truyền cho Monaco `defaultValue`/`value` ổn định theo `fileVersion`; đảm bảo khi đổi file Monaco nạp đúng nội dung và không mất undo stack giữa các file (dùng `path` như hiện tại).
2. Chuyển hẹn giờ autosave vào `handleEditorChange`: mỗi lần đổi nội dung, huỷ timer cũ và đặt timer mới `settings.autoSaveDelayMs` (đọc qua `settingsRef`), với toàn bộ logic guard hiện có (checkSlideMarkdown, markers 'studio-guard', `guardProblem`). Effect cũ chỉ còn lo huỷ timer khi unmount hoặc khi `autoSave` đổi.
3. Effect markers biên dịch (dòng 290-308) chỉ chạy lại khi `errorMarker`, `filePath`, `loading`, `fileVersion` đổi — không phụ thuộc nội dung.
4. `setIsDirty(true)` chỉ gọi khi trạng thái thực sự đổi (so với `isDirtyRef`), `onDirtyChange?.(true)` cũng vậy.
5. Giữ nguyên toàn bộ hành vi: `flush()`, `reveal()`, lưu khi chuyển file/`beforeunload`/`pagehide`/`visibilitychange`, lưu thủ công Ctrl/Cmd+S, retry tối đa 3 lần (chú ý ngữ nghĩa `retry = -1` cho flush), `readOnly`, `reloadToken`, theme Monaco, `jump-flash`.
6. Test: tách logic debounce/guard thành hàm thuần nếu có thể (ví dụ `createAutosaveScheduler`) và test vitest bằng fake timers: gõ liên tục chỉ lưu 1 lần sau delay; guard fail thì không lưu; đổi file thì lưu file cũ ngay.
Kiểm chứng: typecheck + test pass; React Profiler: gõ 100 ký tự liên tục, số lần render của EditorPane giảm từ ~100 xuống ≤ vài lần (báo cáo số liệu).
````

---

### [Medium] M8 — Export và tạo dự án mới: không timeout, không huỷ, không khoá song song, không rollback

- **Nhóm**: Logic bug / Quản lý tiến trình
- **Vị trí**: `electron/ipc/export.ipc.ts` dòng 131–157 (`execa` không có `timeout`/`signal`), dòng 159–219 (không giới hạn xuất song song trên cùng dự án), dòng 227–258 (`export:installDeps` không huỷ được), dòng 139–140 và 245–246 (mỗi mảnh stdout gửi một IPC); `electron/services/scaffolder.ts` dòng 196–330 (chỉ lỗi YAML mới xoá thư mục ở dòng 262; các lỗi sau khi sao chép template không dọn dẹp), dòng 237 (`customTheme` ghi phiên bản `'latest'`), dòng 289–300 (`installQueue.run` không truyền `signal`); `electron/ipc/scaffold.ipc.ts` (không có kênh huỷ).
- **Mô tả**: `slidev export` dùng Playwright/Chromium và có thể treo vô hạn (thiếu font, trang lỗi, mạng). Người dùng chỉ có thể đóng app. Có thể bấm Export hai lần hoặc xuất trong lúc dev server chạy, cạnh tranh tài nguyên. Nếu tạo dự án bị ngắt giữa chừng (tắt app, lỗi sau bước sao chép), thư mục dở dang vẫn nằm đó và lần sau tạo cùng tên bị từ chối ("đã tồn tại"). Theme tuỳ chọn ghi `latest` làm dự án không tái lập được.
- **Ảnh hưởng**: treo thao tác, thư mục rác, dự án khó tái lập.

**Prompt P10 — đưa cho AI để sửa:**
````text
Bối cảnh: Electron main process. Hai nơi chạy tiến trình dài mà không điều khiển được:
1) electron/ipc/export.ipc.ts, `runSingleExport` (dòng 78-157): 
```ts
const proc = execa(cmd, args, { cwd: projectPath, env, buffer: false, stdin: 'ignore', reject: false })
proc.stdout?.on('data', (data) => emitLog(data.toString().trim()))
proc.stderr?.on('data', (data) => emitLog(data.toString().trim()))
const result = await proc
```
không có timeout/AbortSignal; `export:run`, `export:runBatch`, `export:installDeps` (dòng 159-258) không có khoá song song cho cùng dự án và không có kênh huỷ; mỗi chunk stdout là một IPC `export:log`.
2) electron/services/scaffolder.ts `createProject` (dòng 125-328): sau `fs.copy(templateDir, projectPath)` (dòng ~196) chỉ trường hợp lỗi YAML mới `fs.remove(projectPath)` (dòng ~262); lỗi ở các bước sau (ghi package.json, git init, collab manifest, `addProjectFromFolder`) để lại thư mục dở dang; `installQueue.run(..., task)` ở dòng ~289 không truyền `signal`; `customTheme` ghi `packageJson.dependencies[getCustomThemePackage(customTheme)] = 'latest'` (dòng ~237). Không có IPC để huỷ `scaffold:create` (electron/ipc/scaffold.ipc.ts).

Yêu cầu:
1. Export: thêm `AbortController` cho mỗi lần chạy, lưu trong `Map<string, AbortController>` theo khoá `${projectPath}:export`; IPC mới `export:cancel(projectPath)` (qua preload/ipc-client/env.d.ts) dùng tree-kill để dừng cả cây tiến trình; `execa` có `timeout` (mặc định 10 phút, lấy từ `options.timeout` của người dùng nếu có — lưu ý `options.timeout` hiện là timeout của Slidev `--timeout`, hãy thêm trường riêng `processTimeoutMs`); khoá: nếu đã có export đang chạy cho cùng dự án thì từ chối với thông báo tiếng Việt (không xếp hàng chồng). `runBatch` kiểm tra `signal` giữa các file và trả kết quả đã làm được. Gom log: bộ đệm 100 ms rồi gửi một IPC `export:log` mảng dòng (giữ tương thích: renderer đang nhận string — hoặc thêm kênh `export:log-batch` và cập nhật ExportDialog.tsx; chọn cách ít rủi ro nhất và nêu rõ).
2. `export:installDeps`: truyền `signal` vào `installQueue.run(label, task, signal)`, hỗ trợ huỷ qua cùng kênh `export:cancel`.
3. Scaffold: bọc phần sau `fs.copy` trong try/catch; nếu thất bại (hoặc bị huỷ) trước khi `addProjectFromFolder` thành công thì `fs.remove(projectPath)` (chỉ khi thư mục này do chính lần gọi này tạo; kiểm tra bằng cờ `createdByThisCall`). Thêm `scaffold:cancel` + `AbortSignal` truyền xuống `installQueue.run` và `execa` (cài đặt dependencies). Sau khi cài đặt thành công với `customTheme`, thay `'latest'` bằng `^<phiên bản thực tế đọc từ node_modules/<pkg>/package.json>` trong package.json; nếu cài đặt bị bỏ qua (autoInstallDeps tắt) thì giữ `'latest'` nhưng log cảnh báo.
4. Test vitest (mock execa/fs tạm): rollback khi lỗi giữa chừng; cancel dừng tiến trình; khoá chống export song song; timeout.
Ràng buộc: không đổi định dạng kết quả trả về của `export:run`/`runBatch`; không đổi thông điệp thành công; text tiếng Việt; không thêm dependency.
Kiểm chứng: typecheck + test pass; thủ công: bấm Huỷ khi export PDF -> tiến trình `slidev`/chromium biến mất; tạo dự án rồi tắt mạng giữa lúc `npm install` rồi huỷ -> không còn thư mục dở dang.
````

---

### [Medium] M9 — Nhật ký chẩn đoán không xoay vòng, ghi đồng bộ; cài đặt "Mức log" không có tác dụng

- **Nhóm**: Maintainability / Quản lý
- **Vị trí**: `electron/utils/diag.ts` dòng 7–21 (`ensureDirSync` + `appendFileSync` ở mỗi lần gọi, ghi vào `~/.slidev-studio/logs/main.log`, không giới hạn kích thước); `shared/settings.ts` dòng 83 và 160, `src/pages/SettingsPage.tsx` dòng 196, `electron/services/projectStore.ts` dòng 213: `system.logLevel` được khai báo, hiển thị và kiểm tra hợp lệ nhưng **không có chỗ nào đọc giá trị này** (đã grep).
- **Mô tả**: `diag()` được gọi ở mỗi lần start/stop/exit tiến trình, mỗi lỗi cây tiến trình và kèm cả stack trace. File log chỉ lớn dần. Người dùng chọn "Error" hoặc "Debug" nhưng không có gì đổi.
- **Ảnh hưởng**: log phình theo thời gian; I/O đồng bộ trên main thread; cài đặt gây hiểu nhầm; khó điều tra sự cố vì thiếu mức độ.

**Prompt P15 — đưa cho AI để sửa:**
````text
Bối cảnh: Electron main process. `electron/utils/diag.ts`:
```ts
export function diag(event: string, details: Record<string, unknown> = {}): void {
  try {
    fs.ensureDirSync(path.dirname(logPath))
    const entry = { time: new Date().toISOString(), event, pid: process.pid, ppid: process.ppid, ...details }
    fs.appendFileSync(logPath, `${JSON.stringify(entry)}\n`, 'utf8')
  } catch (error) { console.warn('[Slidev Studio] Không thể ghi log chẩn đoán:', error) }
}
```
(logPath = ~/.slidev-studio/logs/main.log; không xoay vòng; đồng bộ.) Cài đặt `settings.system.logLevel: 'error' | 'info' | 'debug'` (shared/settings.ts dòng 83/160, UI ở src/pages/SettingsPage.tsx dòng 196) KHÔNG được đọc ở đâu. `diag` được dùng ở processManager.ts, pidRegistry.ts, main.ts, và nơi khác (grep `diag(`).

Yêu cầu:
1. Tạo `electron/utils/logger.ts`: `log(level, event, details)`, và giữ `diag(event, details)` là wrapper (level 'info'; các sự kiện kèm stack như 'start'/'stop' đổi sang 'debug'; các sự kiện lỗi như 'tree-signal-error', 'stop-timeout', 'webview-preload-error' là 'error'). Ghi bất đồng bộ qua `fs.createWriteStream(logPath, { flags: 'a' })` (mở lười, đóng khi app thoát), xoay vòng theo kích thước: 5 MB × 3 file (`main.log`, `main.1.log`, `main.2.log`). Mức tối thiểu lấy từ `projectStore.getSettings().system.logLevel` — chú ý vòng phụ thuộc: `projectStore` -> ... -> `diag`; hãy dùng hàm `setLogLevelProvider(fn)` đăng ký từ main.ts sau khi projectStore sẵn sàng, mặc định 'info'.
2. Không bao giờ ghi giá trị bí mật (token, `remotePassword`); thêm hàm `redact(details)` dùng khoá chứa 'password', 'token', 'secret'.
3. Thêm nút "Mở thư mục log" trong SettingsPage (dùng `shell.openPath` qua IPC mới `settings:openLogDir`, tương tự `settings:openConfigDir`).
4. Test vitest: lọc theo mức; xoay vòng khi vượt ngưỡng (dùng thư mục tạm và ngưỡng nhỏ tiêm vào); redact.
Ràng buộc: giữ nguyên chữ ký `diag(event, details)` để không phải sửa mọi nơi gọi; không thêm dependency; text tiếng Việt.
Kiểm chứng: typecheck + test pass; thủ công: đặt "Error" -> không còn dòng 'start'/'stop' mới trong log; kích thước log không vượt 15 MB tổng.
````

---

### [Medium] M10 — Chất lượng mã nguồn: ESLint gần như vô hiệu, không có CI, test không phủ lõi, các file "thần", dependency thừa

- **Nhóm**: Maintainability
- **Vị trí và bằng chứng** (đều đã kiểm tra trong repo):
  - `eslint.config.js`: chỉ bật `react-hooks/exhaustive-deps` (cảnh báo); `@typescript-eslint/eslint-plugin` có trong `devDependencies` nhưng không được dùng trong cấu hình, nên không có luật `no-unused-vars`, `no-floating-promises`, `no-explicit-any`…
  - Có khoảng **67** chỗ dùng `any` trong `electron/`, `src/`, `shared/` (đếm bằng grep `: any` và `as any`, trừ templates).
  - Không có thư mục `.github/` hay file CI ở gốc dự án.
  - `tests/` có 12 file (~970 dòng), chủ yếu test các hàm thuần và collab; **không có test** cho `processManager`, `projectStore`, `pathGuard`, `installQueue`, `pidRegistry`, các handler `fs.ipc.ts`.
  - `src/pages/ProjectWorkspace.tsx` 796 dòng, khoảng 35 hook; logic `start/restart/recompile` lặp lại gần như giống nhau ở dòng 229–285 và 333–360.
  - `electron/services/projectStore.ts` 586 dòng trộn: sanitize cài đặt, đăng ký dự án, kiểm tra thư mục Slidev, clone Git, sao chép dự án.
  - `projectStore.ts` dòng 141 có danh sách `themeIds` cứng trùng với `src/themes/registry.ts` — thêm theme mới phải sửa hai nơi.
  - Dependency khai báo nhưng không có import nào trong mã: `simple-git`, `@electron-toolkit/preload`, `@electron-toolkit/utils`, `clsx`, `tailwind-merge`.
- **Ảnh hưởng**: lỗi như M3, M4 lọt qua mà không có công cụ nào bắt; refactor rủi ro vì thiếu test; bundle/cài đặt nặng không cần thiết.

Chia làm hai prompt: **P1** (nền tảng, làm đầu tiên) và **P19** (tái cấu trúc, làm sau cùng).

**Prompt P1 — đưa cho AI để sửa:**
````text
Bối cảnh: repo Electron + React + TS "Slidev Studio". Hiện trạng chất lượng:
- eslint.config.js chỉ gồm parser TS + plugin react-hooks với 1 luật `react-hooks/exhaustive-deps: 'warn'`; `@typescript-eslint/eslint-plugin` có trong devDependencies nhưng chưa dùng.
- Không có CI (không có .github/ ở gốc repo). Scripts có sẵn: `lint`, `typecheck` (node + web), `test` (vitest), `build`.
- Có ~67 chỗ dùng `any` (grep `: any`, `as any` trong electron/, src/, shared/).
- Test hiện có trong tests/ phủ hàm thuần + collab; THIẾU test cho: electron/services/processManager.ts, electron/services/projectStore.ts, electron/utils/pathGuard.ts, electron/services/installQueue.ts, electron/services/pidRegistry.ts, electron/ipc/fs.ipc.ts.
- Dependency khai báo nhưng không import ở đâu: simple-git, @electron-toolkit/preload, @electron-toolkit/utils, clsx, tailwind-merge (hãy tự kiểm tra lại bằng grep trước khi gỡ, kể cả cấu hình tailwind/postcss/electron-builder).

Yêu cầu (làm theo thứ tự, mỗi bước một commit/PR riêng):
1. ESLint: dùng `typescript-eslint` flat config; bật `recommended` (không type-aware ở bước đầu) + các luật: `@typescript-eslint/no-unused-vars` (warn, bỏ qua tên bắt đầu `_`), `@typescript-eslint/no-explicit-any` (warn — KHÔNG sửa hàng loạt `any` trong bước này), `no-empty` với `allowEmptyCatch: false` nhưng cho phép catch có comment. Sau đó bật type-aware `@typescript-eslint/no-floating-promises` (error) cho `electron/**` và `src/**`, sửa các chỗ vi phạm bằng `void`/`await`/`.catch` có chủ đích. Báo cáo số cảnh báo còn lại.
2. CI: tạo `.github/workflows/ci.yml` chạy trên push và pull_request: matrix [ubuntu-latest, windows-latest, macos-latest], Node 20, `npm ci`, `npm run lint`, `npm run typecheck`, `npm test`. (Không chạy `build` đóng gói.) Cache npm.
3. Test nền tảng (vitest, không cần Electron thật; mock `electron` bằng `vi.mock`): 
   - `installQueue`: tuần tự (MAX=1), huỷ khi đang chờ, huỷ trước khi chạy, lỗi task không làm kẹt hàng đợi.
   - `pathGuard` (`assertInsideAllowedRoot`, `assertRegisteredProjectRoot`): trong/ngoài root, `..`, symlink (bỏ qua test symlink trên Windows nếu cần), quyền 'read' bao gồm configDir còn 'write' thì không.
   - `projectStore`: dedupe theo đường dẫn, migrate v1->v2, `sanitizeSettings` (số ngoài khoảng, enum sai), `validateSlidevFolder` (có/không @slidev/cli, có/không frontmatter) — dùng thư mục tạm; cần tiêm configDir (nếu chưa có, làm theo P2 hoặc dùng `vi.mock('os')` cho `homedir`).
   - `processManager`: mock `execa`, `tree-kill`, `portAllocator`, `waitForReady`; kiểm tra start thành công -> status 'running'; start lần 2 cùng entry trả cùng promise; `stop` trong khi đang 'starting' -> 'stopped'; cổng bận -> thử cổng kế tiếp; log batch được flush.
4. Gỡ 5 dependency thừa sau khi xác nhận; chạy lại typecheck/test/build.
Ràng buộc: không thay đổi hành vi runtime; không sửa logic nghiệp vụ trong prompt này; mọi test phải chạy được trên cả 3 hệ điều hành (tránh phụ thuộc đường dẫn cứng, dùng `path` và thư mục tạm).
Kiểm chứng: `npm run lint && npm run typecheck && npm test` pass cục bộ; workflow CI xanh.
````

**Prompt P19 — đưa cho AI để sửa** (sau P1, P2, P5, P6, P11 để tránh xung đột):
````text
Bối cảnh: sau khi đã có ESLint/CI/test (P1) và các sửa hiệu năng, hãy tái cấu trúc hai file lớn mà KHÔNG đổi hành vi.
A) `src/pages/ProjectWorkspace.tsx` (~800 dòng, ~35 hook): tách thành
   - hooks: `useDevServer(tab, onUpdateTab)` gom `startDevServer`, `stopDevServer`, `restartDevServer`, `recompileDevServer` (hiện lặp cấu trúc try/catch + `onUpdateTab` ở dòng ~229-285 và ~333-360; hợp nhất bằng một helper `runServerAction(action, optimisticStatus)`); `useFileTree(projectPath)`; `useWorkspaceLayout(projectId)` (panel refs, localStorage `slidev-console-open-*`, reset layout); `useEditorPreviewSync(...)` (cursor sync/handleSourceClick/gotoCompileError).
   - components: `WorkspaceTabBar`, `WorkspaceToolbar`, `ConsoleToggle`, `ServerStatusBadge`.
   - ProjectWorkspace còn lại chỉ ghép nối, mục tiêu < 250 dòng.
B) `electron/services/projectStore.ts` (~590 dòng): tách `settingsSanitizer.ts` (hàm thuần `sanitizeSettings(value, defaults)`; thay danh sách `themeIds` cứng ở dòng ~141 bằng danh sách import từ một nguồn dùng chung trong `shared/` mà `src/themes/registry.ts` cũng dùng), `projectRegistry.ts` (danh sách/dedupe/update/remove + `validateSlidevFolder`), `projectCloner.ts` (`cloneFromGit`, `cloneProject`). Giữ `projectStore` là facade có cùng chữ ký public để `*.ipc.ts` không phải sửa.
Ràng buộc: không đổi IPC, không đổi props public của component được import từ nơi khác (`OpenTab` export), không đổi thông điệp UI. Từng bước nhỏ, sau mỗi bước chạy `npm run lint && npm run typecheck && npm test`. Không thêm dependency. Nếu phát hiện bug khi tách, ghi chú riêng thay vì sửa lẫn vào.
Kiểm chứng: toàn bộ test hiện có + test P1 vẫn pass; thủ công qua các luồng mở dự án, start/restart/recompile, đổi entry file, đóng tab.
````

---

### [Medium] M11 — Phiên bản Electron cũ, đóng gói chưa ký, không có cập nhật tự động

- **Nhóm**: Security / Quản lý phát hành
- **Vị trí**: `package.json` (`electron ^31.0.2`, `electron-builder ^24.13.3`); `electron-builder.yml` (`mac.identity: null`, `hardenedRuntime: false`; không có cấu hình `publish`/auto-update); `electron/main.ts` dòng 122–131 (`sandbox: false`, `webviewTag: true`).
- **Mô tả**: Electron 31 phát hành năm 2024; dự án Electron chỉ hỗ trợ bản vá bảo mật cho vài phiên bản chính gần nhất, nên rất có thể 31 đã hết hỗ trợ (mình không có số liệu hiện hành tại thời điểm viết; hãy đối chiếu với trang timeline chính thức của Electron). App tải trang preview localhost và chạy mã dự án trong `<webview>`, nên bản Chromium cũ làm tăng bề mặt rủi ro. Bản mac không ký/notarize nên Gatekeeper cảnh báo, và người dùng phải tự cập nhật.
- **Ảnh hưởng**: thiếu bản vá bảo mật Chromium; trải nghiệm cài đặt kém; khó đưa bản sửa lỗi tới người dùng.

**Prompt P20 — đưa cho AI để sửa** (sau P1 để có CI bảo vệ):
````text
Bối cảnh: package.json dùng `electron ^31.0.2`, `electron-vite ^2.3.0`, `electron-builder ^24.13.3`, `fix-path ^4.0.0`. electron-builder.yml: mac `identity: null`, `hardenedRuntime: false`, không có `publish`. electron/main.ts tạo BrowserWindow với `sandbox: false`, `contextIsolation: true`, `nodeIntegration: false`, `webviewTag: true`; preview dùng `<webview partition="persist:slidev-preview">` (src/components/PreviewPane.tsx).

Yêu cầu:
1. Tra cứu trang timeline/releases chính thức của Electron để xác định các phiên bản chính còn được hỗ trợ ở thời điểm hiện tại; đề xuất phiên bản đích (nêu căn cứ, kèm link). Nâng `electron`, `electron-vite`, `electron-builder` lên bản tương thích (đọc breaking changes giữa các major; liệt kê những thay đổi ảnh hưởng tới: `webview`, `will-attach-webview`, `setWindowOpenHandler`, `process.resourcesPath`, ESM preload, `safeStorage`, `fix-path`).
2. Sau khi nâng: chạy `npm run typecheck`, `npm test`, `npm run build`, thử `npm run dev`; kiểm tra thủ công: mở dự án, preview trong webview, source-jump (alt-click), export PDF, tạo dự án mới, đăng nhập GitHub (nếu có thể).
3. Đánh giá việc bật `sandbox: true` cho cửa sổ chính: liệt kê API nào trong electron/preload.ts đang cần Node (nếu có) và đề xuất lộ trình; KHÔNG bật nếu làm hỏng preload — chỉ báo cáo.
4. macOS: cấu hình ký + notarize (đọc thông tin từ biến môi trường, không commit bí mật), `hardenedRuntime: true` kèm entitlements tối thiểu; Windows: ghi chú ký mã (không bắt buộc). Thêm tuỳ chọn `publish` (GitHub Releases) và `electron-updater` NẾU nhóm đồng ý (hỏi lại trước khi thêm dependency; mặc định chỉ chuẩn bị cấu hình).
Ràng buộc: không đổi hành vi người dùng; không gộp thay đổi tính năng; mỗi bước một commit; nếu có lỗi sau nâng cấp thì ghi lại lỗi và cách khắc phục thay vì vá tạm.
Kiểm chứng: CI xanh trên 3 hệ điều hành; bản build chạy được; báo cáo danh sách breaking changes đã xử lý.
````

---

### [Medium] M12 — Quản lý dự án và file còn thiếu: "Xoá" là đưa cả thư mục vào Thùng rác, không nhận biết thư mục đã mất, không có thao tác file

- **Nhóm**: Maintainability / Quản lý
- **Vị trí**: `src/components/ProjectCard.tsx` dòng 43–47 và 95–99 (nút xoá hỏi xác nhận rồi gọi `onRemove`); `electron/ipc/projects.ipc.ts` dòng 95–133 (`projects:remove` dừng server rồi `shell.trashItem(realProjectPath)` toàn bộ thư mục); `electron/services/projectStore.ts` dòng 225–232 (chú thích "Filter out missing folders" nhưng không có logic); `electron/ipc/projects.ipc.ts` dòng 79–92 (`projects:addFolder` nhận `folderPath` tuỳ ý từ renderer, trong khi `HomeDashboard.tsx` dòng 62 luôn gọi không tham số); `src/components/FileTree.tsx` (chỉ chọn file, không tạo/đổi tên/xoá/tìm kiếm).
- **Mô tả**: hộp thoại xác nhận có nói rõ "chuyển vào Thùng rác", nên đây **không phải lỗi**, nhưng không có cách "bỏ dự án khỏi danh sách mà giữ nguyên thư mục", là nhu cầu rất thường gặp (dự án thêm từ thư mục có sẵn). Dự án có thư mục bị di chuyển/xoá vẫn nằm trong danh sách và chỉ báo lỗi khi mở. Nhận đường dẫn tuỳ ý từ renderer mở rộng quyền đăng ký thư mục nếu renderer bị chiếm quyền (hiện UI không dùng tham số này).
- **Ảnh hưởng**: người dùng ngại thao tác xoá, danh sách dự án dần "bẩn"; mọi thao tác file phải làm bên ngoài app.

**Kế hoạch sửa:** làm hai prompt nhỏ — **P12** (danh sách dự án) rồi **P13** (thao tác file, rủi ro cao hơn vì có xoá).

**Prompt P12 — đưa cho AI để sửa:**
````text
Bối cảnh: Electron app quản lý dự án Slidev. Hiện trạng:
- `src/components/ProjectCard.tsx` dòng 43-47: nút xoá -> `confirm("...chuyển toàn bộ thư mục này vào Thùng rác...")` -> `onRemove(project.id)`; `electron/ipc/projects.ipc.ts` handler `projects:remove` (dòng 95-133) dừng server rồi `shell.trashItem(realProjectPath)` rồi `projectStore.removeProject(id)`. Không có cách chỉ gỡ khỏi danh sách.
- `projectStore.getProjects()` (electron/services/projectStore.ts dòng 225-232) có chú thích "Filter out missing folders or keep them with flag" nhưng chưa làm gì; dự án có thư mục đã mất vẫn hiển thị bình thường và chỉ lỗi khi mở. Hàm này cũng sắp xếp mảng gốc tại chỗ mỗi lần gọi.
- `projects:addFolder` (projects.ipc.ts dòng 79-92) nhận tham số `folderPath` tuỳ ý từ renderer; UI (`src/pages/HomeDashboard.tsx` dòng 62) luôn gọi `api.projects.addFolder()` không tham số.

Yêu cầu:
1. Thêm IPC `projects:unregister(id)`: dừng server (như `remove`, từ chối nếu không xác nhận dừng được), CHỈ xoá khỏi danh sách (`projectStore.removeProject`), không đụng tới thư mục. Dọn localStorage liên quan như HomeDashboard.handleRemoveProject đang làm (khoá `react-resizable-panels:workspace-*-${id}`, `slidev-console-open-${id}`). Trong ProjectCard thay nút xoá bằng menu hai mục: "Bỏ khỏi danh sách (giữ thư mục)" (mặc định, không cần confirm nặng) và "Xoá thư mục (Thùng rác)…" (giữ confirm hiện tại, màu cảnh báo). Cập nhật preload/ipc-client/env.d.ts.
2. `projects:list` trả thêm `missing: boolean` cho mỗi dự án (kiểm tra bằng `fs.pathExists` bất đồng bộ song song bằng `Promise.all`, không dùng sync trong vòng lặp). Dự án `missing`: ProjectCard hiển thị nhãn "Không tìm thấy thư mục", vô hiệu hoá Mở/Clone, có nút "Định vị lại…" (chọn thư mục mới, validate bằng `validateSlidevFolder`, cập nhật `path` + `entryFiles` giữ nguyên `id`/`preferredPort`/`trusted`) và "Bỏ khỏi danh sách".
3. `projectStore.getProjects()` không được sắp xếp mảng gốc tại chỗ; trả bản sao đã sắp xếp (hoặc giữ thứ tự khi thêm/cập nhật `lastOpenedAt`).
4. `projects:addFolder`: bỏ tham số `folderPath` (luôn mở hộp thoại chọn thư mục) — hoặc nếu cần cho kéo-thả sau này, chỉ chấp nhận khi đường dẫn đến từ sự kiện drop đã được main xác thực; hiện tại hãy bỏ và cập nhật type.
5. Test vitest: unregister không xoá file (thư mục tạm); relocate giữ id/port/trusted; getProjects không đổi thứ tự mảng gốc.
Ràng buộc: không đổi hành vi `projects:remove` hiện có (vẫn là xoá vào Thùng rác, vì UI cũ/tính năng đang dùng); text tiếng Việt; không thêm dependency.
Kiểm chứng: typecheck + test pass; thủ công: bỏ khỏi danh sách -> thư mục còn nguyên; đổi tên thư mục dự án bên ngoài -> thẻ báo "Không tìm thấy thư mục" -> "Định vị lại" hoạt động.
````

**Prompt P13 — đưa cho AI để sửa** (sau P11; rủi ro cao vì có xoá/đổi tên, nên review kỹ trước khi chạy):
````text
Bối cảnh: cây thư mục `src/components/FileTree.tsx` hiện chỉ cho chọn file. Main process `electron/ipc/fs.ipc.ts` có `fs:readFile`, `fs:writeFile`, `fs:listTree` (hoặc `fs:listDir` nếu đã làm P11), `fs:showInFolder`, tất cả đi qua `assertInsideAllowedRoot` (electron/utils/pathGuard.ts). Với dự án cộng tác (có slidev-collab.json), mọi ghi đều phải qua `collaborationService.writeFile` để bảo đảm chỉ sửa section/asset của mình (electron/services/collaboration.ts).

Yêu cầu: thêm menu chuột phải/nút trong FileTree với: "Tệp mới", "Thư mục mới", "Đổi tên", "Xoá (Thùng rác)", "Hiện trong thư mục", "Sao chép đường dẫn tương đối". Triển khai IPC mới `fs:createFile`, `fs:createDir`, `fs:rename`, `fs:trash` trong `electron/ipc/fs.ipc.ts`:
1. Mọi đường dẫn (nguồn và đích) qua `assertInsideAllowedRoot(…, 'write')` và phải nằm TRONG cùng một dự án đã đăng ký; từ chối thao tác trên chính thư mục gốc dự án, trên `.git`, `node_modules`, và (khi là dự án cộng tác) trên bất cứ file nào ngoài section/asset của người dùng — tái dùng `collaborationService.assertWritable(root, target, undefined)`; từ chối symlink; tên file hợp lệ (không chứa `/ \ : * ? " < > |`, không rỗng, không `.`/`..`, ≤ 200 ký tự, không bắt đầu bằng khoảng trắng), từ chối ghi đè file tồn tại (trả lỗi rõ ràng; không có tuỳ chọn overwrite).
2. Xoá dùng `shell.trashItem` (không xoá vĩnh viễn); từ chối xoá file đang là entry file của dự án (`project.entryFiles`) và file đang mở có thay đổi chưa lưu (renderer phải `flush` trước; EditorPane đã có `flush()`).
3. Đổi tên: nếu đổi tên file đang mở, cập nhật `activeFilePath` của tab; nếu đổi tên entry file thì cập nhật `project.entryFiles` (qua `projectStore.updateProject`) và nếu server đang chạy với entry đó thì yêu cầu restart (hiển thị thông báo, không tự restart).
4. Renderer cập nhật cây (watcher của P11 sẽ tự cập nhật; nếu chưa có thì gọi refresh).
5. Test vitest cho logic kiểm tra tên/đường dẫn/quyền (tách thành hàm thuần `validateFsOperation(op, root, source, target, options)`): path traversal, symlink, thư mục gốc, entry file, tên không hợp lệ, trùng tên.
Ràng buộc: không bao giờ xoá vĩnh viễn; không đổi quyền hiện có; text tiếng Việt; xác nhận bằng hộp thoại trước khi xoá; không thêm dependency.
Kiểm chứng: typecheck + test pass; thủ công: tạo/đổi tên/xoá file, thử đổi tên entry file, thử thao tác ngoài section trong dự án cộng tác (phải bị chặn).
````

