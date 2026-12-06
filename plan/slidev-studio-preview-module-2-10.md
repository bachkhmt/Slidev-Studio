# Báo cáo Audit & Kế hoạch sửa — Slidev Studio · Module Preview / Đồng bộ cuộn / Click-to-Source

*Ngày review: 02/10/2026 · Phạm vi: đọc kỹ toàn bộ cụm Preview (6 file, ~1.060 dòng) và các đoạn liên quan trong `ProjectWorkspace.tsx`, `main.ts`, `settings.ipc.ts`; chạy 3 thử nghiệm nhỏ trên logic thuần (xem Phụ lục A). Các phần còn lại của dự án không nằm trong phạm vi báo cáo này (xem mục 8).*

---

## 1. Tổng quan

### 1.1 Vì sao chọn module này

Báo cáo trước (`slidev-studio-audit-report.md`) tập trung vào main process (`processManager`, `projectStore`, export/scaffold, collab), `EditorPane`, `FileTree` và re-render của `ProjectWorkspace`. Cụm **Preview** (webview + preload + định vị nguồn) hầu như chưa được phân tích: `webview-preload.ts` (529 dòng) là file lớn thứ 4 của dự án nhưng báo cáo trước chỉ nhắc tên, không có phát hiện nào. Đây lại là nơi người dùng chạm vào **mọi phút** khi soạn slide: bấm sang slide khác, cuộn, zoom, Alt-click để nhảy về Markdown, đồng bộ con trỏ editor với preview.

Để không trùng mã với báo cáo trước (H1–H3, M1–M12, L1–L6, P1–P20), báo cáo này dùng tiền tố **PV**: lỗi `PV-H1…`, `PV-M1…`, `PV-L1…`; prompt `PV-P1…`.

**Liên hệ với báo cáo trước:**

| Mục báo cáo trước | Quan hệ với báo cáo này |
|---|---|
| H2 / P5 (bọc `React.memo` cho `PreviewPane`) | Nếu đã làm P5, thì khi chạy **PV-P4** phải giữ `memo(forwardRef(...))`. PV-H1 là một nguyên nhân khác gây "render/tải lại" không liên quan đến log. |
| L5 / P18 (có nhắc "interval 500 ms") | Interval 500 ms duy nhất trong repo nằm ở `webview-preload.ts:529` → được xử lý triệt để ở **PV-P6**; có thể bỏ mục đó khỏi P18. |
| M11 / P20 (nâng Electron) | PV-H4 và PV-M7 phụ thuộc hành vi `<webview>`/isolated world của Electron; nếu nâng Electron thì chạy lại checklist ở Phụ lục B. |
| M7 / P6 (EditorPane re-render theo phím) | Độc lập. Cả hai cùng ảnh hưởng độ mượt khi gõ, nhưng sửa ở file khác nhau. |

### 1.2 Stack và quy mô của module

- **Stack**: Electron 31 (Chromium 126) · `<webview>` với `contextIsolation = true` và preload CommonJS (cấu hình ở `electron.vite.config.ts`) · React 18 · Slidev CLI `^53.0.0` (template `git-collab` ghim `53.0.0`).
- **Các file thuộc module**:

| File | Dòng | Vai trò |
|---|---|---|
| `electron/webview-preload.ts` | 529 | Chạy **trong trang Slidev** (isolated world): chế độ cuộn, zoom, wheel, drag, Click-to-Source, báo slide hiện tại |
| `src/components/PreviewPane.tsx` | 227 | Thanh công cụ + thẻ `<webview>`, gửi cấu hình xuống guest, nhận thông điệp |
| `src/lib/sourceLocator.ts` | 133 | `locateSource`: từ payload click → (file, dòng, cột, độ tin cậy) |
| `src/lib/slideIndex.ts` | 146 | `parseSlideIndex`: tách slide trong Markdown, theo dõi `src:` |
| `shared/preview-bridge.ts` | 24 | Kiểu dữ liệu `SourceClickPayload`… dùng chung hai phía |
| `electron/main.ts` (dòng 25–109) | — | Bảo vệ webview: `will-attach-webview`, `will-navigate`, `setWindowOpenHandler` |
| `src/pages/ProjectWorkspace.tsx` (dòng 152–182, 287–318, 719–737) | — | Đồng bộ editor→preview, xử lý Click-to-Source, nơi gắn `PreviewPane` |
| `electron/ipc/settings.ipc.ts` (dòng 84–90) | — | IPC `preview:getPreloadPath` |
| `tests/sourceLocator.test.ts`, `tests/slideIndex.test.ts` | 40 + 19 | Toàn bộ test hiện có của module |

- **Kiểm tra tự động đã chạy được**:
  - Môi trường review **không có mạng** (`npm install` không chạy được) và zip không kèm `node_modules` → **không chạy được** `npm run lint`, `typecheck`, `build`, `test`, và không chạy được app Electron. Mọi phát hiện về hành vi runtime của webview/React đều dựa trên **đọc code + hiểu biết về Electron/React**, chưa quan sát trên app thật.
  - Đã chạy **3 thử nghiệm** bằng Node 22 (Phụ lục A): (1) `locateSource` **thật** với đoạn Markdown tiếng Việt, (2) `parseSlideIndex` **thật** với `src:`, (3) **mô phỏng lại** logic wheel của preload (preload cần DOM/Electron nên không chạy nguyên bản được).

### 1.3 Cách đọc mức tin cậy

Mỗi phát hiện có một nhãn để bạn biết cần kiểm chứng gì trước khi giao cho AI sửa:

| Nhãn | Ý nghĩa |
|---|---|
| **[Đã chạy thử]** | Tái hiện được bằng code thật của dự án (Phụ lục A). |
| **[Mô phỏng]** | Chạy trên bản dựng lại của logic với dữ liệu giả lập; cần đo thiết bị thật để chốt tham số. |
| **[Suy luận từ code]** | Chắc chắn về ngữ nghĩa code (ví dụ vòng đời `useLayoutEffect`), nhưng hậu quả quan sát được cần thử trong app. |
| **[Cần xác nhận]** | Phụ thuộc hành vi của Electron/Slidev mà mình không kiểm chứng được ở đây. Mỗi mục có "Cách xác nhận" 3–5 phút; **nếu xác nhận không đúng, bỏ qua prompt tương ứng.** |

---

## 2. Kiến trúc hiện tại (để đọc các phát hiện bên dưới)

```
┌─────────────── Renderer (React) ────────────────┐        ┌──────── Guest: trang Slidev (webview) ────────┐
│ ProjectWorkspace                                │        │ webview-preload.ts (isolated world)            │
│   ├─ EditorPane ──cursor──► handleEditorCursor… │        │   ├─ applyPageMode(): style trực tiếp lên DOM  │
│   └─ PreviewPane  ──webview.send────────────────┼───────►│   ├─ handleWheel / drag / click / hover        │
│        <webview preload partition=persist:…>    │        │   ├─ sendSlide(): đếm slide, đọc router (?)    │
│        ◄──ipc-message (sendToHost)──────────────┼────────┤   └─ setInterval(500ms) + MutationObserver    │
└──────────────────────────────────────────────────┘        └────────────────────────────────────────────────┘
        ▲ will-attach-webview / will-navigate (electron/main.ts) ép contextIsolation, chỉ cho localhost
```

| Kênh | Hướng | Payload | Nơi gửi → nhận |
|---|---|---|---|
| `studio:set-mode` | host → guest | cấu hình điều hướng/zoom/màu/jump | `PreviewPane.sendSettingsToGuest` (dòng 79) → preload dòng 513 |
| `studio:set-jump` | host → guest | `{enabled, trigger}` | PreviewPane dòng 87 → preload dòng 519 |
| `studio:goto` | host → guest | `{no}` | `PreviewPane.goto` / dòng 92 → preload dòng 518 |
| `studio:ready` | guest → host | `{no}` | preload dòng 526 → PreviewPane dòng 130 |
| `studio:slide-changed` | guest → host | `{no, total}` | `sendSlide` (dòng 86) → PreviewPane dòng 133 |
| `studio:source-click` | guest → host | `SourceClickPayload` | `clickPayload` (dòng 422) → `onSourceClick` → `handleSourceClick` |
| `studio:wheel-nav` | guest → host | `{direction}` | `triggerPagedNavigation` (dòng 327) → host gửi phím Left/Right bằng `sendInputEvent` (dòng 137–141) |

---

## 3. Tóm tắt vấn đề

| Mức độ | Số lượng | Ghi chú |
|---|---|---|
| Critical | 0 | Không thấy lỗi sập app hay lỗ hổng khai thác trực tiếp |
| High | 4 | Tải lại preview ngoài ý muốn + trạng thái dùng chung giữa tab; trackpad nhảy nhiều slide; Click-to-Source sai với tiếng Việt; cầu nối router có khả năng không hoạt động |
| Medium | 8 | Lệch số slide khi dùng `src:`, code block, polling, gửi cấu hình lặp, drag kẹt, phụ thuộc DOM nội bộ Slidev, bảo mật webview, thiếu test |
| Low | 5 | URL Presenter, highlight kẹt, hiệu năng nhỏ, trùng lặp đường dẫn preload, selector quá rộng |
| **Tổng** | **17** | |

Danh sách theo mã: **PV-H1–H4**, **PV-M1–M8**, **PV-L1–L5**. Mỗi mục có một **Prompt PV-P#**; số P# là **thứ tự nên làm** (không trùng thứ tự mức độ). Các Low gộp chung một prompt (**PV-P13**).

---

## 4. Lộ trình đề xuất

Ước lượng công: **S** < nửa ngày · **M** 0,5–2 ngày · **L** > 2 ngày (cho một người, đã có AI hỗ trợ).

| Giai đoạn | Prompt | Mã lỗi | Việc chính | Công | Phụ thuộc |
|---|---|---|---|---|---|
| 0. Lưới an toàn & xác nhận | PV-P1 | PV-M8 | Tách logic thuần ra `shared/preview/`, thêm test hồi quy (`it.fails` mô tả bug), thêm bộ đếm chẩn đoán để xác nhận PV-H1/H4 | M | — |
| 1. Sửa nhanh, rủi ro thấp | PV-P2 | PV-H3 | Chuẩn hoá văn bản dùng chung (bỏ dấu tiếng Việt, `đ→d`), sửa `occurrenceIndex`, hạ nhãn khi đoán | S | PV-P1 |
| | PV-P3 | PV-H2 | Máy trạng thái cử chỉ wheel (hết nhảy nhiều slide, có phân rã theo thời gian) | M | PV-P1 |
| 2. Vòng đời & cầu nối | PV-P4 | PV-H1 | Viết lại vòng đời `PreviewPane` (callback ref, không reset ref trong cleanup, trạng thái theo từng dự án) | M | PV-P1; phối hợp P5 báo cáo trước |
| | PV-P5 | PV-H4 | Cầu nối main-world (`executeInMainWorld`) để đọc/đẩy router Slidev | M | PV-P1, **sau khi xác nhận PV-H4** |
| | PV-P6 | PV-M3 | Bỏ polling 500 ms, dùng Navigation API + phương án lùi chậm | S | PV-P5 |
| | PV-P7 | PV-M4 | Gửi cấu hình theo diff, `applyPageMode` bất biến, tái áp dụng style cho node mới | M | PV-P4, PV-P6 |
| 3. Đồng bộ editor ↔ preview | PV-P8 | PV-M1 | `buildSlideMap`: mở rộng `src:` đệ quy, cache, bỏ nhánh code chết | M | PV-P2; cross-check `slideMeta` cần PV-P5 |
| | PV-P9 | PV-M2 | Định vị code block bằng nội dung thay vì chỉ số `<pre>` | S | PV-P2 |
| 4. Độ bền & bảo mật | PV-P10 | PV-M6 | Bảng selector Slidev + dò tương thích + lùi về chế độ "theo trang" | M | PV-P5 |
| | PV-P11 | PV-M7 | Chốt origin từ host, partition theo dự án, validate payload | M | PV-P4, PV-P5 |
| | PV-P12 | PV-M5 | Drag-scroll: pointer capture, ngưỡng kéo, loại trừ vùng chọn | S | PV-P1 |
| 5. Dọn dẹp | PV-P13 | PV-L1–L5 | URL Presenter, highlight kẹt, O(n²), hợp nhất đường dẫn preload, selector slide | S | PV-P7 |

**Lưu ý quan trọng về xung đột:** hầu hết prompt đều sửa `electron/webview-preload.ts` (529 dòng, một file). Hãy làm **tuần tự, mỗi prompt một commit/PR, merge xong mới chạy prompt kế**. Mỗi prompt bên dưới ghi rõ hàm nào được phép đụng để hạn chế xung đột.

### 4.1 Thứ tự "xác nhận trước khi sửa" (khoảng 20 phút)

Ba mục sau phụ thuộc hành vi runtime mà mình chưa quan sát được. Hãy chạy các bước xác nhận **trước** khi giao prompt, để không sửa một lỗi không có thật:

1. **PV-H1(a)** — đếm số lần `did-start-loading` khi bấm Zoom và khi đổi một cài đặt không liên quan.
2. **PV-H1(b)** — mở dự án lần đầu trong phiên, kiểm tra thanh "Slide X / Y" có cập nhật khi bấm →.
3. **PV-H4** — thanh công cụ có hiện "Slide 5 / 5" (tổng = số hiện tại) khi bạn đang ở slide 5 của một deck dài hơn không?

Nếu cả ba "không có lỗi" thì bỏ PV-P4(a)/PV-P5, giữ các mục còn lại (PV-H2, PV-H3 đã tái hiện được bằng code/mô phỏng).

### 4.2 Cách đo trước/sau

Ghi baseline trước PV-P2 để biết mỗi bước có hiệu quả không. Dùng cùng một deck kiểm thử (Phụ lục B).

| # | Chỉ số | Cách đo | Mong đợi sau sửa |
|---|---|---|---|
| 1 | Số lần tải lại webview khi bấm Zoom ± hoặc đổi cài đặt không liên quan (cỡ chữ editor) | Gắn `did-start-loading` bằng đoạn mã ở PV-H1 | 0 |
| 2 | Số slide bị nhảy sau **một** cú vuốt trackpad (chế độ theo trang) | Vuốt 10 lần, ghi số slide đổi mỗi lần | luôn 1 |
| 3 | Độ chính xác Click-to-Source với deck tiếng Việt | Alt-click 20 từ ngắn lặp lại ("là", "và", "của", "để"…), đếm số lần mở đúng dòng | 20/20 hoặc nhãn "gần đúng" khi không chắc |
| 4 | Thanh "Slide N / Tổng" | So với số slide thật của deck, ở cả 3 chế độ | Tổng đúng |
| 5 | Chuyển giữa 2 tab đang chạy | Ghi slide hiển thị của tab đích | Slide đã nhớ của chính tab đó (hoặc 1) |
| 6 | Độ trễ cập nhật bộ đếm khi bấm →/← | Quay màn hình 60 fps, đếm khung | ≤ 1–2 khung (hiện ≤ 500 ms) |
| 7 | Hoạt động nền khi webview rảnh | DevTools của webview → Performance, ghi 10 s không thao tác, đếm timer fired | 0 (hoặc ≤ 5) |

