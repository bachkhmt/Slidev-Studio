# Plan: tối ưu Slidev Studio bằng rust-anything

Ngày: 2026-12-04 · Tier: T2 · Công cụ: rust-anything 5.0.1 (`/Users/mac/Projects/rust-anything-main`, binary `~/.cargo/bin/rust-anything`) · plan-critic: REVISE, các điểm đã được sửa vào bản này (rev 2)

## 1. Dữ liệu đo được

**Workload** (`.claude/plans/rust-anything/bench.ts`): deck 300 slide, 109 KB, tiếng Việt, có frontmatter, code fence, `<script>/<style>` và comment. Mỗi vòng gồm `parseSlideIndex`, `locateSource`, 200 dòng log qua `stripAnsi` và `foldText` trên 20 KB. Cứ 5 vòng thì chạy `checkSlideMarkdown` một lần.

```bash
ITER=1500 rust-anything profile . -- node --import ./.claude/plans/rust-anything/ts-resolve.mjs ./.claude/plans/rust-anything/bench.ts
```

Kết quả nằm trong `.claude/plans/rust-anything/profile.txt`. Tổng thời gian là 6371 ms, **chỉ 31% trong số đó thuộc code của repo**. Phần còn lại là khởi động Node, strip types, thư viện `yaml` và GC. Profiler không đếm số lần gọi, nên số lần gọi dưới đây lấy từ cấu trúc của `bench.ts`.

| Hàm | Unit | Total (inclusive) | Gọi | Chi phí mỗi lần | Khi nào chạy trong app |
|---|---|---:|---:|---:|---|
| `checkSlideMarkdown` | `src/lib/` | 760 ms | 300 | **~2.5 ms** (405 ms nằm ở callee: YAML + regex) | khi lưu, sau debounce (`EditorPane.tsx:331`) |
| `parseSlideIndex` | `src/lib/` | 740 ms | 1500 | ~0.5 ms | khi file đổi (`slideMap.ts:91` có cache) |
| `locateSource` | `src/lib/` | 719 ms | 1500 | ~0.5 ms | mỗi lần click preview |
| `foldText` | `shared/preview/` | 569 ms* | rất nhiều | ≤ 0.3 ms cho 20 KB | webview preload + **gọi trên từng ký tự** trong `sourceLocator.ts:69` |
| `stripAnsi` | `electron/utils/` | 110 ms | 300 000 | ~0.4 µs | mỗi dòng log của dev server |

\* Con số này chồng lên phần inclusive của `locateSource`, vì `locateSource` gọi `foldText` trên từng ký tự.

**Kết luận:** workload không có vòng lặp nóng nào. Mọi hàm đều chạy theo sự kiện, mỗi lần dưới 3 ms, trong khi một frame có 16 ms. Port sang Rust, trong trường hợp tốt nhất, chỉ bớt được vài trăm µs mỗi thao tác. Độ trễ mà người dùng thật sự cảm nhận đến từ Slidev/Vite dev server, Electron, Monaco và webview, đều nằm ngoài code của repo. `src/lib/` chạy trong renderer, nên bridge phải là **wasm-bindgen**: phải copy chuỗi 109 KB từ UTF-16 sang UTF-8, khởi tạo wasm bất đồng bộ, và CSP hiện tại đang chặn wasm (xem B0).

## 2. Đề xuất

- **Giai đoạn A (khuyên làm, rẻ):** sửa thuật toán trong TS, có golden test chặn trước.
- **Giai đoạn B (pilot Rust, tuỳ chọn, có điểm dừng):** làm B0 (chứng minh wasm nạp được trong app đã đóng gói) **trước** mọi việc port. Sau đó port một unit, và chỉ đi tiếp nếu số đo **trong Electron** cho thấy nhanh hơn ít nhất 2×.
- **Không làm:** rewrite cả app; port `electron/services/` và `electron/ipc/` (bị giới hạn bởi I/O và tiến trình, readiness 0–32); port `stripAnsi` (0.4 µs mỗi lần, rẻ hơn cả một lần qua bridge); port riêng `foldText` (xem B2); port các unit `keep` (UI React).

