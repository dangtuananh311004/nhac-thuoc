# Đọc PDF cho Android

Tài liệu cho người, hoặc AI, muốn đọc và sửa app này.

## Nhờ AI sửa thế nào
Đưa cả file zip này cho AI (Claude, ChatGPT, Gemini…) và nói điều bạn muốn, ví dụ: "Đọc README trước, rồi đổi màu nền thư viện sang xanh đậm. Trả lại đúng file đã sửa."
Phần lớn thay đổi về giao diện và chức năng chỉ nằm trong **một file**: `app/src/main/assets/web/index.html`.

## Cấu trúc
| Đường dẫn | Là gì |
|---|---|
| `app/src/main/assets/web/index.html` | Toàn bộ app: giao diện, thư viện, trình đọc, sửa PDF, Google Drive, hỏi AI, giọng nói |
| `app/src/main/assets/web/android.js` | Cầu nối trang ↔ Android: lưu, chia sẻ, bộ nghe, nút Back |
| `app/src/main/assets/web/android.css` | Giao diện riêng cho Android: bỏ kính mờ, để cuộn mượt |
| `app/src/main/assets/web/vendor/` | Thư viện có sẵn: pdf.js, pdf-lib, phông chữ. Không cần sửa |
| `app/src/main/java/com/docpdf/reader/MainActivity.java` | Mở trang, đăng nhập Google, chọn file, quyền micro |
| `app/src/main/java/com/docpdf/reader/Bridge.java` | Các hàm trang gọi qua `window.DocPDFAndroid` |
| `app/src/main/java/com/docpdf/reader/ChunkFormer.java` | Bộ nghe tiếng Việt chạy trong máy |
| `app/src/main/java/com/docpdf/reader/TinyASR.java`, `app/src/main/cpp/tinyasr_jni.c` | Bộ nghe TinyASR của Telegram, mặc định |
| `app/build.gradle` | Tên gói, số phiên bản, thư viện |
| `thu/thu.mjs` | Bài chạy thử trên máy giả lập |
| `thu/do-muot.mjs`, `thu/so-sanh.mjs` | Đo độ mượt khi cuộn, phóng, vẽ; so bản cũ với bản mới |

Trong `index.html`, tìm các mốc: `const Accounts` (tài khoản), `const Sync` (Google Drive), `const Folders` (thư mục), `const Ask` (hỏi AI và bộ nghe), `const Voice` (lệnh giọng nói).

## Điều cần giữ khi sửa
- **Mỗi tài khoản Google một kho riêng.** Khoá localStorage bắt đầu bằng `pdfr:` được `Accounts` tự dẫn vào kho của tài khoản đang mở. Khoá mới cũng phải bắt đầu bằng `pdfr:`. IndexedDB lấy tên từ `Accounts.db`.
- **`Sync.checkAccount` phải chạy trước khi đồng bộ.** Nó chặn việc tài liệu của người này bị đưa lên Drive của người kia.
- **Đừng đổi `HOST` và `PATH`** trong MainActivity nếu chưa đổi địa chỉ trả về trong Google Cloud: đăng nhập sẽ hỏng.
- **Giữ cho mượt:** trang PDF được vẽ ở luồng riêng (`paintPage`, `pdf.renderer.min.mjs`). Trên Android đừng dùng lại `backdrop-filter`, và đừng vẽ PDF bằng `canvasContext` trên luồng giao diện khi đang cuộn.
- Không ghi key AI, mật khẩu hay token vào mã nguồn.

## Đăng nhập Google hoạt động ra sao
App mở trang Google trong trình duyệt của máy, vì Google chặn đăng nhập trong WebView. Google trả kết quả về `https://dangtuananh311004.github.io/nhac-thuoc/pdf-reader/`; trang đó thấy `state=app-…` thì chuyển tiếp về `docpdf://oauth`, Android mở lại app. Vì vậy trang web đó phải còn hoạt động thì mới đăng nhập được.
Muốn tách hẳn khỏi dự án Google hiện tại: tạo Client ID mới, đổi `GOOGLE_CLIENT_ID` trong `index.html`, và đặt một trang chuyển tiếp ở địa chỉ của bạn.

## Đóng gói lại thành APK
**Bằng Android Studio:** mở thư mục này, chạy `sh lay-model.sh` một lần để tải hai bộ nghe tiếng Việt (TinyASR 41 MB, ChunkFormer 171 MB; không chạy thì app vẫn dùng được, chỉ thiếu bộ nghe trong máy), rồi chọn Build › Generate Signed App Bundle / APK.

**Bằng dòng lệnh** (cần JDK 17, Android SDK 35, Gradle 8.14):
```
sh lay-model.sh
gradle assembleRelease
```

**Ký app:** Android chỉ cho cài đè bản mới khi nó được ký bằng đúng chìa khoá cũ. Đặt file `docpdf.jks` và `keystore.properties` (gửi riêng, không nằm trong zip này) cạnh file README. Mỗi lần ra bản mới, tăng `versionCode` trong `app/build.gradle`. Đừng đưa hai file đó cho người khác hay cho AI: ai có chúng đều làm được bản cập nhật giả.

Phần gốc của TinyASR đã biên dịch sẵn trong `app/src/main/jniLibs`. Chỉ chạy `lay-tinyasr.sh` khi muốn tự biên dịch lại (cần Rust và Android NDK).

## Giấy phép
Bộ nghe [TinyASR](https://github.com/dkaraush/tinyasr) là GPL-3.0-or-later, bản gốc không sửa, commit `8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0`. Đưa file APK có TinyASR cho người khác thì phải kèm mã nguồn của app. Muốn bỏ: xoá `app/src/main/jniLibs` và `app/src/main/assets/tinyasr*`, app tự dùng bộ nghe khác.

Bộ nghe [khanhld/chunkformer-ctc-large-vie](https://huggingface.co/khanhld/chunkformer-ctc-large-vie) là CC BY-NC 4.0, chỉ dùng phi thương mại. Muốn bán app thì bỏ file model ra (không chạy `lay-model.sh`).