---

## 5. Danh sách vấn đề (sắp theo mức độ giảm dần)

### [High] PV-H1 — `PreviewPane`: vòng đời listener/ref gắn vào dependency của effect; trạng thái slide dùng chung giữa các tab

- **Nhóm**: Logic bug / State management (kèm Performance)
- **Mức tin cậy**: **[Suy luận từ code]** cho (a) và (c); **[Cần xác nhận]** cho (b)
- **Vị trí**: `src/components/PreviewPane.tsx` dòng 44–56 (state + ref cấp component), dòng 76–94 (`sendSettingsToGuest`), dòng 96–115 (effect gán `src`), dòng 123–126, dòng 144–163 (`useLayoutEffect` đăng ký listener và **cleanup reset ref**), dòng 222 (`<webview>` chỉ render khi `status === 'running' && url && preloadPath`); `src/pages/ProjectWorkspace.tsx` dòng 719–737 (`<PreviewPane>` không có `key`).
- **Mô tả**: có ba vấn đề cùng gốc — *trạng thái gắn với vòng đời của effect/component thay vì vòng đời của thẻ `<webview>` và của từng dự án*.

  **(a) Cleanup reset ref ngoài ý muốn.** `useLayoutEffect` ở dòng 144–163 có dependency `[handleGuestMessage, sendSettingsToGuest]`; `sendSettingsToGuest` lại phụ thuộc `[settings.preview, theme.kind, theme.bg, zoomFactor]`. Mỗi lần các giá trị này đổi, React chạy **cleanup** của lần trước:

  ```ts
  // dòng 155-162
  return () => {
    guest.removeEventListener('ipc-message', onMessage) /* ... */
    domReadyRef.current = false
    assignedUrlRef.current = ''      // <- reset mỗi khi settings/zoom/theme đổi
  }
  ```
  Effect gán `src` (dòng 96–115) chạy ngay sau đó, thấy `!assignedUrlRef.current` → nhánh `serverChanged || !assignedUrlRef.current || …` đúng → `webviewRef.current.src = nextUrl`. Đồng thời `sendSettingsToGuest()` return sớm vì `domReadyRef.current === false`. Kết quả: **bất kỳ lần đổi `settings.preview` nào, hoặc bấm Zoom ±, hoặc đổi theme, đều làm webview điều hướng lại**; cấu hình mới chỉ tới guest sau lần `dom-ready` tiếp theo. Lưu ý `settings:changed` được main broadcast với object mới hoàn toàn (`SettingsContext.tsx` dòng 42 `onChange(setSettings)`), nên *đổi bất kỳ cài đặt nào* (kể cả cỡ chữ editor) làm `settings.preview` đổi identity.

  **(b) Listener có thể chưa được gắn ở lần chạy đầu.** `PreviewPane` được mount cùng workspace khi trạng thái còn `starting`; lúc đó `webviewRef.current === null` nên `useLayoutEffect` thoát sớm và **không đăng ký gì**. Khi `status` chuyển `running`, `<webview>` mới được render, nhưng effect đăng ký không chạy lại vì `status`/`url` không nằm trong dependency của nó. Nó chỉ chạy lại khi một dependency khác đổi (ví dụ đổi cài đặt, bấm Zoom) — tức là đúng vào cơ chế gây (a). Nếu đúng như suy luận, ở lần mở dự án đầu tiên guest vẫn chạy với cấu hình mặc định của preload, nhưng host **không nhận** `studio:slide-changed`/`studio:source-click` cho tới khi có dependency đổi.

  **(c) Trạng thái dùng chung giữa các tab.** `currentSlide`, `zoomFactor`, `previousModeRef`, `loadedUrlRef`, `assignedUrlRef` đều là state/ref của **một** instance `PreviewPane`, trong khi `ProjectWorkspace` dùng lại đúng instance đó cho mọi tab. Khi chuyển từ tab A (đang ở slide 7) sang tab B, effect dòng 96–115 thấy `loadedUrlRef.current !== url` và tính `slideNo = restoreSlideNo || currentSlideRef.current || 1` — tức **slide 7 của A** — rồi mở `/7` cho dự án B (nếu B ngắn hơn, Slidev sẽ báo route không tồn tại hoặc chuyển về slide 1). `restoreSlideAfterRestart` mặc định là `true` nên dòng 117–121 cũng không reset về 1.
- **Ảnh hưởng**: (a) preview nháy/tải lại mỗi lần bấm Zoom hoặc đổi cài đặt, mất trạng thái bước click (`v-click`) đang xem, và cấu hình mới đến chậm; (b) bộ đếm slide, chế độ cuộn, Click-to-Source có thể không hoạt động ở lần mở đầu; (c) chuyển tab luôn mở dự án đích ở sai slide. Đây là các lỗi *trải nghiệm cốt lõi* khi làm việc nhiều dự án.
- **Cách xác nhận** (5 phút; mở DevTools của cửa sổ chính bằng `Cmd+Opt+I` / `Ctrl+Shift+I`, hoặc chạy `npm run dev`):
  1. Mở một dự án đang chạy, dán vào Console:
     ```js
     const w = document.querySelector('webview'); let n = 0
     w.addEventListener('did-start-loading', () => console.log('LOAD #' + (++n), new Date().toISOString()))
     ```
     Bấm Zoom `+` một lần, rồi đổi một cài đặt không liên quan (ví dụ *Cài đặt → Editor → cỡ chữ*) rồi quay lại. Nếu thấy `LOAD #1`, `LOAD #2`… → (a) đúng. Mong đợi sau sửa: không có dòng `LOAD`.
  2. Tắt hẳn app, mở lại, mở **một** dự án (chưa chạm vào cài đặt nào). Bấm phím → trong preview vài lần. Nếu "Slide X / Y" đứng yên ở "Slide 1 / 1" → (b) đúng.
  3. Mở dự án A (≥ 10 slide) và dự án B; ở A tiến tới slide 7; bấm tab B. Nếu B mở ở slide 7 (hoặc báo lỗi route) → (c) đúng.

**Kế hoạch sửa:**
1. **Vòng đời theo thẻ `<webview>`**: dùng callback ref lưu phần tử vào `useState` (`const [guest, setGuest] = useState<WebviewTag | null>(null)`), đăng ký listener trong `useEffect(..., [guest])` và gỡ ở cleanup của chính effect đó. Handler đọc dữ liệu mới nhất qua `useRef` để identity ổn định, **không** đưa `settings`/`zoomFactor` vào dependency.
2. **Ref điều hướng chỉ reset khi phần tử đổi** (effect riêng `useEffect(() => () => { domReadyRef.current = false; assignedUrlRef.current = '' }, [guest])`), không bao giờ reset trong cleanup của effect phụ thuộc cấu hình.
3. **Tách "quyết định điều hướng" thành hàm thuần** `decidePreviewNavigation(input)` trả `{ action: 'assign' | 'none', nextUrl }` (file `src/lib/previewNavigation.ts`) để test được; effect gán `src` chỉ phụ thuộc `[guest, url, status, projectId, navMode, restoreSuffix, restoreSlideNo]`, **không** phụ thuộc zoom/theme/settings khác.
4. **Cấu hình gửi xuống guest** dựa trên khoá nội dung (`JSON.stringify` của object cấu hình hiệu lực) thay vì identity của object; gửi khi khoá đổi hoặc khi guest vừa `dom-ready`.
5. **Trạng thái theo dự án**: thêm prop `projectId`, lưu `{ slide, total, zoom }` theo `projectId` trong một `Map` cấp module; truyền `key={projectId}` cho `<PreviewPane>` để mỗi dự án có thẻ `<webview>` mới (đồng thời mở đường cho PV-M7 dùng partition riêng). Khi mount, khởi tạo từ `Map` (mặc định slide 1). Bỏ qua thông điệp `studio:*` đến từ origin khác với `url` hiện tại (tránh gán nhầm slide của dự án cũ).
6. Giữ `PreviewPaneHandle` (`getCurrentSuffix`, `getCurrentSlideNo`, `goto`) và các prop hiện có; nếu báo cáo trước đã làm P5 thì giữ `memo(forwardRef(...))`.

**Prompt PV-P4 — đưa cho AI để sửa** (sau PV-P1; nên chạy bước xác nhận ở trên trước):
````text
Bối cảnh: dự án Electron 31 + React 18 + TypeScript (electron-vite) "Slidev Studio". File `src/components/PreviewPane.tsx` (227 dòng) hiển thị một thẻ `<webview partition="persist:slidev-preview">` chạy Slidev dev server và gửi/nhận thông điệp `studio:*` với preload của guest. `src/pages/ProjectWorkspace.tsx` dùng CÙNG MỘT instance PreviewPane cho mọi tab dự án (dòng ~719-737, không có `key`) và gọi các hàm của handle `previewRef` (`getCurrentSuffix`, `getCurrentSlideNo`, `goto`).

Hiện trạng có 3 lỗi cùng gốc (trạng thái gắn với vòng đời effect thay vì vòng đời thẻ webview / dự án):

(a) useLayoutEffect đăng ký listener có CLEANUP reset ref:
```ts
// dòng 144-163
useLayoutEffect(() => {
  const guest = webviewRef.current
  if (!guest) return
  /* addEventListener: ipc-message, dom-ready, destroyed, did-finish-load */
  return () => {
    /* removeEventListener ... */
    domReadyRef.current = false
    assignedUrlRef.current = ''          // <- chạy mỗi khi deps đổi
  }
}, [handleGuestMessage, sendSettingsToGuest])   // sendSettingsToGuest phụ thuộc [settings.preview, theme.kind, theme.bg, zoomFactor]
```
Effect gán src ngay sau đó thấy `!assignedUrlRef.current` và gán lại `webviewRef.current.src = nextUrl` (dòng 96-115) => webview TẢI LẠI mỗi khi settings/zoom/theme đổi; còn `sendSettingsToGuest()` return sớm vì `domReadyRef.current === false`.
(b) `<webview>` chỉ render khi `status === 'running' && url && preloadPath` (dòng 222), nhưng effect đăng ký listener không phụ thuộc status/url nên có thể chạy khi `webviewRef.current === null` và KHÔNG chạy lại khi webview xuất hiện.
(c) `currentSlide`, `zoomFactor`, `loadedUrlRef`, `assignedUrlRef`, `previousModeRef` là của một instance dùng chung cho mọi tab; khi đổi tab, effect dòng 96-115 mở dự án mới ở `currentSlideRef.current` của dự án cũ.

Yêu cầu:
1. Thêm prop `projectId: string` vào `PreviewPaneProps` và truyền từ ProjectWorkspace, đồng thời đặt `key={projectId}` cho `<PreviewPane>`.
2. Dùng callback ref: `const [guest, setGuest] = useState<any>(null)`; `<webview ref={setGuest} .../>`; vẫn cập nhật `webviewRef.current = guest` để mã cũ dùng được. Đăng ký/gỡ listener trong `useEffect(() => {...}, [guest])`. Handler lấy dữ liệu mới nhất qua `useRef` (ví dụ `handlersRef.current = { onSourceClick, sendSettingsToGuest }`) để không phải đưa chúng vào dependency. Cleanup của effect này CHỈ gỡ listener. Đặt riêng `useEffect(() => () => { domReadyRef.current = false; assignedUrlRef.current = '' }, [guest])`. Đặt `domReadyRef.current = false` khi nhận `did-start-loading`, `true` khi nhận `dom-ready`/`did-finish-load`.
3. Tạo `src/lib/previewNavigation.ts` với hàm thuần `decidePreviewNavigation({ guestReady: boolean, status, url, loadedUrl, assignedUrl, previousMode, navMode, currentSlide, restoreSlideNo, restoreSuffix }): { action: 'assign' | 'none'; nextUrl: string; nextLoadedUrl: string }` giữ đúng quy tắc routeUrl hiện có (dòng 34-38: paged => `${root}/${slide}`; chế độ cuộn => `${root}/overview?mode=preview&slideNo=${slide}`) và điều kiện gán src hiện có (serverChanged || chưa gán || (modeChanged && routeChanged)). Effect gán src gọi hàm này và CHỈ phụ thuộc `[guest, url, status, projectId, settings.preview.navMode, restoreSuffix, restoreSlideNo]`. Bấm Zoom, đổi theme hay đổi cài đặt khác KHÔNG ĐƯỢC dẫn tới action 'assign'.
4. Cấu hình gửi xuống guest: tính `config` (đúng các trường hiện đang gửi ở dòng 79-90) và `configKey = JSON.stringify(config)`; `useEffect(() => { sendSettingsToGuest() }, [configKey, guest])`; `sendSettingsToGuest` là hàm ổn định đọc config từ ref. Gửi lại khi `dom-ready`. Không gửi khi `domReadyRef.current === false`.
5. Trạng thái theo dự án: tạo `const previewMemory = new Map<string, { slide: number; total: number; zoom: number }>()` ở cấp module (ngoài component). Khởi tạo `currentSlide`/`zoomFactor` từ `previewMemory.get(projectId)` (mặc định `{no:1,total:1}`/1); mỗi khi `studio:slide-changed` hoặc đổi zoom thì ghi lại cho `projectId`. Bỏ qua thông điệp từ guest nếu origin của `guest.getURL()` khác origin của prop `url` (bọc try/catch; nếu không đọc được URL thì vẫn nhận).
6. Giữ nguyên: `PreviewPaneHandle` (`getCurrentSuffix`, `getCurrentSlideNo`, `goto`), các prop khác, `onRestoreComplete` được gọi đúng một lần sau khi gán src theo restore, cơ chế `restoreSuffix`/`restoreSlideNo`, và toàn bộ chuỗi tiếng Việt. Nếu file đang được bọc `memo(forwardRef(...))` (từ một thay đổi trước) thì giữ nguyên cách bọc.
7. Test vitest (môi trường node, không cần DOM) cho `decidePreviewNavigation` trong `tests/previewNavigation.test.ts`: (i) đổi zoom/theme/settings khác => 'none'; (ii) url đổi => 'assign' đúng slide của dự án mới; (iii) đổi navMode => 'assign' sang route mới; (iv) lần đầu (assignedUrl rỗng) => 'assign'; (v) có restoreSuffix ở chế độ paged => dùng suffix.
Ràng buộc: không thêm dependency; không đổi IPC; không đụng `electron/webview-preload.ts` trong prompt này; không đổi hành vi các nút trên thanh công cụ.
Kiểm chứng: `npm run typecheck` và `npm test` pass. Thủ công (gắn `did-start-loading` như mô tả ở phần "Cách xác nhận"): (1) bấm Zoom ± và đổi cỡ chữ editor => KHÔNG có LOAD mới; (2) mở 2 dự án, ở dự án A tới slide 7, sang B rồi quay lại A => B mở ở slide của chính B (mặc định 1), A quay lại slide 7; (3) mở app mới hoàn toàn, mở 1 dự án, bấm phím => "Slide X / Y" cập nhật ngay.
````

