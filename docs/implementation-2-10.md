# Triển khai hai kế hoạch ngày 2/10

Đối chiếu `plan/slidev-2-10.md` (P1–P20) và
`plan/slidev-studio-preview-module-2-10.md` (PV-P1–PV-P13).

| Nhóm          | Kết quả trong mã                                                                                                                                                                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1–P4         | ESLint recommended + Promise có type, CI ba OS; lưu cấu hình atomic/backup/flush/recovery; Monaco local + CSP; chặn binary/UTF-8 lỗi/>2 MiB ở cả đọc và ghi                                                                                                                                                     |
| P5–P6         | Store status/log tách subscriber, pane memo, editor dùng ref cho nội dung/con trỏ, listener được dọn khi unmount                                                                                                                                                                                                |
| P7–P10        | Tab restore chạy lười; lease server giới hạn và hàng đợi hủy được; idle stop; FIFO trust/cancel; trust trước Start/Export; task lock/owner/timeout/cancel/process tree; scaffold staging/rollback                                                                                                               |
| P11–P13       | listDir + watcher, tải con khi mở; unregister/trash/relocate riêng; nhận dự án thiếu; create/rename/trash cùng root, chặn symlink/nội bộ/entry, flush trước đổi file                                                                                                                                            |
| P14–P18       | Branch TTL 2s + HEAD fingerprint, quyền TTL 1s + account/manifest fingerprint; manifest mtime cache, query inspect song song; PR TTL 60s, poll focus/visibility/backoff; async log rotation 5 MiB × 3; safeStorage, export Settings bỏ secret; runner Node và PowerShell/CIM reaper; async realpath, đọc prefix |
| P19           | `ProjectStore` facade 238 dòng; registry/cloner/sanitizer/persistence tách riêng. Workspace facade 30 dòng; model 179 dòng; các hook server/tree/layout/source-sync và component tab/toolbar/panes/view riêng                                                                                                   |
| P20           | Electron 44.5.1 / electron-vite 5 / builder 26 / Vite 7; Vitest 5, Monaco 0.57, Node 22.12+; cấu hình ký/notarize/publish draft bằng môi trường; giữ sandbox chính theo kế hoạch đánh giá, guest context isolation                                                                                              |
| PV-P1–PV-P3   | Test hồi quy, debug counters, source normalization tiếng Việt dùng chung; hidden script/style/comment bị bỏ; code nhận diện theo nội dung/ngôn ngữ, exact/fuzzy/slide minh bạch                                                                                                                                 |
| PV-P4–PV-P6   | Ref webview qua callback, listener ổn định, tách config và URL; state/partition theo project; bridge metadata main-world có validation; src lồng/hash/cycle/depth/root/cache; cursor sync chọn lần dùng gần slide hiện tại                                                                                      |
| PV-P7–PV-P9   | Đổi màu không dựng lại layout, đổi zoom/gap/snap không điều hướng; giữ vị trí đổi mode; HMR cùng số slide theo node identity; wheel gesture chống momentum, Ctrl/Meta zoom; hover rAF, drag mouse/capture/threshold/cancel/click suppression                                                                    |
| PV-P10–PV-P12 | Selector tập trung, DOM probe/banner; fixture thật Slidev 53; origin đăng ký trước src, payload bounded, file source giới hạn root; regression tests và tài liệu debug/nâng cấp                                                                                                                                 |
| PV-P13        | Presenter dùng `/presenter/:no`; dọn highlight trên đúng Monaco model khi hết thời gian/đổi file/unmount; Set/Map thay các vòng duyệt lồng nhau; main/IPC dùng chung bộ tìm preload; selector slide dùng bảng chung                                                                                             |

## Kiểm chứng

Lượt cuối: **05/10/2026**, macOS arm64. `npm test`: **150 test / 24 file pass**;
`npm run lint`: **0 lỗi, 87 cảnh báo**; `npm run build` gồm typecheck Node/renderer
đều qua; `git diff --check` sạch.

