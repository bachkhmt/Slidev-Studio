# BK_style2_md

Báo cáo Markdown dùng bố cục in A4 của BK_style2. Sửa thông tin bìa trong YAML đầu `main.md` và thay các nội dung mẫu bên dưới. Đặt hình trong `image/`, cập nhật nguồn trong `references.bib`. Các khối LaTeX mẫu minh họa bảng có chú thích, hình và công thức được đánh số.

Trích dẫn nguồn trong `references.bib` bằng `[@khóa]`, `[@khóa, tr. 5]` hoặc `\cite{khóa}`. Ảnh đứng riêng một đoạn `![Chú thích](image/tên.png){#fig:tên width=80%}` được đánh số, có chú thích và nằm trong danh sách hình; gọi lại bằng `\ref{fig:tên}`. Để trống phần chú thích nếu chỉ cần ảnh. Ảnh lớn tự thu nhỏ theo khổ giấy; dùng PNG, JPG hoặc PDF. Khối code có nền xám và tự xuống dòng.

Bấm **Lưu & cập nhật PDF** để Studio dùng Pandoc và Tectonic dàn trang. Studio có thể cài Tectonic từ nút **Cài bộ biên dịch**. Nếu máy chưa có Pandoc, cài Pandoc rồi mở lại Studio. `layout.tex` chứa quy tắc định dạng, còn `main.md` là nguồn nội dung.