---

### [High] PV-H2 — Cuộn chuột/trackpad ở chế độ "theo trang": một cú vuốt nhảy nhiều slide; bộ cộng dồn không phân rã theo thời gian

- **Nhóm**: Logic bug (UX cốt lõi)
- **Mức tin cậy**: **[Mô phỏng]** (logic được dựng lại; cần đo sự kiện thật từ thiết bị — cách đo ở dưới)
- **Vị trí**: `electron/webview-preload.ts` dòng 24–25 (`lastWheelAt`, `wheelAccumulator`), dòng 330–364 (`handleWheel`, đặc biệt 342–355), dòng 326–328 (`triggerPagedNavigation`); `src/components/PreviewPane.tsx` dòng 137–141 (chuyển `studio:wheel-nav` thành phím Left/Right).
- **Mô tả**: đoạn quyết định điều hướng hiện tại:
  ```ts
  // webview-preload.ts dòng 343-355
  if (config.navMode === 'paged') {
    if (config.wheelAxis !== 'both' && config.wheelAxis !== axis) return
    const delta = axis === 'horizontal' ? event.deltaX : event.deltaY
    if (Math.abs(delta) < 8) return
    event.preventDefault()
    wheelAccumulator += delta
    const now = Date.now()
    if (now - lastWheelAt < 350 || Math.abs(wheelAccumulator) < 75) return
    const direction = wheelAccumulator > 0 ? 1 : -1
    wheelAccumulator = 0
    lastWheelAt = now
    triggerPagedNavigation(direction)
    return
  }
  ```
  Ba điểm yếu: (1) `lastWheelAt` chỉ được cập nhật **khi đã điều hướng**, không phải ở mỗi sự kiện wheel. Trackpad (đặc biệt macOS) tiếp tục phát sự kiện quán tính suy giảm trong khoảng một giây sau khi tay nhấc; sau 350 ms khoá, sự kiện quán tính kế tiếp lại đủ ngưỡng → điều hướng lần nữa, cứ thế mỗi ~350 ms. (2) `wheelAccumulator` không có phân rã thời gian và không reset khi đổi chiều: hai lần cuộn nhẹ cách nhau vài giây vẫn cộng dồn thành một lần chuyển slide. (3) Mỗi sự kiện wheel đều đi ngược cây DOM gọi `getComputedStyle` (dòng 333–340) dù đã biết kết quả từ sự kiện đầu của cùng cử chỉ. Ngoài ra không xử lý `event.deltaMode` (dòng/trang).
- **Ảnh hưởng**: người dùng trackpad (dự án có script cài app macOS nên đây là nhóm chính) vuốt một lần có thể nhảy 2–4 slide, phải vuốt lại để quay về; chuột có nấc thì ổn. Đây là hành vi mặc định (`wheelAxis: 'both'`, chế độ `paged`).
- **Kết quả mô phỏng** (Phụ lục A.2; một cú vuốt = 68 sự kiện trong ~1,07 s, delta giảm dần từ 90): **4 lần điều hướng cho một cú vuốt**; hai lần cuộn 60 px cách nhau 5 s: **1 lần điều hướng** dù mỗi lần riêng lẻ chưa đủ ngưỡng; chuột 3 nấc trong 160 ms: 1 lần (đúng).
- **Cách xác nhận trên thiết bị thật** (cũng là cách thu dữ liệu để chỉnh tham số): mở DevTools của webview (trong Console cửa sổ chính: `document.querySelector('webview').openDevTools()`), dán `addEventListener('wheel', e => console.log(Date.now(), e.deltaX, e.deltaY, e.deltaMode), { passive: true })`, vuốt một lần, sao chép chuỗi log. Số slide đổi sau một cú vuốt là chỉ số #2 ở mục 4.2.

**Kế hoạch sửa:**
1. Tách thành hàm thuần `createWheelGesture(options)` (file `shared/preview/wheelGesture.ts`) — máy trạng thái nhận từng mẫu `{t, dx, dy, deltaMode, viewportHeight}` và trả `-1 | 0 | 1`.
2. Quy tắc: *cử chỉ* kết thúc khi khoảng lặng giữa hai sự kiện ≥ `gestureGapMs` (≈ 140 ms); đầu mỗi cử chỉ reset bộ cộng dồn và **khoá trục** theo trục có |delta| lớn hơn; sau khi điều hướng, **khoá cho tới hết cử chỉ** (nuốt đuôi quán tính), trừ khi độ lớn delta tăng mạnh trở lại (`reboundFactor` ≈ 1,6 lần sự kiện trước — người dùng vuốt tiếp trong lúc quán tính còn); đổi dấu thì reset bộ cộng dồn; có `cooldownMs` tối thiểu giữa hai lần điều hướng.
3. Chuẩn hoá `deltaMode` (1 → ×16 px, 2 → ×chiều cao viewport).
4. Preload: kiểm tra "phần tử cuộn được ở dưới con trỏ" **một lần ở đầu mỗi cử chỉ** rồi dùng kết quả cho cả cử chỉ; giữ `ctrlKey/metaKey` → bỏ qua (pinch-zoom).
5. Hằng số đặt tên, có test với các chuỗi sự kiện tổng hợp và (nếu có) chuỗi thu từ thiết bị thật.

**Prompt PV-P3 — đưa cho AI để sửa** (sau PV-P1):
````text
Bối cảnh: Electron 31 + TypeScript. File `electron/webview-preload.ts` (preload CommonJS của <webview> chứa trang Slidev, bundle bằng electron-vite) xử lý cuộn chuột để chuyển slide ở chế độ "paged". Biến cấp module (dòng 24-25): `let lastWheelAt = 0`, `let wheelAccumulator = 0`. Hàm `handleWheel` (dòng 330-364), đoạn paged (dòng 342-355):
```ts
const axis = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? 'horizontal' : 'vertical'
if (config.navMode === 'paged') {
  if (config.wheelAxis !== 'both' && config.wheelAxis !== axis) return
  const delta = axis === 'horizontal' ? event.deltaX : event.deltaY
  if (Math.abs(delta) < 8) return
  event.preventDefault()
  wheelAccumulator += delta
  const now = Date.now()
  if (now - lastWheelAt < 350 || Math.abs(wheelAccumulator) < 75) return
  const direction = wheelAccumulator > 0 ? 1 : -1
  wheelAccumulator = 0
  lastWheelAt = now
  triggerPagedNavigation(direction)   // gửi 'studio:wheel-nav' lên host, host giả lập phím Left/Right
  return
}
```
Trước đoạn đó (dòng 332-341) có vòng lặp đi ngược cây DOM với `getComputedStyle` để bỏ qua khi con trỏ đang ở trên phần tử cuộn được.
Lỗi: `lastWheelAt` chỉ cập nhật khi đã điều hướng nên sự kiện quán tính của trackpad (kéo dài ~1 s) cứ ~350 ms lại kích hoạt thêm một lần chuyển slide (mô phỏng: 1 cú vuốt => 4 lần); `wheelAccumulator` không phân rã theo thời gian nên hai lần cuộn nhẹ cách nhau 5 s vẫn cộng dồn thành 1 lần chuyển; không chuẩn hoá `deltaMode`.

Yêu cầu:
1. Tạo `shared/preview/wheelGesture.ts` (thuần TypeScript, không phụ thuộc DOM/Electron) export:
```ts
export interface WheelGestureOptions { thresholdPx: number; minDeltaPx: number; gestureGapMs: number; cooldownMs: number; reboundFactor: number }
export interface WheelSample { t: number; dx: number; dy: number; deltaMode?: 0 | 1 | 2; viewportHeight?: number }
export const DEFAULT_WHEEL_OPTIONS: WheelGestureOptions  // gợi ý: 75, 4, 140, 200, 1.6
export function createWheelGesture(options?: Partial<WheelGestureOptions>, axisFilter?: 'horizontal' | 'vertical' | 'both'): { feed(sample: WheelSample): -1 | 0 | 1; reset(): void; isNewGesture(sample: WheelSample): boolean }
```
Quy tắc: (a) chuẩn hoá delta về pixel theo deltaMode (1 => *16, 2 => *viewportHeight); (b) mỗi sự kiện đều cập nhật `lastEventAt`; nếu khoảng lặng > gestureGapMs thì bắt đầu cử chỉ mới: reset bộ cộng dồn, bỏ khoá, bỏ trục đã khoá; (c) trục được khoá ở sự kiện đầu của cử chỉ (trục có |delta| lớn hơn; `axisFilter` khác 'both' thì chỉ nhận đúng trục đó, các sự kiện trục kia trả 0); (d) |delta| < minDeltaPx thì trả 0 nhưng vẫn tính là "cử chỉ còn sống"; (e) cộng dồn theo trục đã khoá, đổi dấu thì reset bộ cộng dồn; khi |tổng| >= thresholdPx và đã qua cooldownMs kể từ lần điều hướng trước thì trả hướng (+1/-1), reset bộ cộng dồn và KHOÁ tới hết cử chỉ; (f) khi đang khoá, nếu |delta| của sự kiện hiện tại > reboundFactor * |delta| của sự kiện liền trước và |delta| >= thresholdPx/2 thì coi là cử chỉ mới (người dùng vuốt tiếp trong lúc quán tính) và mở khoá; còn lại trả 0.
2. Trong `electron/webview-preload.ts` chỉ sửa: hai biến dòng 24-25 (xoá), hàm `handleWheel` (dùng `createWheelGesture`; tạo lại instance khi `config.wheelAxis` đổi), giữ nguyên `triggerPagedNavigation`, giữ `if (event.ctrlKey || event.metaKey) return`. Kiểm tra "phần tử cuộn được dưới con trỏ" chỉ làm ở sự kiện đầu của mỗi cử chỉ (dùng `isNewGesture`) và cache kết quả cho đến khi cử chỉ mới; nếu cuộn được thì KHÔNG preventDefault và KHÔNG điều hướng (đúng như hiện tại). Nhánh `scroll-horizontal` (dòng 357-363) giữ nguyên.
3. Test vitest `tests/wheelGesture.test.ts` (môi trường node) với bộ sinh sự kiện tổng hợp:
   - trackpad: 68 sự kiện cách nhau 16 ms, delta bắt đầu 90 và nhân 0,965 mỗi bước đến khi < 8 => ĐÚNG 1 lần điều hướng (+1);
   - hai cú vuốt trên cách nhau 400 ms im lặng => 2 lần;
   - vuốt thứ hai bắt đầu trong lúc đuôi quán tính của lần đầu với delta nhảy từ ~10 lên 80 => 2 lần;
   - chuột 3 nấc 100px cách nhau 400 ms => 3 lần; cách nhau 60 ms => 1 lần;
   - hai lần cuộn 60px cách nhau 5000 ms => 0 lần;
   - +40,+40 rồi -100 => reset bộ cộng dồn, chưa điều hướng, sau đó -100 nữa => -1;
   - deltaMode=1 (dòng) 5 dòng => tương đương 80px;
   - axisFilter 'vertical' bỏ qua sự kiện ngang.
Ràng buộc: không đổi settings/UI; không đổi kênh `studio:wheel-nav`; không thêm dependency; chỉ import file shared bằng đường dẫn tương đối (`../shared/preview/wheelGesture`) và xác nhận electron-vite vẫn bundle được preload (`npm run build`). Hằng số đặt tên ở một nơi để chỉnh được.
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass. Thủ công trên trackpad: 10 cú vuốt chuyển đúng 10 slide; vuốt chậm 2 ngón không nhảy; chuột có nấc mỗi nấc 1 slide khi nấc cách nhau > ~0,2 s. Báo cáo các hằng số đã chọn và lý do.
````

---

### [High] PV-H3 — Click-to-Source với tiếng Việt: chỉ số lần xuất hiện được đếm theo hai chuẩn hoá khác nhau nên nhảy sai dòng nhưng vẫn gắn nhãn "exact"

- **Nhóm**: Logic bug
- **Mức tin cậy**: **[Đã chạy thử]** (Phụ lục A.1, chạy `locateSource` thật)
- **Vị trí**: `electron/webview-preload.ts` dòng 375 (từ được bấm), 390–404 (đếm `beforeCount` bằng `toLocaleLowerCase()` **giữ dấu**); `src/lib/sourceLocator.ts` dòng 12–14 (`normalizeText` dùng NFD **bỏ dấu**), 109–120 (chọn `matches[Math.min(occurrenceIndex, matches.length - 1)]` và luôn gắn `'exact'`), 81–89 (`fuzzyScore` tách token bằng `/[^a-z0-9]+/`).
- **Mô tả**: phía DOM (preload) đếm "từ này đã xuất hiện mấy lần trước chỗ bấm" theo so khớp **có dấu** ("là" ≠ "la"), còn phía Markdown (`locateSource`) tìm tất cả vị trí theo so khớp **đã bỏ dấu** ("là", "la", "lá", "lạ"… đều thành "la"). Hai bên đếm khác nhau nên `occurrenceIndex` chỉ vào sai lần xuất hiện. Thêm vào đó:
  - khi `occurrenceIndex` vượt số kết quả, mã im lặng chốt vào kết quả cuối và vẫn gắn `confidence: 'exact'` — người dùng không được cảnh báo (toast ở `ProjectWorkspace.tsx` dòng 310–312 chỉ cảnh báo với `'slide'`/`'fuzzy'`);
  - chữ `đ` không có dạng tổ hợp nên không bị `NFD` bỏ, nhưng lại bị `fuzzyScore` coi là ký tự phân tách token (`[^a-z0-9]` ) → "đường" thành token "uong"; ký tự ngoài Latin (CJK…) bị loại hoàn toàn → điểm 0 → rơi xuống `'slide'`;
  - các dòng không hiển thị ra DOM nhưng nằm trong khoảng slide (`<script setup>`, `<style>`, comment `<!-- -->` nhiều dòng) vẫn bị tính là một lần xuất hiện, làm lệch `occurrenceIndex` của các lần bấm phía sau chúng.
- **Ảnh hưởng**: người dùng chính của app (template `hcmut-bach`, giao diện tiếng Việt) thường bấm vào từ chức năng ngắn ("là", "và", "của", "để", "có"…) — chính là loại từ dễ va chạm khi bỏ dấu. Kết quả là nhảy nhầm dòng với toast "Đã mở dòng N…" tự tin, không có dấu hiệu nghi ngờ.
- **Tái hiện** (kết quả thật): Markdown 4 dòng `# Tổng quan` / `- Cái này la gì` / `- Đây là ví dụ` / `- Đó là kết quả`. Bấm "là" ở dòng 4 (DOM đếm 1 lần "là" trước đó ở dòng 3 → `occurrenceIndex = 1`) ⇒ `locateSource` trả **dòng 3**, `confidence: 'exact'`. Với `occurrenceIndex = 99` trả dòng 4, vẫn `'exact'`.

