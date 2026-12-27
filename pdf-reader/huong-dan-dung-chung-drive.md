# Dùng chung thư mục Drive trong app Đọc PDF

## 1. Việc cần làm trên Google Cloud (một lần)

Vào https://console.cloud.google.com, chọn đúng dự án có Client ID của app, rồi mở **Google Auth Platform**.

1. **Data access → Add or remove scopes**
   - Thêm quyền `https://www.googleapis.com/auth/drive` (xem, sửa, tạo và xoá file trong Google Drive).
   - Giữ nguyên quyền `drive.file` đang có.
   - Bấm **Save**.
2. **Audience**: chọn một trong hai cách.
   - **Giữ chế độ Testing:** thêm Gmail của từng người dùng vào **Test users**. Tối đa 100 người. Người không có trong danh sách sẽ bị Google chặn ở bước đăng nhập.
   - **Bấm Publish app:** ai cũng đăng nhập được. Vì quyền `drive` thuộc loại hạn chế, khi chưa được Google xác minh thì người đăng nhập sẽ thấy màn hình "Google chưa xác minh ứng dụng này". Họ bấm **Nâng cao → Đi tới … (không an toàn)** để tiếp tục, và app bị giới hạn 100 người dùng. Muốn bỏ màn hình này thì phải gửi Google xác minh, gồm cả kiểm tra bảo mật.

## 2. Mở chia sẻ trong app (chủ thư mục làm)

1. Mở menu Google Drive: **trên máy tính** bấm nút đồng bộ (nút đầu tiên bên phải icon app); **trên điện thoại** giữ lâu nút đó. Chọn **Chia sẻ cho người khác**.
2. Lần đầu, app xin quyền Drive đầy đủ để thấy file người khác thêm vào. Bạn đăng nhập lại.
3. Mở lại **Chia sẻ cho người khác**, chọn **Ai có link cũng vào được**.
4. App hiện mã thư mục. Gửi mã này cho Claude để gắn vào app. Từ lúc đó, ai mở link app và đăng nhập Google đều được hỏi có vào thư mục chung không.

## 3. Người khác dùng thế nào

- Mở link app, bấm nút đồng bộ, đăng nhập Google của họ, rồi đồng ý vào thư mục chung.
- Các file họ đang có trên máy sẽ được đưa vào thư mục chung.
- Muốn quay về thư mục riêng: menu đồng bộ → **Rời thư mục dùng chung**.

## 4. Khi có sự cố

- **File bị người khác xoá:**
  - File do bạn tạo: người khác chỉ gỡ được file khỏi thư mục chung, không xoá hẳn được.
  - File do chính bạn xoá: file nằm trong thùng rác.
  - Lấy lại cả hai loại: menu Chia sẻ → **Khôi phục file bị xoá**.
  - File do người khác tạo nằm trong Drive của họ, bạn không khôi phục được từ app.
- **Tắt chia sẻ ngay:** menu Chia sẻ → **Tắt chia sẻ**. Lệnh này thu hồi quyền của mọi người. File vẫn còn nguyên.
- **Hai người cùng sửa một file:** bản lưu sau cùng được giữ lại.
