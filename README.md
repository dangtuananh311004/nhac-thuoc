# Nhắc uống thuốc

App web nhắc uống thuốc, mở trên iPhone bằng Safari và thêm vào Màn hình chính.

Link: https://dangtuananh311004.github.io/nhac-thuoc/

## Việc cần làm

App web ghi nhanh công việc, theo dõi hạn chót và nhắc đúng giờ (giờ Việt Nam).

Link: https://dangtuananh311004.github.io/nhac-thuoc/viec-can-lam/

- Tab Hôm nay, Sắp tới, Quá hạn, Đã xong; nhóm việc, ưu tiên, lặp hằng ngày/tuần/tháng.
- Nhắc đúng hạn, trước 15 phút, 1 giờ, 1 ngày hoặc giờ tự chọn; thông báo có nút "Đã xong" và "Nhắc lại sau 10 phút".
- Dữ liệu lưu trong trình duyệt (IndexedDB), dùng được offline.
- Giới hạn: chỉ nhắc khi app đang mở (kể cả tab chạy nền). Khi mở lại, nhắc bị lỡ trong 24 giờ sẽ hiện ngay.

## Xem 3D · Tìm SP

App web xem mô hình 3D (Navisworks) và tìm nhanh SP bằng giọng nói hoặc gõ tay.

Link: https://dangtuananh311004.github.io/nhac-thuoc/xem-3d/

- Tìm SP: gõ mã hoặc bấm micro đọc mã (tiếng Việt, đọc kiểu "pê gạch một không một a" cũng được). Bấm Tìm là camera bay tới SP, tô cam, làm mờ phần còn lại. Gõ sai một vài ký tự thì app gợi ý gần đúng.
- Giao diện gọn: chỉ có ô tìm ở trên và một hộp công cụ ở góc dưới; mở hộp để có SP đang chọn, bản vẽ, điều hướng, sàn, góc nhìn, mặt cắt, làm mờ.
- Chỉ đường: chọn SP, bấm Chỉ đường rồi chạm vào chỗ đang đứng. App vẽ đường đi theo mặt sàn, qua cầu thang (tìm theo tên Stair/Ladder/Cầu thang trong mô hình), kèm hướng dẫn từng bước và nút Đi thử. Khi SP khuất, mũi tên ở mép màn hình chỉ về phía SP.
- Điều hướng kiểu Navisworks: Orbit (xoay quanh tâm, giữ trục đứng), Xoay tự do, Kéo; chạm 2 lần vào vật (hoặc nút Đặt tâm xoay) để đặt tâm xoay, chấm xanh hiện tâm khi xoay; phóng to về phía con trỏ.
- Sàn SCD / CD / WSP / MD: bấm tên sàn để cắt mặt và đưa góc nhìn đến sàn đó. Cao độ sàn tự dò theo tên nhóm trong mô hình, hoặc đặt trong ☰ › Sàn (có thể lấy từ tấm sàn đang chọn).
- Mặt cắt tự do: cắt ngang theo cao độ và hai mặt cắt dọc.
- Ô "Bản vẽ" luôn ở góc phải: mở bản vẽ PDF chi tiết của SP đang chọn. Thêm PDF ngay trong ô đó; file tên chứa mã SP tự gắn với SP.
- Nguồn mô hình:
  - File FBX/GLB/OBJ trên máy (Navisworks: Output › Export Scene › FBX). Lần đầu app đọc và gộp mô hình (hơi lâu), sau đó lưu bản đã tối ưu nên những lần mở sau gần như tức thì.
- Chất lượng hiển thị (☰ › Mô hình): Nhẹ / Vừa / Đầy đủ. Khi mở FBX, app gộp đỉnh trùng và giản lược lưới (meshoptimizer); thử với mô hình 2,9 triệu tam giác: Vừa còn 220 nghìn, Nhẹ còn 67 nghìn.
- Mô hình lớn vẫn mượt: cả mô hình được gộp thành vài lệnh vẽ, chỉ vẽ lại khi có thao tác, khi đang xoay thì hạ độ phân giải và ẩn tạm vật nhỏ nếu máy chậm.
  - File .nwd mở thẳng qua Autodesk Platform Services (cần Client ID của một app APS loại Single-Page App, hướng dẫn trong app).
- Dữ liệu (mô hình, PDF, cao độ sàn) lưu trong trình duyệt của máy đang dùng.

## SCD HOLD · Equipment Installation

Trang xem vị trí HOLD và đường lắp đặt thiết bị V-5020, T-5120, P-5020A/B (mô hình 3D dạng ảnh, mở được bằng trình duyệt, chạy offline).

Link: https://dangtuananh311004.github.io/nhac-thuoc/scd-hold/

- Chọn V-5020, T-5120, P-5020A/B hoặc SCD Overview; bật/tắt thiết bị; đổi góc nhìn; bấm vào chi tiết để xem tên.
- Nút "Edit Names" sửa tên hiển thị, lưu trong trình duyệt.