**Kế hoạch sửa:**
1. Tạo `shared/preview/textNormalize.ts` với **một** hàm `foldText` dùng cho cả hai phía: NFD → bỏ dấu tổ hợp → `đ→d`, `Đ→D` → `toLowerCase()` (không dùng `toLocaleLowerCase`, tránh phụ thuộc locale) → gộp khoảng trắng. Preload và `sourceLocator` đều import từ đây (electron-vite sẽ bundle).
2. Preload đếm `occurrenceIndex` bằng `foldText` trên từng text node và từ khoá, cùng quy tắc bước nhảy không chồng lấn như `locateSource`.
3. `locateSource`: bỏ qua các vùng không hiển thị khi quét (`<script>`, `<style>`, `<!-- -->` nhiều dòng); khi có nhiều ứng viên, tính điểm ngữ cảnh (`context`) cho từng ứng viên; nếu ứng viên theo `occurrenceIndex` có điểm ngữ cảnh thấp rõ rệt so với ứng viên tốt nhất → chọn ứng viên tốt nhất và đánh nhãn `'fuzzy'`; nếu `occurrenceIndex ≥ số ứng viên` → `'fuzzy'`, không còn `'exact'`.
4. `fuzzyScore`: tách token bằng `\p{L}\p{N}` sau `foldText` (không phụ thuộc `a-z0-9`).
5. Test hồi quy tiếng Việt, cả "chữ ngắn lặp lại" lẫn bảng/danh sách.

**Prompt PV-P2 — đưa cho AI để sửa** (sau PV-P1):
````text
Bối cảnh: Electron + React + TypeScript, tính năng "Click-to-Source" của Slidev Studio: Alt-click vào nội dung trong preview (webview) để mở đúng dòng trong Markdown. Hai phía:
- Guest preload `electron/webview-preload.ts`, hàm `clickPayload` (dòng 366-423), tính `occurrenceIndex` = "từ được bấm đã xuất hiện bao nhiêu lần trước chỗ bấm trong slide":
```ts
const normalized = clickedText.toLocaleLowerCase()
let beforeCount = 0
if (normalized && node?.nodeType === Node.TEXT_NODE) {
  const walker = document.createTreeWalker(slide, NodeFilter.SHOW_TEXT)
  let current: Node | null
  while ((current = walker.nextNode())) {
    if (current === node) break
    const hay = (current.textContent || '').toLocaleLowerCase()
    let cursor = 0
    while ((cursor = hay.indexOf(normalized, cursor)) !== -1) { beforeCount++; cursor += normalized.length }
  }
  const hay = text.toLocaleLowerCase()
  let cursor = 0
  while ((cursor = hay.indexOf(normalized, cursor)) !== -1 && cursor < offset) { beforeCount++; cursor += normalized.length }
}
```
- Host `src/lib/sourceLocator.ts` (`locateSource`), dùng `normalizeText` (dòng 12-14: `value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/\s+/g, ' ').trim()`) và `normalizeMarkdownLine` để tìm mọi vị trí khớp (dòng 109-120), chọn `matches[Math.min(payload.occurrenceIndex || 0, matches.length - 1)]` và luôn trả `confidence: 'exact'`; `fuzzyScore` (dòng 81-89) tách token bằng `/[^a-z0-9]+/`.
Lỗi đã tái hiện bằng code thật: Markdown `# Tổng quan\n- Cái này la gì\n- Đây là ví dụ\n- Đó là kết quả`; bấm chữ "là" ở dòng 4 (DOM đếm có dấu => occurrenceIndex = 1) nhưng phía Markdown đếm đã bỏ dấu ("la" ở dòng 2, "là" dòng 3, "là" dòng 4) => trả dòng 3, confidence 'exact'. Khi occurrenceIndex >= số kết quả vẫn trả kết quả cuối với 'exact'.

Yêu cầu:
1. Tạo `shared/preview/textNormalize.ts` export `foldText(value: string): string` = NFD, bỏ `[\u0300-\u036f]`, thay 'đ'->'d' và 'Đ'->'D', `toLowerCase()`, gộp khoảng trắng, trim. Export thêm `countNonOverlapping(haystack: string, needle: string, stopBefore?: number): number` dùng cùng quy tắc bước nhảy `cursor += Math.max(1, needle.length)`.
2. Preload: thay `toLocaleLowerCase` bằng `foldText` ở mọi chỗ đếm (cả từ khoá lẫn text node), dùng `countNonOverlapping`. Chỉ sửa trong `clickPayload`; không đụng các hàm khác của file.
3. `sourceLocator.ts`: `normalizeText` gọi `foldText`. Trong vòng quét dòng (dòng 111-118) bỏ qua các dòng nằm trong vùng không hiển thị: khối `<script ...>...</script>`, `<style ...>...</style>`, comment `<!-- ... -->` (kể cả nhiều dòng). Khi `matches.length > 1`: tính `ctxScore` cho từng ứng viên bằng `fuzzyScore(payload.context, dòng, clickedText)`; nếu ứng viên theo occurrenceIndex có `ctxScore` < 50% điểm ứng viên tốt nhất (và điểm tốt nhất >= 0.3) thì chọn ứng viên tốt nhất và trả `confidence: 'fuzzy'`. Nếu `occurrenceIndex >= matches.length` thì trả ứng viên theo điểm ngữ cảnh với 'fuzzy' (không bao giờ 'exact').
4. `fuzzyScore`: sau `foldText`, tách token bằng `/[^\p{L}\p{N}]+/u` (flag u) thay vì `/[^a-z0-9]+/`, giữ ngưỡng độ dài token > 2.
5. `SourceClickPayload` (shared/preview-bridge.ts) giữ tương thích ngược; nếu thêm trường thì phải optional.
6. Test (vitest) trong `tests/sourceLocator.test.ts` — GIỮ các test hiện có, thêm: (a) bản tái hiện ở trên phải trả dòng 4 khi occurrenceIndex tính bằng `foldText` (viết helper tính occurrenceIndex trong test dùng `countNonOverlapping` trên danh sách text node giả); (b) chữ ngắn "và"/"của" lặp ở nhiều dòng; (c) từ trong bảng Markdown và danh sách có dấu tiếng Việt; (d) khối `<script setup>` chứa cùng từ KHÔNG làm lệch kết quả; (e) occurrenceIndex vượt số kết quả => confidence !== 'exact'; (f) `đ`: "đường" khớp "duong" và token hoá không cắt đôi từ.
Ràng buộc: không đổi chữ ký `locateSource(payload, slide, markdown, fallbackFile)`; không đổi kiểu `SourceLocation`; không thêm dependency; toast ở ProjectWorkspace giữ nguyên (nhãn 'fuzzy' đã có thông báo "vị trí gần đúng").
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass (xác nhận preload vẫn bundle được import từ `../shared/preview/textNormalize`). Thủ công: deck tiếng Việt ở Phụ lục B, Alt-click 20 từ ngắn lặp lại, đếm số lần mở đúng dòng (trước/sau).
````

---

### [High] PV-H4 — Preload (isolated world) đọc `__vue_app__` / `$router` của trang: nhiều khả năng luôn `undefined` nên `slideMeta`, tổng số slide và `router.push` không hoạt động

- **Nhóm**: Logic bug (chức năng không hoạt động im lặng)
- **Mức tin cậy**: **[Cần xác nhận]** — dựa trên mô hình isolated world của Chromium/Electron (thuộc tính JS tự gán lên phần tử DOM bởi script của trang không nhìn thấy được từ thế giới JS của preload); **chưa kiểm chứng trong app**. Ghi chú: file kế hoạch `plan/slidev-studio-29-09-final.md` (dòng 566, mục c) cho thấy tác giả *đã giả định* `router.push` hoạt động.
- **Vị trí**: `electron/webview-preload.ts` dòng 56–67 (`slideMeta`), 69–87 (`sendSlide`: đọc `getRoutes()` để lấy tổng), 305–324 (`gotoSlide`: `router.push` rồi lùi về `location.href`), 408 và 417 (đưa `slideMeta` vào payload); `electron/main.ts` dòng 51–74 (ép `contextIsolation = true`, `nodeIntegration = false`); `src/components/PreviewPane.tsx` dòng 222 (`webpreferences="contextIsolation=yes"`); nơi dùng kết quả: `ProjectWorkspace.tsx` dòng 294–305.
- **Mô tả**:
  ```ts
  // dòng 56-67
  function slideMeta(no: number) {
    try {
      const app = document.querySelector('#app') as (HTMLElement & { __vue_app__?: any }) | null
      const router = app?.__vue_app__?.config?.globalProperties?.$router
      const route = router?.getRoutes?.().find((item: any) => item.meta?.slide?.no === no)
      /* ... */
    } catch { /* optional */ }
    return undefined
  }
  ```
  Vue 3 gán `__vue_app__` lên container `#app` từ **JS của trang (main world)**. Preload chạy trong **isolated world** vì `contextIsolation = true`; ở đó phần tử DOM dùng chung nhưng *đối tượng JS bao quanh* thì riêng, nên thuộc tính tự gán thường không thấy. Nếu đúng, mọi `try/catch` ở trên nuốt lỗi và rơi về phương án lùi:
  1. `slideMeta()` luôn `undefined` ⇒ `payload.slideMeta` rỗng ⇒ Click-to-Source mất nguồn tin cậy nhất (file + dòng bắt đầu do chính Slidev cung cấp) và phải dựa hoàn toàn vào `parseSlideIndex` (xem PV-M1);
  2. `total` trong `sendSlide` lấy từ số node slide trong DOM; ở chế độ "theo trang" Slidev chỉ render slide hiện tại (và slide kế trong lúc chuyển cảnh) nên **tổng = số hiện tại** → thanh công cụ hiện kiểu "Slide 5 / 5";
  3. `gotoSlide` rơi vào nhánh `location.href = origin/N` ⇒ **tải lại toàn bộ trang** mỗi lần "Đồng bộ con trỏ Editor → Preview" hoặc khôi phục slide, thay vì chuyển route mượt.
- **Ảnh hưởng**: nếu đúng, ba tính năng trên hoạt động ở mức "gần đúng" hoặc kém mượt mà không có thông báo lỗi nào — đúng kiểu lỗi khó phát hiện.
- **Cách xác nhận** (3 phút, không cần sửa code):
  1. Mở dự án ≥ 8 slide, chế độ "theo trang", bấm → tới slide 5: nếu thanh công cụ hiện "Slide 5 / 5" (hoặc tổng nhỏ hơn số thật) ⇒ xác nhận (2).
  2. Bật *Cài đặt → Preview → Đồng bộ con trỏ Editor → Preview*, di chuyển con trỏ giữa các slide; gắn `did-start-loading` như ở PV-H1. Mỗi lần đổi slide mà có `LOAD` ⇒ xác nhận (3).
  3. Trong Console cửa sổ chính: `document.querySelector('webview').openDevTools()`; trong DevTools của webview, ở Console chọn ngữ cảnh **Top** rồi chạy `document.querySelector('#app').__vue_app__` (có giá trị), sau đó chọn ngữ cảnh preload (nếu hiển thị) và chạy lại — nếu `undefined` ⇒ xác nhận.

  *Nếu cả ba cho thấy hoạt động bình thường (tổng đúng, không `LOAD`, giá trị có ở cả hai ngữ cảnh) thì bỏ qua PV-P5 và PV-H4.*

**Kế hoạch sửa:**
1. Tạo `electron/webview/mainWorldBridge.ts`: dùng `contextBridge.executeInMainWorld({ func, args })` (Electron ≥ 28, cần đối chiếu typings của Electron 31 trong `node_modules/electron/electron.d.ts`) để chạy hàm **nhỏ, tự chứa** trong main world và trả về giá trị chỉ gồm kiểu nguyên thuỷ. Nếu API không có/bị lỗi: lùi sang `webFrame.executeJavaScript` (trả Promise) rồi mới lùi về heuristic DOM hiện tại.
2. Hai hàm: `readSlidevRoutes(): { routes: {no, start?, filepath?}[]; total: number } | null` và `pushSlidevRoute(path: string): boolean`. Tối đa 5.000 route, `filepath` ≤ 500 ký tự, `no`/`start` là số nguyên dương.
3. **Coi dữ liệu trả về là không tin cậy** (do mã của dự án quyết định): chuẩn hoá bằng hàm thuần `sanitizeRoutes(raw: unknown)` (có test); phía host sẽ validate tiếp (PV-M7).
4. Cache kết quả `readSlidevRoutes` theo "phiên bản": làm mới khi slide đổi, khi mutation observer báo số slide đổi, và ngay trước khi gửi `studio:source-click` — **không** gọi theo chu kỳ.
5. `gotoSlide` paged: `pushSlidevRoute('/N')` trước, chỉ lùi về `location.href` khi thất bại.
6. Gửi một thông điệp chẩn đoán `studio:bridge-status { mainWorld: boolean, routes: number }` một lần sau `studio:ready` để host (và PV-P1) có thể hiển thị/ghi log trạng thái cầu nối.

**Prompt PV-P5 — đưa cho AI để sửa** (chỉ chạy nếu bước xác nhận cho thấy lỗi có thật; sau PV-P1):
````text
Bối cảnh: Electron 31 + TypeScript. Preload của <webview> chứa trang Slidev: `electron/webview-preload.ts`, build CommonJS (electron.vite.config.ts), chạy với `contextIsolation = true` (electron/main.ts dòng 51-74 ép `preferences.contextIsolation = true`, `nodeIntegration = false`, `webSecurity = true`) và sandbox. Preload hiện đọc router của ứng dụng Vue (Slidev) bằng cách truy cập thuộc tính `__vue_app__` trên `#app`:
```ts
// dòng 56-67 slideMeta(no)  — trả { start, filepath, no } từ route.meta.slide
// dòng 69-87 sendSlide(no): total = Math.max(...router.getRoutes().map(r => Number(r.meta?.slide?.no)))  (nếu lỗi: số node DOM khớp slideSelector)
// dòng 305-324 gotoSlide(no): router.push(`/${n}`).then(() => sendSlide(n)).catch(() => { location.href = `${location.origin}/${n}` })
const app = document.querySelector('#app') as (HTMLElement & { __vue_app__?: any }) | null
const router = app?.__vue_app__?.config?.globalProperties?.$router
```
Nghi vấn (đã/được xác nhận trước khi chạy prompt này): vì preload chạy trong isolated world nên `__vue_app__` (do JS của trang gán) không nhìn thấy => `slideMeta()` luôn undefined, `total` = số slide DOM (chế độ paged: = slide hiện tại), `gotoSlide` luôn rơi vào `location.href` (tải lại trang).

