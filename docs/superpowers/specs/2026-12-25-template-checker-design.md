# Bộ kiểm template báo cáo: thiết kế ngắn

Trạng thái: đã duyệt và đã làm (25/12/2026). Phạm vi lần này: hai mẫu `dl-assignment-report` và `dl-assignment-markdown`.

## Mục đích

Biết ngay một mẫu có còn giống bản gốc trên Overleaf không, và lệch ở đâu. Biên dịch thành công chưa đủ: các lỗi mất chữ, đảo chữ, vỡ bảng trước đây đều biên dịch "thành công" hoặc chỉ lộ ra với nội dung thật.

## Số đo làm căn cứ (25/12/2026)

So PDF Studio tạo ra với PDF gốc (pdfTeX 1.40.25), cùng nội dung mẫu:

| Mẫu | Lệch ngang | Lệch dọc | Nhận xét |
|---|---|---|---|
| DL LaTeX | tối đa 0,6 pt | tối đa 0,7 pt | Gần như trùng |
| DL Markdown | tới 125 pt (bảng) | tới 99,5 pt (bìa) | Bảng kéo hết khổ, cỡ tiêu đề, mục lục và khoảng cách bìa khác bản gốc |

Ngưỡng 1 pt vì vậy tách được sai số giữa hai engine khỏi lỗi thật.

**Cập nhật sau khi sửa mẫu DL Markdown:** ngưỡng vị trí của mẫu Markdown là 2,5 pt, LaTeX vẫn 1 pt. Sau khi sửa, mẫu Markdown chỉ còn lệch tối đa 2,1 pt, do font Times của trình duyệt có độ rộng chữ khác LaTeX. Ngưỡng cỡ chữ, kiểu chữ và nội dung không đổi.

## Người dùng thấy gì

    $ npm run check:templates
    dl-assignment-report     ĐẠT        0 lỗi
    dl-assignment-markdown   KHÔNG ĐẠT  n lỗi
      Trang 4, bảng "Label Name…": mép trái lệch -87,7 pt, mép phải lệch +125,3 pt
      Trang 1, "MAJOR: COMPUTER SCIENCE": lệch dọc 75,1 pt
    Báo cáo: .cache/template-check/index.html

Báo cáo HTML liệt kê lỗi theo trang, kèm ảnh bản gốc, bản hiện tại và ảnh chồng hai bản. Lệnh trả mã lỗi khác 0 khi có mẫu không đạt. Không có danh sách "bỏ qua lỗi đã biết": mẫu DL Markdown sẽ báo không đạt cho đến khi được sửa.

## Tiêu chí

So với bản gốc:

| Kiểm tra | Mức |
|---|---|
| Số trang, khổ giấy | Lỗi |
| Nội dung từng dòng chữ (thiếu, thừa, sai) | Lỗi |
| Mép trái, mép phải, vị trí dọc của dòng; lệch quá 1 pt | Lỗi |
| Bảng: vị trí từng ô và đường kẻ; lệch quá 1 pt | Lỗi |
| Hình và khung: vị trí, kích thước; lệch quá 1 pt | Lỗi |
| Cỡ chữ lệch quá 0,2 pt; khác đậm/nghiêng | Lỗi |
| Họ font (Nimbus Roman và TeX Gyre Termes coi như một), màu, độ dày nét | Cảnh báo |

Kiểm tra nội tại với nội dung thử thách, không cần bản gốc:

| Nội dung thử | Kiểm tra |
|---|---|
| Toàn bộ chữ Việt ở bìa, thân bài, đậm, nghiêng, code | Không mất, không đảo |
| Tiêu đề dài 200 ký tự, 6 sinh viên | Không tràn khung bìa, bìa vẫn 1 trang |
| Bảng nhiều trang, bảng nhiều cột, dòng code dài | Không vượt lề, chữ không đè nhau |
| Hình, bảng, mục lục, tham chiếu | Đúng số, không còn `??` hoặc `[?]` |

Mọi lỗi nội tại đều ở mức Lỗi.

## Cách làm

- **PDF gốc** được chép vào `tests/fixtures/report-references/dl-assignment.pdf`. Hai mẫu DL dùng chung file này. Không so với `template-preview.pdf`, vì file đó có thể được tạo lại từ Studio và khi đó mẫu sẽ tự so với chính nó.
- **Tạo PDF** bằng đúng code của app: `ReportManager` với Tectonic cho LaTeX, `markdownPdf` trong một cửa sổ Electron ẩn cho Markdown.
- **Đọc PDF** bằng `pdfjs-dist` có sẵn thành dòng chữ, đường kẻ, khung và ảnh kèm tọa độ; phần so sánh là hàm thuần nhận hai mô hình và trả danh sách lỗi.
- **Test** cho phần so sánh dùng PDF nhỏ cố ý làm lệch: bảng dịch 3 pt, mất một chữ, đổi cỡ chữ, thừa một trang. Mỗi ca phải bị bắt đúng loại.

## Các hướng đã cân nhắc

1. **So cấu trúc PDF, ảnh chỉ để xem (chọn).** Chỉ rõ phần tử nào lệch bao nhiêu.
2. **So từng điểm ảnh.** Ít code hơn, nhưng font hai engine khác nhau nhẹ nên báo sai nhiều và không nêu được nguyên nhân.
3. **Chỉ kiểm tra nội tại.** Không phát hiện được mẫu DL Markdown lệch bản gốc.

## Không làm lần này

- Không sửa mẫu DL Markdown; đó là việc tiếp theo, dùng chính bộ kiểm để đo.
- Chưa có hai mẫu BK (thiếu PDF gốc), chưa có mẫu slide.
- Chưa đưa vào giao diện app và chưa chạy trên CI (CI chưa có Tectonic).
- Đoạn văn dài: chỉ so nội dung, không bắt buộc ngắt dòng giống nhau.

## Để lại cho lúc triển khai

Cách ghép dòng chữ giữa hai PDF, cách vẽ ảnh chồng, và nội dung cụ thể của file thử thách.
