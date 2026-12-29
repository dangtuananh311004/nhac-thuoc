#!/bin/sh
# Lấy mã nguồn TinyASR đúng một commit, biên dịch thư viện cho iPhone ("may") hoặc máy giả lập ("sim"), chép model tiếng Việt.
set -eu
cd "$(dirname "$0")"
COMMIT=8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0
N=$(mktemp -d)
if [ "$1" = sim ]; then T=aarch64-apple-ios-sim; else T=aarch64-apple-ios; fi
git -C "$N" init -q
git -C "$N" remote add origin https://github.com/dkaraush/tinyasr
git -C "$N" config core.sparseCheckout true
printf '/src/\n/include/\n/Cargo.toml\n/README.md\n/LICENSE*\n/models/vi.tzf.gz\n/models/silero_vad.onnx.gz\n' > "$N/.git/info/sparse-checkout"
git -C "$N" fetch -q --depth 1 --filter=blob:none origin $COMMIT
git -C "$N" checkout -q FETCH_HEAD
rustup toolchain install stable --profile minimal --no-self-update >/dev/null
rustup target add --toolchain stable $T
(cd "$N" && IPHONEOS_DEPLOYMENT_TARGET=16.0 cargo +stable build --release --features c-api --target $T)
mkdir -p Vendor/Headers Model
cp "$N"/include/tinyasr.h Vendor/Headers/
rm -rf Vendor/tinyasr.xcframework
xcodebuild -create-xcframework -library "$N/target/$T/release/libtinyasr.a" -output Vendor/tinyasr.xcframework
gunzip -c "$N/models/vi.tzf.gz" > Model/tinyasr-vi.tzf
gunzip -c "$N/models/silero_vad.onnx.gz" > Model/tinyasr-vad.onnx
cat "$N/LICENSE" "$N/LICENSE-EXCEPTION.md" > Model/tinyasr-LICENSE.txt
ls -l Model Vendor/tinyasr.xcframework