## 3. Giai đoạn A: sửa thuật toán trong TS

0. **Golden test trước khi sửa bất cứ gì:** thêm `tests/perfGolden.test.ts`, chụp output của `locateSource`, `checkSlideMarkdown` và `parseSlideIndex` trên deck bench, cộng các case biên: comment hoặc `<script>` vắt qua ranh giới slide, khối ẩn bắt đầu sau `to`, CRLF, nhiều `clickedText`/`kind` khác nhau, tiếng Việt có dấu, deck kết thúc bằng slide cuối. Bench hiện chỉ có 40 biến thể của một câu nên chưa đủ. Commit test này trước.
1. `locateSource` (`src/lib/sourceLocator.ts:131`): dừng quét khối ẩn tại `to`, vì `hidden` chỉ được đọc trong `[from, to)` ở các dòng `:141`, `:192`, `:220`. Vẫn phải quét từ dòng 0, vì trạng thái của khối kéo dài qua nhiều dòng. Cách này tiết kiệm phần sau `to`, trung bình khoảng một nửa, và không tiết kiệm gì với slide cuối. Cache regex đóng theo `hiddenBlock` và giữ cờ `i`.
2. `locateSource`, phần tốn nhất: `normalizeMarkdownLine` gọi `foldText` **trên từng ký tự** (`:69`). Thêm đường tắt cho ASCII: chỉ lowercase, không cần NFD. Ký tự không phải ASCII vẫn đi qua `foldText`. Trong `fuzzyScore` (`:104`, `:111-112`), mỗi lần gọi đang chuẩn hoá `line` hai lần, chuẩn hoá lại `clicked` và token của `context`. Hãy tính một lần cho mỗi lần gọi `locateSource`. Trong nhánh `code`, `content(f)` và `foldText(payload.codeLineText)` bị tính lại trong mỗi lần `find`/`filter`; cũng chỉ cần tính một lần.
3. `checkSlideMarkdown` (`src/lib/markdownGuard.ts`): gộp hai lượt quét fence, giữ lại lệnh return sớm khi fence chưa đóng (`:18`). Cache kết quả `parseDocument` theo text của từng khối frontmatter, dùng **LRU có giới hạn** (khoảng 256 mục) vì renderer sống lâu.
4. `parseSlideIndex`: giữ nguyên.

Nghiệm thu: golden test, `npm test`, `npm run typecheck`, `npm run lint` đều xanh. `bench.ts` trước và sau cho thấy `locateSource` và `checkSlideMarkdown` nhanh hơn.

**Kết quả (2026-12-04, xong):** `tests/perfGolden.test.ts` có 21 snapshot, được chụp trước khi sửa. `npm test` cho 172/172, typecheck sạch, lint không thêm cảnh báo mới. Bench (ms mỗi lần gọi, deck 109 KB): `locateSource` 0.47 → 0.29 (1.6×), `checkSlideMarkdown` 2.65 → 0.70 (3.8×, đo khi cache YAML đã nóng; lần lưu đầu vẫn parse đủ các khối). `parseSlideIndex` giữ nguyên ở 0.53. Ngoài plan có làm thêm một việc: `checkSlideMarkdown` bỏ qua dò thẻ component trên những dòng không chứa `<`.

## 4. Giai đoạn B: pilot rust-anything (tuỳ chọn)

**B0. Spike nạp wasm (làm trước, bỏ đi được nếu thất bại):**
- CSP production ở `index.html:7` đang là `script-src 'self'`, không có `'wasm-unsafe-eval'`, và `electron.vite.config.ts:51-59` chỉ nới CSP cho dev. Vì vậy cần thêm `'wasm-unsafe-eval'` vào CSP production. Đây là thay đổi bảo mật nhỏ, cần bạn đồng ý.
- Mọi nơi gọi các hàm này đều đồng bộ (`slideMap.ts:53`, `useEditorPreviewSync.ts:137`, `EditorPane.tsx:331`). Phải dùng `initSync`, hoặc khởi tạo wasm trước khi render, kèm fallback sang JS khi khởi tạo chưa xong.
- Nạp `.wasm` qua electron-vite (`?init` hoặc `vite-plugin-wasm`). Chạy `npm run build`, rồi `electron-builder --dir` và mở bản đã đóng gói để kiểm tra file nằm trong `asar` hoặc `asarUnpack`.
- Cách đo: `rust-anything bench` chạy trong Node, không phải renderer của Electron. Vì vậy cần thêm một phép đo trong renderer bằng `performance.now()`, hiển thị qua `previewDebug.ts`, để so JS với wasm trên deck thật.

