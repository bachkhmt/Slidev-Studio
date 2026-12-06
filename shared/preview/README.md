Các hàm dùng chung giữa guest preload và renderer, được bundle qua electron-vite.
Logic thuần không import Electron, không truy cập document/window ở cấp module.
Các adapter DOM nhận tài liệu qua tham số để kiểm thử bằng fixture.
