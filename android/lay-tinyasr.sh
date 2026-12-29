#!/bin/sh
# Lấy mã nguồn TinyASR (Telegram, GPL-3.0) đúng một commit, biên dịch thư viện cho Android và chép model tiếng Việt vào app.
# Cần: git, Rust (rustup), Android NDK (đặt đường dẫn vào ANDROID_NDK_HOME). File zip mã nguồn đã có sẵn kết quả,
# chỉ chạy lại khi muốn đổi phiên bản TinyASR hoặc sửa app/src/main/cpp/tinyasr_jni.c.
set -eu
cd "$(dirname "$0")"
COMMIT=8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0
N=$(mktemp -d)
git -C "$N" init -q
git -C "$N" remote add origin https://github.com/dkaraush/tinyasr
git -C "$N" config core.sparseCheckout true
printf '/src/\n/include/\n/Cargo.toml\n/README.md\n/LICENSE*\n/models/vi.tzf.gz\n/models/silero_vad.onnx.gz\n' > "$N/.git/info/sparse-checkout"
git -C "$N" fetch -q --depth 1 --filter=blob:none origin $COMMIT
git -C "$N" checkout -q FETCH_HEAD
rustup target add aarch64-linux-android x86_64-linux-android
BIN=$(ls -d "$ANDROID_NDK_HOME"/toolchains/llvm/prebuilt/*/bin | head -1)
for x in aarch64:arm64-v8a x86_64:x86_64; do
  T=${x%%:*}-linux-android; O=app/src/main/jniLibs/${x##*:}; mkdir -p "$O"
  (cd "$N" && cargo build --release --features c-api --target $T)
  "$BIN/clang" --target=${T}29 -shared -fPIC -O2 -I"$N/include" app/src/main/cpp/tinyasr_jni.c "$N/target/$T/release/libtinyasr.a" \
    -Wl,--gc-sections -Wl,--exclude-libs,ALL -Wl,-z,max-page-size=16384 -Wl,--no-undefined -s -llog -lm -ldl -o "$O/libdocpdf_tinyasr.so"
done
A=app/src/main/assets
gunzip -c "$N/models/vi.tzf.gz" > $A/tinyasr-vi.tzf
gunzip -c "$N/models/silero_vad.onnx.gz" > $A/tinyasr-vad.onnx
cat "$N/LICENSE" "$N/LICENSE-EXCEPTION.md" > $A/tinyasr-LICENSE.txt
ls -l app/src/main/jniLibs/* $A