**Thứ tự port:**

| # | Hàm | Ghi chú | Rủi ro chính |
|---|---|---|---|
| B1 | `parseSlideIndex` (+ `fenceState`, `isSeparator`, `looksLikeFrontmatter`, `resolveSibling`) | thuần, dễ chứng minh | `\w` của JS không có cờ `u` nên chỉ ASCII; phía Rust phải dùng `[A-Za-z0-9_]`. Đánh số dòng sau khi thay `\r\n` |
| B2 | ~~`foldText` riêng lẻ~~ | **không port riêng** | Bị gọi trên từng ký tự nên mỗi ký tự sẽ đi qua bridge, làm chậm hơn. Ngoài ra, renderer và webview (`webview-preload.ts:508-520`) phải fold **giống hệt nhau**, nếu không `occurrenceIndex` lệch và click nhảy sai dòng mà không báo lỗi |
| B3 | `locateSource` cùng toàn bộ helper, `foldText` bên trong crate | chỉ làm khi B1 đạt điểm dừng | `foldText` trong Rust phải khớp JS từng ký tự: NFD, `toLowerCase` của JS khác Rust (İ, Σ cuối từ), `\s`. Cột trả về cho Monaco tính theo **UTF-16** (`src/utf16.rs`). Còn `\p{L}\p{N}` và `new RegExp` động |
| — | `checkSlideMarkdown` | **hoãn** | `yaml` chỉ có crate thay thế một phần (`saphyr`/`serde_yaml_ng`): tập lỗi và `linePos` khác bản JS |

Mỗi hàm đi theo vòng của skill: `rules` → `bridge . src/lib/` → `record` → port `src/port.rs` → `build` → `diff` (N/N) → `bench` → `gate`.
- `tests/slideIndex.test.ts` chỉ có 1 test, nên `record --from-tests` cho rất ít case. Nguồn case chính sẽ là golden test ở A0, cộng **3–5 deck thật** của bạn qua `--inputs`: có `src:`, CRLF, fence lồng `~~~`, frontmatter nhiều dòng. Ghi lại bằng `--node-arg=--import=./.claude/plans/rust-anything/ts-resolve.mjs`.
- **Điểm dừng:** sau B1, nếu phép đo trong renderer cho thấy nhanh hơn dưới 2× tính cả copy chuỗi, thì dừng, giữ lại crate và không `enable`.
- `enable` sửa file nguồn nên phải hỏi bạn trước. Rollback bằng `rust-anything disable` hoặc `RUST_ANYTHING_UNIT_<NAME>=original`.

## 5. Tiêu chí hoàn thành

- A: golden test, `npm test`, typecheck và lint xanh; có số bench trước và sau.
- B (mỗi unit): B0 chạy được trên bản đã đóng gói, `gate` pass, `diff` N/N, đo trong renderer nhanh hơn ít nhất 2×, có `rust-anything report`.

## 6. Rủi ro còn lại

- Lợi ích người dùng thấy được từ B gần như bằng 0. Đổi lại phải thêm toolchain Rust/wasm vào CI (`.github/`) và build cho 3 nền tảng, đồng thời nới CSP.
- Ngữ nghĩa Unicode dễ lệch ở trường hợp biên, nên cần input tiếng Việt thật.
- Working tree đang có nhiều thay đổi chưa commit. Nên commit hoặc tách nhánh trước khi chạy `bridge` hoặc `enable`.
