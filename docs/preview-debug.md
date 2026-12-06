# Kiểm tra Preview

Trong DevTools của cửa sổ Studio chạy `localStorage.setItem('studio-preview-debug','1')`,
rồi tải lại cửa sổ. Đọc hàng `loads/cfg/msg` hoặc `window.__studioPreviewStats`.
Tắt bằng `localStorage.removeItem('studio-preview-debug')` rồi tải lại.
`did-start-loading` có thể phát với điều hướng SPA: dùng thêm `did-navigate` và
`did-navigate-in-page` để phân biệt tải tài liệu với thay đổi route.

- Ghi số loads trước/sau Zoom và đổi cỡ chữ editor: số không tăng.
- Deck nhiều slide: thanh `Slide N / Tổng` phải khớp; Alt-click chữ có dấu,
  từ lặp và dòng code phải đưa tới dòng source tương ứng.
- Chuyển paged → cuộn: giữ slide đang xem; cuộn rồi đổi Zoom, màu, khoảng cách:
  không nhảy về đầu. Thay nội dung slide bằng HMR mà không đổi số slide: layout vẫn đúng.
- Presenter phải mở `/presenter/<slide>`; khi dùng LAN có mật khẩu, overview vẫn mở
  được và trạng thái tab lưu lại không chứa query `password`.
- Khi bridge main-world không đọc được metadata, bật debug sẽ thấy `mainWorld: false`;
  preload dùng route/DOM làm phương án dự phòng. Slidev 53 có route `/:no`, nên tổng số
  slide lấy từ virtual module cùng origin `/@slidev/slides`, không đếm DOM paged.

Để thu wheel thật, mở DevTools của guest và chạy:

```js
const samples = []
addEventListener(
  'wheel',
  (e) => {
    samples.push({ t: Date.now(), dx: e.deltaX, dy: e.deltaY, deltaMode: e.deltaMode })
  },
  { passive: true }
)
// Sau một vài cử chỉ:
copy(JSON.stringify(samples))
```

Lưu vào `tests/fixtures/wheel-<thiết-bị>.json`; nạp qua `createWheelGesture`.
Fixture DOM thật nằm ở `tests/fixtures/slidev-overview-53.0.0.html`.
Sau nâng Slidev, lấy outerHTML mới của `#app` ở `/overview`, chạy test fixture,
thử cuộn dọc/ngang, Alt-click, kéo chuột và HMR trên Electron.