Yêu cầu:
1. Tạo `electron/webview/mainWorldBridge.ts` export:
```ts
export interface SlidevRouteInfo { no: number; start?: number; filepath?: string }
export interface SlidevRoutes { routes: SlidevRouteInfo[]; total: number }
export function sanitizeRoutes(raw: unknown): SlidevRoutes | null   // THUẦN, test được
export function readSlidevRoutes(): SlidevRoutes | null
export function pushSlidevRoute(path: string): boolean
```
`readSlidevRoutes`/`pushSlidevRoute` dùng `contextBridge.executeInMainWorld({ func, args })` từ 'electron' (xác nhận API tồn tại trong typings của Electron 31; nếu không có hoặc ném lỗi thì dùng `webFrame.executeJavaScript` — ghi rõ phương án lùi trong comment). Hàm chạy trong main world phải TỰ CHỨA (không tham chiếu biến ngoài), lấy `document.querySelector('#app').__vue_app__.config.globalProperties.$router`, và chỉ trả về dữ liệu nguyên thuỷ/JSON-clone được (mảng route `{no,start,filepath}`), tối đa 5000 phần tử. `sanitizeRoutes`: ép `no`/`start` thành số nguyên dương, `filepath` là chuỗi <= 500 ký tự không chứa ký tự NUL, loại phần tử sai kiểu, tính `total = max(no)`.
2. Trong `webview-preload.ts` chỉ sửa: `slideMeta`, `sendSlide`, `gotoSlide`, và thêm một hàm tiện ích có cache `getRoutes()` (làm mới khi: slide đổi, `findSlides().length` đổi trong MutationObserver, và ngay trước khi gửi `studio:source-click`; KHÔNG gọi theo chu kỳ). Thứ tự ưu tiên: cầu nối main-world -> (nếu null) hành vi DOM hiện tại. `gotoSlide` paged: thử `pushSlidevRoute('/' + n)` trước, thất bại mới dùng `location.href`.
3. Sau `studio:ready` gửi MỘT lần `studio:bridge-status` `{ mainWorld: boolean, routes: number }` (thêm kiểu vào `shared/preview-bridge.ts`); trong PreviewPane chỉ cần ghi `console.debug` khi `localStorage['studio-preview-debug'] === '1'` (không làm gì thêm).
4. Test vitest `tests/mainWorldBridge.test.ts` cho `sanitizeRoutes` (đầu vào lạ: null, mảng chuỗi, `no` âm/NaN/chuỗi, filepath quá dài, trùng `no`, 6000 phần tử).
Ràng buộc: không để lộ API Electron cho trang (không dùng contextBridge.exposeInMainWorld cho ipcRenderer); không thêm dependency; không đổi các kênh IPC hiện có; giữ nguyên hành vi khi cầu nối không khả dụng (lùi về như cũ); không đụng handleWheel/applyPageMode/drag/hover.
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass. Thủ công: ở slide 5 của deck 12 slide, thanh công cụ hiện "Slide 5 / 12"; bật đồng bộ con trỏ Editor→Preview thì đổi slide KHÔNG tải lại trang (không có `did-start-loading`); Alt-click vào một slide dùng `src:` cho ra file/dòng đúng. Báo cáo nếu `executeInMainWorld` không dùng được và đã lùi sang phương án nào.
````

---

### [Medium] PV-M1 — Bản đồ slide ↔ file: mỗi `src:` chỉ chiếm một số thứ tự dù file nhập có nhiều slide; nhánh "nhiều slide cùng file" là code chết; mỗi lần dừng con trỏ lại đọc và parse file

- **Nhóm**: Logic bug / Performance
- **Mức tin cậy**: **[Đã chạy thử]** cho hành vi của `parseSlideIndex`; **[Cần xác nhận]** cho việc Slidev 53 mở rộng file nhập thành *nhiều* slide (theo tài liệu Slidev mục *Importing Slides* thì file nhập được tách slide như bình thường — AI cần đối chiếu với tài liệu hoặc mã `@slidev/parser`)
- **Vị trí**: `src/lib/slideIndex.ts` dòng 43–128 (`parseSlideIndex`: mỗi frontmatter `src` chỉ gắn `src/file` cho **một** range kế tiếp), 130–146 (`resolveSlideFile`); `src/pages/ProjectWorkspace.tsx` dòng 152–182 (`handleEditorCursorChange`: `api.fs.readFile` + `parseSlideIndex` sau mỗi lần dừng con trỏ 250 ms; nhánh dòng 172–175 lọc `sourceSlides` rồi `sourceSlides[sourceSlide.no - 1]`), dòng 143 (`gotoCompileError`), dòng 287–318 (`handleSourceClick`).
- **Mô tả**: `parseSlideIndex` đếm slide **cục bộ** trong từng file. Kết quả thật với entry gồm `src: ./pages/intro.md` (Phụ lục A.3): 4 range, `intro.md` chiếm đúng **một** số (`no: 2`) và các slide sau đó đánh số tiếp 3, 4. Nếu `intro.md` chứa 3 slide thì Slidev đánh số các slide sau là 5, 6 — mọi `payload.slideNo` từ preview, `compileError.slideNo` và "đồng bộ con trỏ" từ đó trở đi lệch 2 đơn vị. Nhánh ở `ProjectWorkspace.tsx` dòng 172–175 (`sourceSlides.length > 1` → `sourceSlides[sourceSlide.no - 1]`) giả định có một range cho mỗi slide của file nhập, nhưng `parseSlideIndex` không bao giờ tạo như vậy; với trường hợp một file được `src:` hai lần, nó ánh xạ "slide thứ n trong file" sang "lần nhập thứ n", vô nghĩa. Ngoài ra `resolveSibling` (slideIndex.ts, tương đối so với thư mục entry) và `resolveSlideFile` (đường dẫn không bắt đầu bằng `./` được hiểu là tương đối so với gốc dự án) dùng hai quy ước khác nhau.
- **Ảnh hưởng**: với deck chia file (template `frankfurt-academic`, `hcmut-bach` thường dùng cấu trúc nhiều phần), từ slide có `src:` trở đi Click-to-Source mở sai slide/file, đồng bộ con trỏ nhảy sai slide, "Đi tới lỗi" lệch. Khi PV-H4 xảy ra (không có `slideMeta`), không còn nguồn chân lý nào để sửa chữa sai lệch này.
- **Hiệu năng**: mỗi lần dừng con trỏ ≥ 250 ms đều đọc lại entry (và file nhập) từ đĩa qua IPC rồi parse toàn bộ — chi phí tỉ lệ với kích thước deck, không có cache.

**Kế hoạch sửa:**
1. Tạo `src/lib/slideMap.ts`: `buildSlideMap(entryFile, readFile, { maxDepth: 8 })` — parse entry, với mỗi slide có `src` thì **đọc và parse đệ quy** file nhập (đường dẫn tương đối so với *file chứa `src`*), thay thế range đó bằng toàn bộ range của file nhập, rồi **đánh số lại liên tục** theo thứ tự Slidev. Phát hiện vòng lặp bằng tập đường dẫn chuẩn hoá; file thiếu → giữ một range đánh dấu `missing: true` thay vì ném lỗi.
2. `findSlidesForLocation(map, file, line)` trả **danh sách** slide chứa dòng đó (một file có thể được nhập nhiều lần); caller chọn slide gần slide đang xem nhất.
3. `SlideMapCache`: cache theo entry, TTL ngắn (≈1,5 s) và `invalidate(file)` khi editor lưu file; dùng cho `handleEditorCursorChange`, `handleSourceClick`, `gotoCompileError`.
4. Xoá nhánh code chết ở dòng 172–175; thống nhất một hàm giải đường dẫn.
5. Khi PV-P5 đã có: nếu `payload.slideMeta.filepath/start` có và **mâu thuẫn** với bản đồ thì ưu tiên `slideMeta` và ghi `console.debug` một dòng (giúp phát hiện lệch).

**Prompt PV-P8 — đưa cho AI để sửa** (sau PV-P2; phần cross-check `slideMeta` chỉ làm nếu PV-P5 đã xong):
````text
Bối cảnh: Electron + React + TypeScript, "Slidev Studio" dùng Slidev 53. `src/lib/slideIndex.ts` có `parseSlideIndex(markdown, entryFile): SlideSourceRange[]` tách slide theo `---` (bỏ qua trong fence, nhận diện frontmatter từng slide, nhận `src:`), nhưng đánh số CỤC BỘ trong từng file: mỗi slide có `src: ./pages/x.md` chỉ chiếm 1 số thứ tự (kết quả chạy thật: entry [headmatter, "# 1", `---\nsrc: ./pages/intro.md\n---`, "", `---`, "# Tail slide", `---`, "# Last"] => 4 range, intro.md là `no: 2`, các slide sau là 3 và 4). Slidev thực tế đưa TOÀN BỘ slide của file nhập vào vị trí đó nên số thứ tự phía sau bị lệch khi file nhập có >1 slide. Hãy đối chiếu hành vi này với tài liệu Slidev ("Importing Slides") hoặc mã `packages/parser` của `@slidev/parser` nếu có trong node_modules của một dự án mẫu, và ghi kết luận vào comment đầu file mới; nếu Slidev 53 hỗ trợ cú pháp chọn slide như `src: ./a.md#2` thì xử lý tương ứng.
Nơi dùng bản đồ slide trong `src/pages/ProjectWorkspace.tsx`: `handleEditorCursorChange` (dòng 152-182; mỗi lần dừng con trỏ 250 ms lại `api.fs.readFile(entry)` + `parseSlideIndex`, và nhánh dòng 172-175 `sourceSlides[sourceSlide.no - 1]` là code chết vì parseSlideIndex không bao giờ tạo nhiều range cho cùng một file nhập), `gotoCompileError` (dòng 138-150), `handleSourceClick` (dòng 287-318, dùng `resolveSlideFile` từ slideIndex.ts dòng 130-146 — quy ước đường dẫn khác `resolveSibling`).

Yêu cầu:
1. Tạo `src/lib/slideMap.ts`:
```ts
export interface ResolvedSlide { no: number; file: string; startLine: number; contentStartLine: number; endLine: number; importedFrom?: { file: string; line: number }; missing?: boolean }
export async function buildSlideMap(entryFile: string, readFile: (path: string) => Promise<string>, opts?: { maxDepth?: number }): Promise<ResolvedSlide[]>
export function findSlidesForLocation(map: ResolvedSlide[], file: string, line: number): ResolvedSlide[]
export class SlideMapCache { constructor(readFile: (p: string) => Promise<string>, ttlMs?: number); get(entryFile: string): Promise<ResolvedSlide[]>; invalidate(file?: string): void }
```
`buildSlideMap`: dùng `parseSlideIndex` cho từng file; với range có `src` thì đọc file nhập (đường dẫn tương đối so với FILE CHỨA `src`, hỗ trợ Windows `C:/...` và `\\`), parse đệ quy và thay thế range đó bằng các range của file nhập (đặt `importedFrom`), phát hiện vòng lặp (tập đường dẫn đã chuẩn hoá, tính theo chuỗi import hiện tại), `maxDepth` mặc định 8, file không đọc được => giữ 1 range `missing: true`. Cuối cùng đánh số lại `no` liên tục từ 1. `parseSlideIndex` giữ nguyên chữ ký và hành vi cho các test hiện có (tests/slideIndex.test.ts).
2. `SlideMapCache`: cache theo entry với TTL mặc định 1500 ms; gộp các lời gọi đồng thời (dùng chung Promise); `invalidate(file?)` xoá cache (nếu có `file` thì chỉ xoá khi file nằm trong chuỗi phụ thuộc của entry đã cache). Khởi tạo một instance trong ProjectWorkspace (useRef) với `api.fs.readFile`; gọi `invalidate` khi EditorPane báo đã lưu (dùng callback sẵn có nếu có; nếu chưa có thì dựa vào TTL và ghi chú rõ).
3. `handleEditorCursorChange`: dùng `findSlidesForLocation`; nếu nhiều kết quả thì chọn slide có |no - currentPreviewSlide| nhỏ nhất (lấy từ `previewRef.current?.getCurrentSlideNo()`); xoá nhánh code chết.
4. `handleSourceClick`: lấy slide từ bản đồ theo `payload.slideNo`; nếu có `payload.slideMeta?.filepath` và `start` thì so với bản đồ: nếu khác nhau thì ưu tiên slideMeta nhưng `console.debug('[preview] slideMeta khác bản đồ', ...)`. Không còn dùng `resolveSlideFile` cho `src:` (chỉ giữ cho `slideMeta.filepath`).
5. `gotoCompileError`: dùng bản đồ khi chỉ có `compileError.slideNo`.
6. Test vitest `tests/slideMap.test.ts` (readFile giả dựa trên Map, không đụng đĩa): (a) import 1 file 3 slide => số thứ tự sau đó dịch đúng +2; (b) import lồng 2 cấp, đường dẫn tương đối theo file chứa `src`; (c) vòng lặp A->B->A không treo, trả range `missing`/dừng đúng chỗ; (d) file thiếu => `missing: true`; (e) cùng một file nhập 2 lần => `findSlidesForLocation` trả 2 slide; (f) CRLF, slide chỉ có frontmatter, `---` bên trong code fence; (g) cache: 2 lần `get` liên tiếp chỉ đọc đĩa 1 lần, `invalidate` đọc lại.
Ràng buộc: không đổi IPC; không thêm dependency; `readFile` chỉ qua `api.fs.readFile` (đã có pathGuard ở main); không thay đổi UI.
Kiểm chứng: `npm run typecheck`, `npm test` pass. Thủ công với deck ở Phụ lục B (có `src:` nhiều slide): Alt-click ở slide sau file nhập mở đúng file/dòng; đồng bộ con trỏ trong file nhập đưa preview tới đúng slide; số lần `api.fs.readFile` mỗi lần di chuyển con trỏ giảm (báo cáo).
````

---

### [Medium] PV-M2 — Định vị code block: ghép `<pre>` ↔ fence theo chỉ số trong DOM; `codeLine` mặc định 0 khi không tìm thấy `.line`

