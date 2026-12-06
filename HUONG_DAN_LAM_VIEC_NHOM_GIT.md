# Hướng Dẫn Cộng Tác Làm Việc Nhóm Qua GitHub (Slidev Studio)

Tài liệu hướng dẫn quy trình phối hợp làm việc nhóm trên dự án thuyết trình **Slidev Studio**. Nhóm phân chia nội dung theo từng **Section** độc lập để tránh xung đột mã nguồn.

---

## 📌 Nguyên tắc cốt lõi (Bắt buộc nhớ)

1. **Phân chia theo Section**: Mỗi thành viên chỉ phụ trách và chỉnh sửa đúng 2 khu vực:
   - File nội dung slide: `sections/<id-của-bạn>.md`
   - Thư mục hình ảnh/media: `sections-assets/<id-của-bạn>/`
2. **Không sửa file chung**: File tổng [`slides.md`](file:///Users/mac/Projects/Slidev/electron/templates/git-collab/slides.md), cấu hình [`slidev-collab.json`](file:///Users/mac/Projects/Slidev/electron/templates/git-collab/slidev-collab.json) và các thư mục hệ thống do **Người điều phối (Leader)** quản lý.
3. **Không push trực tiếp vào `main`**: Mọi thay đổi đều đưa lên qua nhánh tính năng và gộp vào qua **Pull Request (PR)**.

---

## 👑 PHẦN 1: Dành cho Người điều phối (Leader / Coordinator)

### Bước 1: Cấu hình phân công trong `slidev-collab.json`
Mở file `slidev-collab.json` ở thư mục gốc và điền chính xác username GitHub của từng bạn:
```json
{
  "title": "Báo cáo Đồ án Nhóm",
  "coordinator": "github-username-cua-leader",
  "mainBranch": "main",
  "branchPattern": "feature/{owner}-{sectionId}",
  "sections": [
    { "id": "01-intro", "file": "sections/01-intro.md", "owner": "github-user-A" },
    { "id": "02-analysis", "file": "sections/02-analysis.md", "owner": "github-user-B" },
    { "id": "03-demo", "file": "sections/03-demo.md", "owner": "github-user-C" }
  ]
}
```

### Bước 2: Khởi tạo Repository & Đẩy lên GitHub
```bash
git init
git add .
git commit -m "chore: khoi tao du an slidev collab"
git remote add origin https://github.com/<OWNER>/<REPO>.git
git branch -M main
git push -u origin main
```
*Vào **GitHub Repository Settings** $\rightarrow$ **Collaborators** $\rightarrow$ Mời các thành viên trong nhóm vào repo.*

### Bước 3: Thiết lập bảo vệ nhánh `main` (Branch Protection)
Vào **Settings** $\rightarrow$ **Branches** $\rightarrow$ **Add branch protection rule** cho nhánh `main`:
- [x] **Require a pull request before merging** (Bắt buộc thông qua PR)
- [x] **Require review from Code Owners** (Duyệt theo CODEOWNERS)
- [x] **Require status checks to pass before merging** $\rightarrow$ Chọn check `validate`.

---

## 👥 PHẦN 2: Dành cho Thành viên nhóm (Chọn 1 trong 2 cách)

---

### CÁCH A: Dùng App Desktop Slidev Studio *(Khuyên dùng cho người ngại gõ lệnh)*

1. **Đăng nhập**: Mở app $\rightarrow$ Nhập Client ID của nhóm $\rightarrow$ Nhập mã 8 ký tự trên trang web GitHub xác thực.
2. **Chọn Section**: Mở dự án $\rightarrow$ Bấm chọn đúng phần được phân công cho bạn.
3. **Soạn thảo**:
   - Gõ nội dung ở cột Editor bên trái.
   - Xem trực tiếp bản trình chiếu ở cột Live Preview bên phải.
4. **Quy trình 3 nút bấm**:
   - 💾 **Lưu nháp**: Bấm định kỳ để lưu các mốc làm việc an toàn trên máy (`git commit` cục bộ).
   - 🔄 **Đồng bộ**: Bấm trước khi tiếp tục làm việc để kéo slide mới nhất của các bạn khác về máy.
   - 🚀 **Gửi bài**: Khi hoàn thành nội dung, bấm nút này để đẩy lên GitHub và tự động tạo Pull Request cho Leader duyệt.

> [!TIP]
> **Xử lý khi bị xung đột (Conflict):**
> Nếu nút Đồng bộ báo xung đột, giao diện sẽ cho bạn 2 lựa chọn: **Giữ bản của tôi** (lấy bài bạn vừa viết) hoặc **Lấy bản mới** (lấy bài từ remote).

---

### CÁCH B: Dùng Git CLI / VS Code *(Dành cho dev, không cần cài app)*

#### 1. Clone dự án, cài thư viện và tạo nhánh làm việc
```bash
# 1. Tải repo về máy
git clone https://github.com/<OWNER>/<REPO>.git
cd <REPO>

# 2. Cài đặt thư viện Slidev (CHỈ CẦN CHẠY 1 LẦN ĐẦU TIÊN khi mới clone về)
npm install

# 3. Tạo nhánh làm việc theo định dạng: feature/<github-username>-<section-id>
# Ví dụ bạn là user-A làm phần 01-intro:
git checkout -b feature/github-user-A-01-intro
```

#### 2. Cách mở code và bật Live Preview xem trực tiếp
1. **Mở dự án bằng VS Code**:
   - Gõ `code .` trong Terminal (hoặc mở VS Code $\rightarrow$ chọn **File $\rightarrow$ Open Folder** $\rightarrow$ chọn thư mục vừa clone).
2. **Bật trình chiếu Live Preview**:
   - Mở Terminal trong VS Code (`Ctrl + ~` hoặc `` Cmd + ` ``) và chạy:
     ```bash
     npm run dev
     ```
   - Lệnh này sẽ tự động bật trình duyệt web tại địa chỉ **`http://localhost:3030`**.
3. **Vừa gõ vừa xem kết quả (Live Reload)**:
   - Chia đôi màn hình: một bên để **VS Code**, một bên để **Trình duyệt (`localhost:3030`)**.
   - Trong VS Code, mở file phần của bạn (ví dụ `sections/01-intro.md`) và sửa nội dung.
   - Mỗi lần bạn bấm **`Ctrl + S` / `Cmd + S`** lưu file, slide trên trình duyệt sẽ **tự động cập nhật ngay lập tức** (nhờ cơ chế `src:` trong `slides.md` đã nhúng sẵn file của bạn vào bài tổng).
   - Đặt ảnh minh họa vào `sections-assets/01-intro/ten-anh.png` và chèn vào slide bằng đường dẫn:
     ```markdown
     ![Biểu đồ](../sections-assets/01-intro/ten-anh.png)
     ```

#### 3. Đồng bộ code mới trước khi nộp bài
```bash
git fetch origin main
git merge origin/main
```

#### 4. Commit và đẩy lên GitHub
```bash
git add sections/01-intro.md sections-assets/01-intro/
git commit -m "feat(01-intro): hoan thanh noi dung phan mo dau"
git push -u origin feature/github-user-A-01-intro
```

#### 5. Tạo Pull Request (PR)
- Lên trang GitHub của repository.
- Bấm **Compare & pull request** từ nhánh `feature/github-user-A-01-intro` vào `main`.
- Đợi bot CI chạy kiểm tra (khoảng 30 giây):
  - ✅ **Xanh (Pass)**: Bạn làm chuẩn phạm vi file.
  - ❌ **Đỏ (Fail)**: Bạn đã vô tình sửa file ngoài phạm vi (như `slides.md` hoặc section của bạn khác). Hãy kiểm tra và revert lại file đó.
- Báo Leader vào review và bấm **Merge**.

---

## 📑 Bảng tổng hợp lệnh Git nhanh (Cheat Sheet)

| Tác vụ | Lệnh Git CLI |
| :--- | :--- |
| Cập nhật bản mới nhất từ nhóm | `git fetch origin main && git merge origin/main` |
| Kiểm tra các file đang sửa | `git status` |
| Xem lại nội dung vừa thay đổi | `git diff` |
| Lưu commit phần của mình | `git add sections/<id>.md sections-assets/<id>/ && git commit -m "..."` |
| Đẩy lên nhánh remote | `git push origin feature/<username>-<id>` |
| Hủy bỏ merge khi bị conflict rối | `git merge --abort` |

---

## 🚫 3 Điều tuyệt đối tránh

1. ❌ **Không sửa `slides.md`** nếu bạn là thành viên (đây là file ghép nối tổng của Leader).
2. ❌ **Không thêm cấu hình toàn cục vào section** (như `theme:`, `fonts:`, `highlighter:` ở đầu file section — hệ thống CI sẽ tự động chặn).
3. ❌ **Không dùng `git push --force`** lên các nhánh làm việc chung.