Baseline trước sửa: 87 test / 12 file, typecheck và lint qua (lint lúc đó chỉ bật
cảnh báo dependencies của hook). Sau sửa có test cho settings/store, path guard,
process lifecycle/trust, queue/task cancellation, file mutations, PID registry,
logger, preview navigation, routes, source locator, wheel và slide map.

Kiểm tra runtime trên macOS arm64, Electron 44.5.1 và Slidev 53.0.0 bằng deck tạm:
Monaco local mount; tổng 3 slide; Zoom + đổi font không tăng load counter;
điều hướng tới slide 2; Alt-click tiếng Việt tới dòng 9; paged → overview giữ
slide 2; HMR đổi nội dung nhưng giữ 3 slide vẫn có layout 100%. Fixture DOM được
lưu vào `tests/fixtures/slidev-overview-53.0.0.html`.
Presenter mở đúng `/presenter/2`; preview overview hoạt động khi server có mật khẩu,
mật khẩu bị bỏ khỏi suffix lưu tab và được che trong log.
Server preview cho lượt này được chạy độc lập và Start IPC nối tới server đó;
lifecycle thật của ProcessManager được kiểm tra bằng mock child process/readiness/port
trong test riêng, không coi lượt preview này là kiểm tra end-to-end Start.

IPC thật: xuất PDF có header `%PDF`, hủy xuất PDF trả lỗi hủy; tạo dự án từ template
và hủy tạo đều qua, lượt hủy không để lại thư mục đích/staging. Chromium cho lượt PDF
là Google Chrome cục bộ qua adapter Playwright trong môi trường kiểm thử tạm;
adapter này không nằm trong mã ứng dụng hay dependencies phát hành.

`npm run dev` khởi động được với profile/cấu hình tạm. `npm run build` và
`electron-builder --dir` đóng gói macOS arm64 thành công; bản unsigned khoảng
317 MiB, renderer khoảng 26 MiB. Monaco lớn hơn bản dùng CDN vì có toàn bộ mã và
worker cục bộ. Không có baseline Profiler/RAM đủ điều kiện để kết luận phần trăm
cải thiện: test chứng minh log không đánh thức status subscriber; 3 lần write liên
tiếp dùng 1 lệnh Git branch thay cho việc gọi lặp ở mỗi lần lưu.

Bản `.app` đóng gói được mở bằng profile mới: tạo dự án bằng template trong
`process.resourcesPath`, tắt tự cài dependencies, chặn mạng qua Chrome DevTools
Protocol rồi reload/mở workspace. Monaco vẫn mount, không có request tới CDN.
Deck chưa cài CLI nên server báo cần cài dependencies như dự kiến; không dùng lượt
này để khẳng định preview Slidev chạy khi thiếu dependencies.

## Phần phụ thuộc môi trường phát hành

- Workflow CI đã thêm nhưng chưa chạy trên remote; Windows/Linux chưa kiểm thử runtime tại máy này.
- Ký/notarization và publish cần chứng chỉ/tài khoản từ môi trường. Chưa có bản ký,
  chưa publish; không thêm electron-updater vì kế hoạch mặc định chỉ chuẩn bị cấu hình.
- GitHub login thật chưa thử vì không có OAuth/account của nhóm trong phiên này.
- ESLint còn 87 cảnh báo `any` (không có lỗi), được giữ theo yêu cầu không sửa hàng loạt.
- `npm audit --omit=dev`: 0 cảnh báo. Audit toàn bộ còn 5 high trong cây build
  Tailwind 3 → braces/glob/chokidar. Fix được npm đề xuất là Tailwind 4, một migration
  giao diện riêng; không dùng `audit fix --force` để đổi CSS ngoài phạm vi nâng Electron.

Xem `docs/release.md` và `docs/preview-debug.md` để tiếp tục QA/phát hành.
Profile tạm dùng `SLIDEV_STUDIO_CONFIG_DIR` và `SLIDEV_STUDIO_USER_DATA_DIR`.