- **Nhóm**: Logic bug
- **Mức tin cậy**: **[Suy luận từ code]**
- **Vị trí**: `electron/webview-preload.ts` dòng 405–407 (`allPres.indexOf(pre)`, `findIndex(... .line ...)` rồi `Math.max(0, …)`); `src/lib/sourceLocator.ts` dòng 66–79 (`fenceLocations`), 100–107 (nhánh `kind === 'code'`).
- **Mô tả**:
  1. `codeBlockIndex` = vị trí của `<pre>` trong số **các `<pre>` của slide**, còn `locateSource` hiểu nó là "fence thứ n trong Markdown". Hai dãy này khác nhau khi slide có fence **không** render thành `<pre>`: ` ```mermaid`, `plantuml`, khối `{monaco}`/`{monaco-run}`, ` ````md magic-move`, `::code-group`; hoặc có `<pre>` do component/HTML thuần tạo ra.
  2. `Math.max(0, findIndex(...))`: khi bấm vào `<pre>` nhưng ngoài mọi phần tử `.line` (code render bằng Monaco, hoặc Shiki tắt), `findIndex` trả `-1` → thành `0` → nhảy tới **dòng đầu** của khối và gắn `'exact'`.
  3. Không dùng nội dung code để kiểm tra chéo, nên một sai lệch nhỏ cũng không bị phát hiện.
- **Ảnh hưởng**: bấm vào đoạn code ở slide có sơ đồ mermaid hoặc code động mở nhầm khối code (cùng slide) hoặc nhầm dòng, với nhãn "exact".

**Kế hoạch sửa:** preload gửi thêm `codeLang`, `codeText` (≤ 200 ký tự đầu của khối, bỏ số dòng) và `codeLineText` (text của `.line` được bấm, ≤ 120 ký tự). `locateSource` chọn fence theo thứ tự ưu tiên: (1) ngôn ngữ trùng + dòng đầu code trùng (đã `foldText`), (2) chỉ số, và trong khối chọn dòng bằng `codeLineText` (so khớp gần đúng, ưu tiên gần `codeLine`), (3) nếu không có `.line` → dòng đầu của khối với nhãn `'fuzzy'`.

**Prompt PV-P9 — đưa cho AI để sửa** (sau PV-P2, vì dùng `foldText`):
````text
Bối cảnh: Click-to-Source của Slidev Studio. Preload (`electron/webview-preload.ts` dòng 405-407) tính:
```ts
const allPres = Array.from(slide.querySelectorAll('pre')) as HTMLElement[]
const codeBlockIndex = pre ? allPres.indexOf(pre) : undefined
const codeLine = pre && node ? Math.max(0, Array.from(pre.querySelectorAll('.line')).findIndex((line) => line.contains(node))) : undefined
```
và `src/lib/sourceLocator.ts` dòng 100-107 dùng `fenceLocations(lines.slice(from, to))[payload.codeBlockIndex || 0]` rồi `line = Math.min(last, first + block.open + 1 + payload.codeLine)` với confidence 'exact'.
Lỗi: (1) `codeBlockIndex` đếm các <pre> trong DOM nhưng Markdown có fence không render thành <pre> (```mermaid, plantuml, {monaco}, ````md magic-move, ::code-group) nên chỉ số lệch; (2) `Math.max(0, -1)` => 0: bấm vào <pre> ngoài mọi `.line` luôn nhảy dòng đầu và vẫn 'exact'.

Yêu cầu:
1. `shared/preview-bridge.ts`: thêm vào `SourceClickPayload` các trường OPTIONAL `codeLang?: string`, `codeText?: string` (<=200 ký tự), `codeLineText?: string` (<=120 ký tự).
2. Preload (chỉ sửa trong `clickPayload`, khối code): lấy `codeLang` từ class `language-*`/thuộc tính `data-lang`/`lang` của `pre` hoặc `code` con; `codeText` từ `pre.innerText` đã bỏ số dòng và cắt; `codeLineText` từ `.line` chứa node; `codeLine` giữ nguyên nhưng trả `undefined` (không phải 0) khi không tìm thấy `.line`.
3. `locateSource`: với `kind === 'code'`, duyệt các fence trong khoảng slide, thu `lang` từ dòng mở fence (hỗ trợ ```ts {1,3|5} [file.ts]``` — chỉ lấy token đầu), và tìm khối theo thứ tự: (a) lang trùng + `foldText` của dòng code đầu tiên trùng/chứa `codeText` đầu; (b) nếu không khớp thì dùng `codeBlockIndex` NHƯNG chỉ khi số fence "có thể render thành <pre>" (loại mermaid/plantuml/monaco/magic-move) bằng số `<pre>`... (không có thông tin này thì bỏ điều kiện và đánh nhãn 'fuzzy'); trong khối chọn dòng: ưu tiên khớp `foldText(codeLineText)` gần `codeLine` nhất, nếu không có thì dùng `codeLine`, nếu `codeLine` undefined thì dòng đầu của khối với confidence 'fuzzy'. Chỉ trả 'exact' khi khớp được bằng nội dung.
4. Test (vitest) trong `tests/sourceLocator.test.ts` — giữ test cũ, thêm: slide có mermaid + 1 code block; slide có 2 code block giống nhau mở đầu nhưng khác dòng giữa; code với `{1,3|5}` và `[file.ts]` trên dòng mở fence; click ngoài `.line` => 'fuzzy' ở dòng đầu khối.
Ràng buộc: tương thích ngược payload; không thêm dependency; không đụng phần tính `occurrenceIndex`/văn bản thường.
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass; thủ công: slide có mermaid + 2 code block, Alt-click dòng 3 của khối thứ hai mở đúng dòng.
````

---

### [Medium] PV-M3 — Polling 500 ms vĩnh viễn; `popstate` không bắt được điều hướng của vue-router

- **Nhóm**: Performance / Reliability
- **Mức tin cậy**: **[Suy luận từ code]** (cho polling); **[Cần xác nhận]** (Navigation API hoạt động từ isolated world)
- **Vị trí**: `electron/webview-preload.ts` dòng 528–529 (`popstate` + `setInterval(…, 500)` ở cấp module, không bao giờ `clearInterval`), dòng 69–87 (`sendSlide`), 42–49 (`routeSlide`).
- **Mô tả**: `popstate` chỉ phát khi back/forward, **không** phát khi `history.pushState`/`replaceState` (cách vue-router của Slidev đổi route khi bấm phím). Vì vậy `setInterval` 500 ms là cơ chế **duy nhất** phát hiện đổi slide ở chế độ "theo trang". Mỗi tick, trước khi so sánh trùng, `sendSlide` đã chạy `document.querySelectorAll(slideSelector)` (selector 5 vế trên toàn tài liệu) và — nếu cầu nối router hoạt động — `getRoutes().map().filter()` + `Math.max(...spread)`. Interval chạy cả khi webview bị ẩn (tab khác, cửa sổ thu nhỏ). Interval duy nhất trong repo ở mức này (đã grep `setInterval`: chỉ có dòng 529 và `CollaborationBar.tsx` 44).
- **Ảnh hưởng**: ~2 lần đánh thức/giây/webview (nền), thanh "Slide N / Tổng" chậm tới 0,5 s sau khi bấm phím, khó chứng minh tính đúng đắn do phụ thuộc thời gian.

**Kế hoạch sửa:**
1. Dùng `window.navigation?.addEventListener('currententrychange', onRoute)` (Chromium 126 trong Electron 31 có Navigation API; sự kiện do trình duyệt phát nên dự kiến được giao tới listener trong isolated world — **cần xác nhận**), cộng `popstate`/`hashchange` như cũ.
2. Phương án lùi: nếu không có Navigation API hoặc không nhận được sự kiện, dùng timer **2 s**, chỉ chạy khi `document.visibilityState === 'visible'`, đường nhanh: tính `routeSlide()` trước, chỉ khi khác `lastReportedSlide` mới tính tổng.
3. Làm mới tổng số slide: khi slide đổi, và mỗi 3 s khi đang hiển thị (đọc số lượng từ cầu nối/DOM, rẻ); dọn mọi timer ở `pagehide`.

**Prompt PV-P6 — đưa cho AI để sửa** (sau PV-P5):
````text
Bối cảnh: `electron/webview-preload.ts` (preload của <webview> Slidev, Electron 31 = Chromium 126). Hiện tại việc phát hiện đổi slide ở chế độ paged dựa vào (dòng 528-529):
```ts
window.addEventListener('popstate', () => setTimeout(() => sendSlide(routeSlide()), 50))
setInterval(() => { if (config.navMode === 'paged') sendSlide(routeSlide()) }, 500)
```
`popstate` không phát khi vue-router gọi `history.pushState` nên interval 500 ms là cơ chế duy nhất; nó chạy vĩnh viễn kể cả khi webview bị ẩn. `sendSlide` (dòng 69-87) mỗi lần gọi đều `document.querySelectorAll(slideSelector)` và (nếu có cầu nối router) `getRoutes().map(...)` rồi mới so sánh trùng với lần báo trước.

Yêu cầu (chỉ sửa: khối cuối file dòng 523-529, `sendSlide`, `routeSlide` nếu cần):
1. Thêm `watchRoute()`: nếu `'navigation' in window` thì `window.navigation.addEventListener('currententrychange', schedule)`; luôn giữ `popstate` và `hashchange`. `schedule` gộp bằng `requestAnimationFrame` (tối đa 1 lần/khung) rồi gọi `reportRoute()`.
2. `reportRoute()`: tính `no = routeSlide()` trước; nếu `no === lastReportedSlide && !totalDirty` thì return NGAY (không querySelectorAll). Chỉ khi slide đổi hoặc `totalDirty` mới gọi phần tính tổng của `sendSlide`.
3. Phương án lùi: nếu sau `studio:ready` mà Navigation API không phát bất kỳ sự kiện nào khi người dùng đổi slide (không thể kiểm tra trước — hãy cài "bộ giám sát lùi"): một timer 2000 ms chỉ chạy khi `document.visibilityState === 'visible'`, gọi `reportRoute()`; nếu nhận được ít nhất một sự kiện từ Navigation API thì tắt timer này. Dừng/khởi động lại theo `visibilitychange`.
4. Làm mới tổng số slide: `totalDirty = true` khi slide đổi, khi `findSlides().length` đổi (MutationObserver đã có), và mỗi 3000 ms khi đang hiển thị; xoá mọi timer ở `pagehide`.
5. Không đổi nội dung thông điệp `studio:slide-changed` `{no, total}` và logic chống gửi trùng (dòng 83).
6. Test: tách hàm thuần `shouldReport({ no, total, lastNo, lastTotal, totalDirty })` vào `shared/preview/slideReport.ts` và test vitest; phần DOM kiểm chứng thủ công.
Ràng buộc: không thêm dependency; không đổi host (`PreviewPane`) trong prompt này; không đụng `handleWheel`, `applyPageMode`, `clickPayload`.
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass. Thủ công: bấm →/← => bộ đếm cập nhật trong ≤ 2 khung hình; ghi 10 s DevTools Performance khi để rảnh: không còn timer 500 ms; ẩn tab/thu nhỏ cửa sổ => không còn đánh thức.
````

---

### [Medium] PV-M4 — Cấu hình bị gửi lặp 3–6 lần mỗi lần tải; `applyPageMode` làm lại toàn bộ bố cục mỗi lần; style do preload gán có thể mất khi Vue tạo lại node

- **Nhóm**: Performance / Logic bug
- **Mức tin cậy**: **[Suy luận từ code]** cho (1)–(2); **[Cần xác nhận]** cho (3)
- **Vị trí**: `src/components/PreviewPane.tsx` — `sendSettingsToGuest` được gọi ở dòng 114–115 (effect gán src), 125 (effect cài đặt), 132 (`studio:ready`), 148 (`dom-ready`), 150 (`did-finish-load`); dòng 91–93 (gửi `studio:goto` trong mỗi lần gửi cấu hình khi ở chế độ cuộn). `electron/webview-preload.ts` dòng 513–517 (`studio:set-mode` → `attach` → `applyPageMode` đầy đủ), 146–303 (`applyPageMode`), 489–499 (MutationObserver chỉ chạy lại khi **số lượng** slide đổi).
- **Mô tả**:
  1. Mỗi lần tải trang, cấu hình được gửi 3–5 lần liên tiếp (năm điểm gọi ở trên); mỗi lần guest chạy lại `applyPageMode` (đo `getBoundingClientRect` hàng loạt, ghi hàng chục style inline) mà không so sánh với lần trước.
  2. Ở chế độ cuộn, mỗi lần gửi cấu hình còn kèm `studio:goto` (cuộn mượt về slide hiện tại) — kể cả khi chỉ đổi màu hay zoom — nên đang cuộn mà đổi cài đặt, trang bị kéo lại.
  3. `applyPageMode` ghi style trực tiếp lên phần tử do Vue quản lý. MutationObserver (dòng 489–499) chỉ gọi lại khi `findSlides().length` đổi. Nếu HMR (sửa nội dung một slide) làm Vue **tạo lại** node slide mà số lượng không đổi, node mới thiếu `zoom/width/aspect-ratio` → slide đó lệch bố cục cho tới khi đổi chế độ hoặc tải lại. (Ràng buộc "không `scrollIntoView` khi chỉ có mutation" trong `plan/slidev-studio-29-09-final.md` dòng 566 phải được giữ.)
- **Ảnh hưởng**: giật/đo bố cục thừa lúc tải; cuộn bị kéo về; có thể có slide lệch bố cục sau khi sửa nội dung ở chế độ cuộn.
- **Cách xác nhận (3)**: ở chế độ cuộn dọc, sửa chữ trong một slide ở editor và quan sát slide đó có đổi kích thước/lệch so với các slide còn lại không.

**Kế hoạch sửa:**
1. Host: gửi theo **khoá nội dung** (đã có ở PV-P4) và đúng một lần sau mỗi `dom-ready` (debounce 50 ms); chỉ gửi `studio:goto` khi *chế độ đổi* hoặc ngay sau lần tải đầu — không gửi cùng mọi thay đổi cấu hình.
2. Guest: `applyConfig(next)` so sánh với `config` hiện tại, chỉ làm lại phần bị ảnh hưởng (màu → `applyColors`; zoom → `applyZoom`; navMode/gap/snap/fit đổi → `applyPageMode` đầy đủ); bỏ qua nếu không đổi.
3. Guest: đánh dấu node đã áp dụng bằng `WeakSet<HTMLElement>`; MutationObserver nhận biết node slide **mới** (kể cả khi số lượng không đổi) và chỉ áp dụng cho node đó (gộp bằng `requestAnimationFrame`), vẫn không `scrollIntoView`.

**Prompt PV-P7 — đưa cho AI để sửa** (sau PV-P4 và PV-P6):
````text
Bối cảnh: Slidev Studio, hai phía của kênh cấu hình preview.
Host `src/components/PreviewPane.tsx` (đã được viết lại ở prompt trước: callback ref + khoá cấu hình `configKey`): hàm gửi cấu hình `sendSettingsToGuest` hiện có thể được gọi từ nhiều chỗ (effect gán src, effect cài đặt, `studio:ready`, `dom-ready`, `did-finish-load`), và mỗi lần ở chế độ cuộn lại gửi thêm `studio:goto { no: currentSlide }`.
Guest `electron/webview-preload.ts`: `ipcRenderer.on('studio:set-mode', ...)` (dòng 513-517) luôn `config = {...config, ...value}; attach(modeChanged)` => `applyPageMode` đầy đủ (dòng 146-303: đo getBoundingClientRect, ghi nhiều style inline lên container/slide/overview) kể cả khi cấu hình không đổi. MutationObserver (dòng 489-499) chỉ gọi lại `applyPageMode` khi `findSlides().length` đổi, nên nếu HMR tạo lại node slide mà số lượng không đổi thì node mới không có style do preload gán. LƯU Ý ràng buộc cũ phải giữ: mutation KHÔNG được gây `scrollIntoView`.

