# Phát hành desktop

Electron 44.5.1, electron-vite 5 và electron-builder 26 là bộ phiên bản hiện tại.
Căn cứ: [Electron Releases](https://releases.electronjs.org/) và [lịch hỗ trợ](https://www.electronjs.org/docs/latest/tutorial/electron-timelines).
Electron hỗ trợ ba major stable mới nhất; [Electron 44](https://www.electronjs.org/blog/electron-44-0) yêu cầu macOS 13 trở lên.

Build phát triển dùng `electron-builder.yml` (không ký). Build phát hành dùng
`npx electron-builder --config electron-builder.release.yml --mac --publish never`
sau `npm run build`. Cấp chứng chỉ qua `CSC_LINK`, `CSC_KEY_PASSWORD`, `CSC_NAME`;
cấp notarization qua `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` hoặc
`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. Không lưu bí mật trong repo.
Publish chỉ khi chủ dự án đã đặt repository GitHub trong package.json và cấp `GH_TOKEN`;
sử dụng `--publish always` sau khi xác nhận bản phát hành. Chưa tích hợp electron-updater:
kế hoạch yêu cầu nhóm đồng ý trước khi thêm dependency này.

Windows: dùng chứng chỉ ký mã từ môi trường build CI; kiểm tra trên máy sạch trước phát hành.
CI kiểm tra lint/typecheck/test/build trên macOS, Windows và Linux; kết quả CI chỉ xác nhận
khi workflow thực sự chạy trên remote.

Sau nâng Electron cần thử: preview, liên kết ngoài, Alt-click source, tạo/huỷ dự án,
xuất/huỷ PDF, GitHub login nếu có tài khoản, và offline Monaco. Preload vẫn CommonJS
để tương thích sandbox của guest. `will-attach-webview`, navigation và cửa sổ mới giữ
các guard; guest bắt đầu bằng about:blank rồi host đăng ký đúng origin trước khi tải Slidev.
`process.resourcesPath` vẫn chọn template đóng gói, safeStorage dùng sau app.whenReady.
fix-path chỉ chạy ở main. Preload cửa sổ chính dùng ipcRenderer/contextBridge/webFrame,
không cần Node fs; đang giữ sandbox:false để tránh đổi đồng thời mô hình preload.
Có thể đánh giá sandbox:true trong một lượt runtime test riêng.

## Phát hành bộ cài qua GitHub

1. Tăng `version` trong `package.json` (và lockfile bằng `npm version <x.y.z> --no-git-tag-version`), rồi merge vào `main`.
2. Gắn tag trùng phiên bản và đẩy lên: `git tag v<x.y.z>` rồi `git push origin v<x.y.z>`.
3. Workflow `release.yml` build `.dmg` (arm64, x64), `.exe` (x64) và `.AppImage` (x64), rồi tạo release **nháp**.
4. Tải thử bộ cài trên máy sạch, sau đó bấm **Publish release** trên GitHub.

Các bộ cài này không ký bằng chứng chỉ (macOS chỉ ký ad-hoc qua `scripts/adhoc-sign.cjs`). Bản ký và
notarize vẫn dùng `electron-builder.release.yml` như trên. Pull request sửa phần đóng gói cũng chạy
workflow để build thử, nhưng không tạo release.