Yêu cầu:
1. Host: một điểm gửi duy nhất `flushConfig()` được debounce 50 ms, gọi khi (i) `configKey` đổi, (ii) nhận `dom-ready`. Bỏ các lời gọi trực tiếp ở `studio:ready` và `did-finish-load` (hoặc để chúng gọi `flushConfig`). `studio:goto` chỉ gửi khi navMode thay đổi so với lần gửi trước hoặc ở lần gửi đầu tiên sau một lần tải trang (ở chế độ cuộn) — không gửi khi chỉ đổi màu/zoom/gap.
2. Guest: thêm `applyConfig(next: Partial<Config>)`: tính tập khoá thay đổi; không đổi => return; chỉ `colorScheme/appThemeKind/appThemeBg` đổi => hàm `applyColors()` (tách từ đầu `applyPageMode`, dòng 148-160); chỉ `zoomFactor`/`fitMode` đổi => `applyZoomOnly()` (gọi `applySlideZoom` cho các item hiện có); `navMode/slideGapPx/scrollSnap/wheelAxis` đổi => `applyPageMode` đầy đủ. `studio:set-mode` gọi `applyConfig`; `attach()` vẫn dùng cho lần khởi tạo.
3. Guest: duy trì `const styled = new WeakSet<HTMLElement>()`; sau `applyPageMode` thêm các item vào `styled`. MutationObserver: khi có mutation (debounce 150 ms như cũ) tính `items = findSlideItems(findSlides())`; nếu có item KHÔNG nằm trong `styled` thì áp dụng bố cục chỉ cho các item đó bằng hàm `styleItem(item)` tách ra từ vòng lặp ở dòng 219-247 (overview) và 265-288 (print/khác); nếu container đổi thì mới gọi `applyPageMode`. Tuyệt đối không `scrollIntoView` trong đường này.
4. Test thuần (vitest, node) cho `diffConfig(prev, next): 'none' | 'colors' | 'zoom' | 'full'` đặt trong `shared/preview/configDiff.ts` với các tổ hợp khoá.
Ràng buộc: không đổi định dạng `studio:set-mode`/`studio:goto`/`studio:set-jump`; không thêm dependency; không đụng `handleWheel`, `clickPayload`, drag/hover; chỉ sửa các hàm nêu trên trong preload.
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass. Thủ công: (a) đếm số lần `applyPageMode` được gọi khi tải trang bằng bộ đếm debug (`localStorage['studio-preview-debug']`): từ ~3-5 xuống 1; (b) ở chế độ cuộn dọc, đổi màu/zoom không làm trang cuộn lại; (c) sửa chữ trong một slide ở editor (HMR) — slide đó giữ nguyên bố cục.
````

---

### [Medium] PV-M5 — Kéo ngang để cuộn: `dragStart` kẹt khi nhả chuột ngoài webview; không dùng pointer capture; chặn chọn văn bản

- **Nhóm**: Logic bug (UX)
- **Mức tin cậy**: **[Suy luận từ code]**
- **Vị trí**: `electron/webview-preload.ts` dòng 37 (`dragStart`), 471–485 (`pointerdown`/`pointermove`/`pointerup` ở pha capture trên `document`).
- **Mô tả**: listener `pointerup` chỉ có trong trang guest. Nhả nút chuột **bên ngoài vùng webview** (hoặc cửa sổ mất focus, `pointercancel`, Alt-Tab) thì guest không nhận `pointerup` → `dragStart` vẫn khác `null` → mọi `pointermove` sau đó (kể cả không bấm nút) tiếp tục cuộn theo chuột và con trỏ `grabbing` kẹt. Ngoài ra: không có ngưỡng kéo (rung tay 1–2 px là kéo), danh sách loại trừ chỉ gồm `a,button,input,textarea,select` (không có `[contenteditable]`, `pre`, `video`, `[draggable]`, `input[type=range]`, vùng đang chọn văn bản), nên ở chế độ cuộn ngang không thể bôi đen/sao chép chữ trong slide; và một cú kéo luôn kèm `click` cuối cú kéo (có thể kích hoạt Click-to-Source ở chế độ `click`).
- **Ảnh hưởng**: bố cục "dính chuột" bất ngờ ở chế độ cuộn ngang; khó chọn chữ.

**Kế hoạch sửa:** `setPointerCapture` ở `pointerdown` (chỉ `pointerType === 'mouse'`, nút trái), kết thúc ở `pointerup`/`pointercancel`/`lostpointercapture`/`blur` và khi `pointermove` có `buttons === 0`; ngưỡng kéo 4 px; mở rộng danh sách loại trừ; sau cú kéo vượt ngưỡng, nuốt đúng một sự kiện `click` kế tiếp.

**Prompt PV-P12 — đưa cho AI để sửa** (sau PV-P1):
````text
Bối cảnh: `electron/webview-preload.ts` (preload của <webview> Slidev). Chế độ 'scroll-horizontal' hỗ trợ kéo chuột để cuộn ngang (dòng 471-485):
```ts
document.addEventListener('pointerdown', (event) => {
  if (config.navMode !== 'scroll-horizontal' || event.button !== 0) return
  const target = activeScrollContainer
  if (!target || (event.target as HTMLElement).closest('a,button,input,textarea,select')) return
  dragStart = { x: event.clientX, scrollLeft: target.scrollLeft, target }
  target.style.cursor = 'grabbing'
}, true)
document.addEventListener('pointermove', (event) => { if (!dragStart) return; dragStart.target.scrollLeft = dragStart.scrollLeft - (event.clientX - dragStart.x) }, true)
document.addEventListener('pointerup', () => { if (dragStart) dragStart.target.style.cursor = ''; dragStart = null }, true)
```
Lỗi: nhả chuột ngoài vùng webview/mất focus/pointercancel thì `dragStart` kẹt (guest không nhận pointerup) => trang cuộn theo chuột khi không bấm nút; không có ngưỡng kéo; danh sách loại trừ quá ít (không bôi đen được chữ); sau cú kéo vẫn có `click`.

Yêu cầu (chỉ sửa trong khối này của `attach` và biến `dragStart` dòng 37):
1. `pointerdown`: chỉ khi `event.pointerType === 'mouse'`, `button === 0`; bỏ qua nếu target thuộc `a,button,input,textarea,select,summary,video,audio,[contenteditable],[draggable="true"],input[type=range],.monaco-editor,pre` hoặc đang có vùng chọn văn bản không rỗng (`getSelection()?.toString()`); lưu `{ id: event.pointerId, x, scrollLeft, target, moved: false }`; gọi `target.setPointerCapture(event.pointerId)` trong try/catch.
2. `pointermove` (gộp với listener di chuột đã có nếu hợp lý, nhưng KHÔNG đổi logic hover): nếu `event.buttons === 0` => kết thúc kéo; chỉ bắt đầu cuộn khi |dx| >= 4 px (đặt `moved = true`, đặt cursor 'grabbing' từ lúc đó); cập nhật `scrollLeft`.
3. Kết thúc kéo (hàm `endDrag()`) ở: `pointerup`, `pointercancel`, `lostpointercapture`, `window blur`, `visibilitychange` (hidden): trả cursor, `releasePointerCapture` (try/catch), `dragStart = null`.
4. Nếu `moved` thì nuốt đúng MỘT sự kiện `click` kế tiếp bằng listener `click` capture một lần (`once`) gọi `event.stopImmediatePropagation(); event.preventDefault()` và tự gỡ sau ~50 ms nếu không có click.
Ràng buộc: không đổi hành vi ở các chế độ khác; không đụng `handleWheel`, `clickPayload`, `applyPageMode`; không thêm dependency.
Kiểm chứng: `npm run typecheck`, `npm run build`. Thủ công ở chế độ cuộn ngang: kéo rồi nhả chuột NGOÀI vùng preview => di chuột lại vào không còn cuộn; bôi đen một đoạn chữ trong slide được; kéo xong không kích hoạt Click-to-Source ở chế độ "Nhấp thường".
````

---

### [Medium] PV-M6 — Gắn chặt vào DOM nội bộ của Slidev (selector, cấu trúc trang Overview/Print), không có dò tương thích hay phương án lùi

- **Nhóm**: Maintainability / Reliability
- **Mức tin cậy**: **[Suy luận từ code]**
- **Vị trí**: `electron/webview-preload.ts` dòng 40 (`slideSelector`), 89–111 (`findSlides`, `findSlideItems`, `findSlideListContainer`), 154 (CSS ẩn `.overview-slide-block>.select-none.text-right`), 231–253 (`:scope > .select-none.text-right`, `.flex.flex-col`, `#app > div > nav`, `:scope > div.absolute`, `main`), 501–508 (nếu `/print` không có slide thì `location.replace('/overview')`); `src/components/PreviewPane.tsx` dòng 34–38 (`/overview?mode=preview&slideNo=…`); các `electron/templates/*/package.json` dùng `"@slidev/cli": "^53.0.0"` (riêng `git-collab` ghim `53.0.0`).
- **Mô tả**: chế độ cuộn dọc/ngang hoạt động bằng cách **viết lại bố cục** của trang `/overview` dựa vào tên class Tailwind và cấu trúc con của Slidev 53.x. Dấu `^` cho phép bản 53.x mới khi cài lại dependency; chỉ cần đổi class/cấu trúc là chế độ cuộn hỏng **im lặng** (nav không ẩn, kích thước sai, hoặc không tìm thấy container → `applyPageMode` return sớm ở dòng 180–183). Không có test, không có dò thích nghi, không có thông báo cho người dùng.
- **Ảnh hưởng**: sau một lần cài lại hoặc nâng Slidev, tính năng nổi bật (cuộn nhiều slide) có thể hỏng mà không ai biết nguyên nhân.

**Kế hoạch sửa:**
1. `shared/preview/slidevDom.ts`: một bảng selector có tên (`slide`, `overviewBlock`, `printContainer`, `nav`…) kèm ghi chú phiên bản Slidev đã kiểm tra; preload chỉ dùng bảng này.
2. `probeSlidevDom(doc): { ok: boolean; missing: string[] }` chạy khi vào chế độ cuộn; gửi `studio:capabilities` lên host.
3. Host: nếu `ok === false` → hiện banner tiếng Việt "Chế độ cuộn chưa tương thích với phiên bản Slidev này" và **lùi tạm về 'paged' mà không ghi đè cài đặt người dùng**; ghi `diag`.
4. Test với fixture HTML (người dùng chụp từ bản Slidev đang dùng) bằng jsdom; (tuỳ chọn) xem xét ghim `~53.0.0` hoặc thêm kiểm thử nâng cấp.

**Prompt PV-P10 — đưa cho AI để sửa** (sau PV-P5):
````text
Bối cảnh: chế độ cuộn dọc/ngang của preview Slidev Studio viết lại bố cục trang `/overview` của Slidev 53.x trong `electron/webview-preload.ts`, dựa vào selector/class nội bộ: `slideSelector = '[data-slidev-no], [data-slide-no], .slidev-page, .slidev-slide, .slide'` (dòng 40), `.overview-slide-block, .print-slide-container` (dòng 97), `#print-content` (dòng 106), `main` (dòng 102), `:scope > .select-none.text-right`, `:scope > .flex.flex-col`, `#app > div`, `:scope > nav`, `:scope > div.absolute` (dòng 231-253), và fallback `/print` -> `/overview` (dòng 501-508). Template dùng `@slidev/cli ^53.0.0`. Không có test hay phát hiện tương thích; nếu DOM đổi, `applyPageMode` return sớm (dòng 180-183) hoặc bố cục sai mà không có thông báo.

Yêu cầu:
1. Tạo `shared/preview/slidevDom.ts` export `SLIDEV_SELECTORS` (đối tượng hằng có tên cho mọi selector đang rải rác, kèm comment "đã kiểm tra với @slidev/cli x.y.z" — hãy điền phiên bản đọc được từ `electron/templates/*/package.json`/lockfile) và hàm `probeSlidevDom(doc: Pick<Document, 'querySelector' | 'querySelectorAll'>): { ok: boolean; missing: string[]; slideCount: number }` (chỉ kiểm tra những gì chế độ hiện tại cần: ở /overview cần ít nhất 1 slide, container danh sách, và các phần tử nav/summary nếu code đang ẩn chúng; không bắt buộc những thứ chỉ để làm đẹp).
2. Preload: thay chuỗi selector rải rác bằng `SLIDEV_SELECTORS` (không đổi hành vi); sau mỗi lần `applyPageMode` ở chế độ cuộn gọi `probeSlidevDom` và gửi `studio:capabilities { ok, missing, slideCount }` MỘT lần cho mỗi (route, navMode) bằng cờ chống gửi lặp.
3. `shared/preview-bridge.ts`: thêm kiểu `PreviewCapabilities`. Host `PreviewPane`: khi nhận `ok === false` ở chế độ cuộn => hiện banner nhỏ phía trên webview (tiếng Việt, có nút "Chuyển về chế độ theo trang" gọi `update({ preview: { navMode: 'paged' } })`) và `console.warn`; KHÔNG tự đổi cài đặt.
4. Test vitest với jsdom (được phép thêm `jsdom` làm devDependency DUY NHẤT cho test này; đặt `// @vitest-environment jsdom` ở đầu file test): fixture HTML đơn giản tái hiện cấu trúc `/overview` (tạo từ mã preload đang kỳ vọng) => `ok: true`; xoá/đổi tên một class => `ok: false` và `missing` đúng tên. Ghi trong test (comment) cách lấy fixture thật: mở `/overview` trong DevTools, "Copy outerHTML" của `#app`, lưu vào `tests/fixtures/slidev-overview-<version>.html`.
5. Ghi vào `README.md` (mục ngắn "Nâng cấp Slidev") quy trình: nâng version -> chạy test fixture -> thử chế độ cuộn bằng tay.
Ràng buộc: không đổi hành vi khi probe ok; không đổi các kênh hiện có (chỉ thêm kênh mới); không đụng wheel/drag/click.
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass; thủ công: đổi tên tạm một selector trong bảng => banner xuất hiện, chế độ paged vẫn dùng bình thường.
````

---

### [Medium] PV-M7 — Bảo mật webview: `initialOrigin` chốt lười, partition dùng chung cho mọi dự án, host tin payload từ guest

- **Nhóm**: Security (hardening)
- **Mức tin cậy**: **[Cần xác nhận]** cho (1) (dựa trên tài liệu Electron: `will-navigate` không phát với điều hướng do chương trình gọi như `loadURL`/gán `src`); **[Suy luận từ code]** cho (2) và (3)
- **Vị trí**: `electron/main.ts` dòng 25–35 (`isAllowedPreviewUrl` chấp nhận **mọi cổng** `localhost`), 84–98 (`initialOrigin` gán ở lần `will-navigate` đầu tiên hợp lệ); `src/components/PreviewPane.tsx` dòng 222 (`partition="persist:slidev-preview"`), 128–142 (`handleGuestMessage` không kiểm tra payload); `src/pages/ProjectWorkspace.tsx` dòng 292–305 (`slideMeta.filepath` → `resolveSlideFile` chấp nhận đường dẫn tuyệt đối).
- **Mô tả**:
  1. `initialOrigin` được gán khi **sự kiện `will-navigate` đầu tiên** xảy ra, không phải khi webview tải dev server (điều hướng đầu tiên do `PreviewPane` gán `src` mang tính chương trình nên không phát `will-navigate`). Do đó "origin ban đầu" thực chất là origin của lần điều hướng do trang/người dùng khởi tạo đầu tiên — chỉ cần là `localhost:<cổng bất kỳ>`. Một liên kết trong slide trỏ tới `http://localhost:<cổng của dịch vụ khác>` sẽ được chấp nhận và **chốt làm origin**, nên webview hiển thị dịch vụ cục bộ đó (kèm preload `studio:*`) thay vì mở trình duyệt ngoài.
  2. `persist:slidev-preview` chung cho mọi dự án: `localStorage`/IndexedDB/cache theo origin `http://localhost:<cổng>`; cổng được tái dùng (mặc định 3030 + dải quét) nên dự án B chạy trên cổng từng thuộc dự án A sẽ **thừa hưởng** dữ liệu lưu của A (Slidev lưu một số khoá giao diện/vẽ vào `localStorage`).
  3. Host chấp nhận payload tuỳ ý từ guest. Dữ liệu này do **mã JS của dự án** (có thể là dự án clone từ Git) kiểm soát: nó có thể giả lập sự kiện bấm để gửi `slideMeta.filepath` hay `slideNo` bất kỳ. Lớp bảo vệ có sẵn (`assertInsideAllowedRoot` ở `fs:readFile`, xem báo cáo trước) giới hạn phạm vi đọc, nhưng trong phạm vi đó vẫn mở được tệp bất kỳ (kể cả `.git/…`, `node_modules/…`) vào editor — nơi có autosave. Tác động thấp nhưng nên validate; sẽ cần hơn nếu PV-P5 đưa metadata từ main world của trang vào payload.
- **Ảnh hưởng**: thấp–trung bình (hardening); không có khai thác trực tiếp nào được dựng ở đây.

**Kế hoạch sửa:**
1. Origin chuẩn do **host** xác định: sau sự kiện `did-attach` của webview (và trước khi gán `src`), host gọi IPC mới `preview:registerGuest({ webContentsId, url })`; main lưu `Map<webContentsId, origin>`; `will-navigate` và (nếu có) `will-frame-navigate` so với origin đã đăng ký, không còn chốt lười; điều hướng khác origin → mở trình duyệt ngoài như hiện nay. Dọn `Map` khi `destroyed`.
2. `partition` theo dự án: `persist:slidev-preview-<projectId>` (hoặc không `persist:` nếu muốn); cần `key={projectId}` đã có ở PV-P4 vì không đổi được `partition` sau khi mount.
3. `validateSourceClickPayload(raw): SourceClickPayload | null` trong `shared/preview-bridge.ts` (số nguyên trong khoảng, chuỗi bị cắt, `kind` thuộc danh sách, `slideMeta.filepath` ≤ 500 ký tự, không NUL); host chỉ dùng payload đã validate; đường dẫn từ `slideMeta.filepath` phải nằm trong gốc dự án sau khi chuẩn hoá, nếu không thì bỏ qua và dùng bản đồ slide.

**Prompt PV-P11 — đưa cho AI để sửa** (sau PV-P4 và PV-P5):
````text
Bối cảnh: Electron 31. Ba điểm cần siết trong luồng <webview> xem trước Slidev của "Slidev Studio".
(1) `electron/main.ts`, `app.on('web-contents-created')`: handler `will-navigate` (dòng 85-98) dùng biến `let initialOrigin` (dòng 84) được gán ở lần `will-navigate` ĐẦU TIÊN có URL hợp lệ theo `isAllowedPreviewUrl` (chấp nhận mọi cổng localhost / 127.0.0.1, hoặc host LAN khi bindMode = 'lan'); lần điều hướng đầu của webview do PreviewPane gán `src` (chương trình) thường KHÔNG phát `will-navigate`, nên origin bị "chốt" là origin của lần điều hướng do trang khởi tạo đầu tiên — có thể là một dịch vụ localhost khác.
(2) `src/components/PreviewPane.tsx` dòng ~222: `<webview partition="persist:slidev-preview" ...>` dùng chung cho mọi dự án; localStorage/IndexedDB/cache theo origin localhost:<cổng> nên dự án mới chạy trên cổng cũ thừa hưởng dữ liệu của dự án trước.
(3) `PreviewPane.handleGuestMessage` (dòng 128-142) gọi `onSourceClick(payload as SourceClickPayload)` không kiểm tra; `ProjectWorkspace.handleSourceClick` (dòng 287-318) dùng `payload.slideMeta?.filepath` qua `resolveSlideFile` (nhận cả đường dẫn tuyệt đối) rồi `api.fs.readFile`. Payload do mã JS của trang (dự án, có thể không tin cậy) kiểm soát.

Yêu cầu:
1. IPC mới `preview:registerGuest` (invoke, `{ webContentsId: number; url: string }`): main kiểm tra `isAllowedPreviewUrl(url)`, lưu `Map<number, string>` origin theo webContentsId (và xoá khi webContents `destroyed`). Thêm vào `electron/preload.ts` (khối `preview`, dòng ~147), `src/env.d.ts` (dòng ~126), `src/ipc-client.ts` (dòng ~83). PreviewPane: sau `did-attach` (hoặc ngay khi `dom-ready` lần đầu nếu `did-attach` không phát) và TRƯỚC khi gán `src`, gọi `guest.getWebContentsId()` rồi `api.preview.registerGuest(...)`; nếu `getWebContentsId` chưa khả dụng thì gán `src` sau khi đăng ký xong (giữ nguyên tinh thần "không tải trang hai lần").
2. `will-navigate`: nếu đã có origin đăng ký cho webContents thì chỉ cho phép đúng origin đó; khác origin => `preventDefault()` + `openExternalHttpUrl` như hiện nay; bỏ biến `initialOrigin` lười (giữ hành vi cho trường hợp chưa đăng ký: chặn mọi điều hướng không phải `isAllowedPreviewUrl`).
3. `partition`: đổi thành `persist:slidev-preview-${projectId}` (prop `projectId` đã có từ prompt PV-P4; PreviewPane được `key={projectId}` nên không cần đổi partition sau khi mount). Ghi chú trong CHANGELOG/README rằng dữ liệu lưu của preview giờ tách theo dự án. KHÔNG cố di chuyển dữ liệu cũ.
4. `shared/preview-bridge.ts`: thêm `validateSourceClickPayload(raw: unknown): SourceClickPayload | null` — `slideNo` nguyên 1..100000; `clickedText` <=100, `context` <=200 ký tự (cắt); `occurrenceIndex` nguyên 0..100000; `kind` thuộc danh sách hiện có; `codeLine`, `codeBlockIndex` nguyên 0..100000 hoặc undefined; `slideMeta.start` nguyên dương, `slideMeta.filepath` chuỗi <=500 ký tự không chứa `\0`; `path` <=200 ký tự. Trả null nếu không phải object hoặc `slideNo` sai. PreviewPane: validate ngay trong `handleGuestMessage`, bỏ qua (console.debug) nếu null.
5. `handleSourceClick`: sau khi `resolveSlideFile`, chuẩn hoá đường dẫn (đổi `\` thành `/`, xử lý `..`) và chỉ chấp nhận nếu nằm dưới gốc dự án `projectPath`; nếu không thì bỏ `slideMeta.filepath` và dùng bản đồ slide/entry hiện có.
6. Test vitest: `validateSourceClickPayload` (đầu vào hợp lệ, thiếu trường, quá dài, kiểu sai, `\0`), và hàm thuần `isInsideRoot(root, candidate)` cho đường dẫn Windows/POSIX, `..`, tuyệt đối ngoài gốc.
Ràng buộc: không làm yếu các bảo vệ hiện có trong `will-attach-webview`; không thêm dependency; không đổi `isAllowedPreviewUrl` ngoài việc dùng nó để kiểm tra đăng ký.
Kiểm chứng: `npm run typecheck`, `npm test`, `npm run build` pass. Thủ công: (a) thêm trong một slide liên kết tới `http://localhost:<cổng khác>` rồi bấm — phải mở trình duyệt ngoài, webview không đổi; (b) mở dự án A (cổng 3030), đặt một khoá localStorage trong DevTools của webview, đóng và mở dự án B trên cùng cổng — khoá không còn; (c) giả lập payload `slideMeta.filepath = '/etc/hosts'` bằng cách gọi trực tiếp `handleGuestMessage` trong test — bị bỏ qua.
````

---

### [Medium] PV-M8 — Logic quan trọng của module không có test và nằm lẫn trong preload/component, nên không kiểm thử được

- **Nhóm**: Maintainability
- **Mức tin cậy**: **[Đã kiểm tra]** (đọc `tests/` và cấu hình vitest)
- **Vị trí**: `tests/sourceLocator.test.ts` (40 dòng, 5 ca: không có tiếng Việt, không có chữ lặp, không có khối `<script>`/comment, không có fence lồng); `tests/slideIndex.test.ts` (19 dòng, chỉ đếm số slide của 3 template); không có test nào cho `webview-preload.ts`, `PreviewPane`, `ProjectWorkspace.handle*`, `main.ts` (guard webview). `vitest.config.ts` dùng `environment: 'node'` và `include: ['tests/**/*.test.ts']`; `package.json` không có `jsdom`.
- **Mô tả**: các lỗi PV-H2, PV-H3, PV-M1 nằm ở những chỗ rất dễ kiểm thử nếu logic nằm trong hàm thuần, nhưng hiện chúng nằm trong preload (cần DOM + Electron) hoặc trong component. Không có bộ đếm/chẩn đoán nào giúp xác nhận các nghi vấn runtime (PV-H1, PV-H4) ngoài thao tác thủ công.
- **Ảnh hưởng**: mỗi lần sửa module này đều rủi ro hồi quy; khó chứng minh bản sửa đúng.

**Kế hoạch sửa (nền tảng — làm đầu tiên):**
1. Tạo thư mục `shared/preview/` (README ngắn: "chỉ logic thuần, không import `electron`/DOM; được dùng cả bởi preload và renderer").
2. Thêm test hồi quy mô tả bug hiện tại bằng `it.fails(...)` — test **thất bại có chủ đích** (vitest báo pass vì mong đợi fail) và sẽ được đổi thành `it(...)` khi bản sửa tương ứng hoàn tất.
3. Bộ đếm chẩn đoán chỉ bật khi `localStorage['studio-preview-debug'] === '1'`: số lần `did-start-loading`, số lần gửi cấu hình, số lần gắn listener, số thông điệp theo kênh; hiện trong thanh công cụ preview và `window.__studioPreviewStats`.
4. Tài liệu ngắn cách thu chuỗi sự kiện wheel thật để đưa vào fixture test.

**Prompt PV-P1 — đưa cho AI để sửa** (làm đầu tiên):
````text
Bối cảnh: dự án Electron 31 + React 18 + TypeScript (electron-vite, vitest môi trường node, KHÔNG có jsdom) "Slidev Studio". Module Preview gồm: `electron/webview-preload.ts` (preload của <webview>), `src/components/PreviewPane.tsx`, `src/lib/sourceLocator.ts`, `src/lib/slideIndex.ts`, `shared/preview-bridge.ts`, và các handler trong `src/pages/ProjectWorkspace.tsx`. Test hiện có chỉ là `tests/sourceLocator.test.ts` và `tests/slideIndex.test.ts` (rất ít ca). Chưa có chỗ nào đo được các nghi vấn runtime (webview tải lại ngoài ý muốn, listener chưa gắn). Prompt này KHÔNG sửa hành vi, chỉ dựng lưới an toàn.

Yêu cầu:
1. Tạo `shared/preview/README.md` (3-5 dòng): thư mục chỉ chứa mã thuần, không import 'electron' hay dùng `document/window`, dùng chung cho preload (bundle bởi electron-vite) và renderer.
2. Tạo `tests/previewRegression.test.ts` với các ca dùng `it.fails(...)` (mô tả bug hiện tại; sau khi sửa sẽ đổi thành `it`):
   a. (PV-H3) Markdown `# Tổng quan\n- Cái này la gì\n- Đây là ví dụ\n- Đó là kết quả`, payload bấm "là" ở dòng 4 với `occurrenceIndex` tính theo cách DOM hiện tại (đếm "là" có dấu trước đó = 1): mong đợi `locateSource(...).line === 4`.
   b. (PV-H3) `occurrenceIndex = 99` => mong đợi `confidence !== 'exact'`.
   c. (PV-M1) entry có `src: ./pages/intro.md` và `intro.md` có 3 slide (dùng `parseSlideIndex` cho từng file; ở bước này chỉ cần khẳng định mong đợi "slide cuối của entry có số thứ tự 5", ghi chú rằng hàm `buildSlideMap` chưa tồn tại — viết test dựa vào việc nối tay kết quả parse thì không đủ; nên dùng `it.todo` cho ca này nếu không viết được dạng it.fails hợp lý).
   Mỗi ca có comment ghi mã lỗi (PV-H3/PV-M1) và đoạn lý do.
3. Tạo `src/lib/previewDebug.ts`: `isPreviewDebug(): boolean` (đọc `localStorage['studio-preview-debug'] === '1'`, bọc try/catch); `previewStats` (object: `loads`, `settingsSent`, `listenersAttached`, `messages: Record<string, number>`); `bump(key, channel?)`; khi bật debug thì gán `window.__studioPreviewStats = previewStats`.
4. `PreviewPane.tsx` (CHỈ thêm, không đổi logic): `bump('listenersAttached')` mỗi lần đăng ký listener (dòng 151-154); `bump('loads')` khi nhận `did-start-loading` (thêm listener này chỉ khi `isPreviewDebug()`); `bump('settingsSent')` ở đầu thân `sendSettingsToGuest` (sau điều kiện ready); `bump('messages', event.channel)` trong `handleGuestMessage`. Khi debug bật hiển thị một dòng chữ nhỏ trên thanh công cụ: `loads=… cfg=… msg=…`.
5. Tạo `docs/preview-debug.md` (tiếng Việt, ngắn): cách bật debug; cách xác nhận PV-H1/H4 (các đoạn mã DevTools: đếm `did-start-loading`, đọc thanh "Slide N / Tổng"); cách thu chuỗi wheel thật bằng `addEventListener('wheel', e => console.log(Date.now(), e.deltaX, e.deltaY, e.deltaMode), { passive: true })` và lưu vào `tests/fixtures/wheel-<thiết bị>.json` dạng `[{t, dx, dy, deltaMode}]`.
Ràng buộc: không đổi hành vi runtime khi debug tắt; không thêm dependency; không sửa `webview-preload.ts`; `npm run typecheck` và `npm test` phải pass (các `it.fails` pass vì mong đợi thất bại).
Kiểm chứng: chạy `npm test` hiển thị các ca `it.fails` ở trạng thái pass; bật debug trong DevTools (`localStorage.setItem('studio-preview-debug','1')`, tải lại) thấy dòng thống kê trên thanh công cụ preview; bấm Zoom + đổi cỡ chữ editor và chụp số `loads` trước/sau làm baseline cho mục 4.2.
````

---
