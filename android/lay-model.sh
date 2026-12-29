#!/bin/sh
# Tải hai bộ nghe tiếng Việt vào app/src/main/assets: TinyASR (41 MB) và ChunkFormer (171 MB).
# Không có chúng app vẫn chạy, chỉ thiếu bộ nghe trong máy.
set -e
cd "$(dirname "$0")"
A=app/src/main/assets
T=https://raw.githubusercontent.com/dkaraush/tinyasr/8bdecc4d2bdd3eb53f3c7961372f8b102ea86dd0
curl -fL --retry 3 $T/models/vi.tzf.gz | gunzip > $A/tinyasr-vi.tzf
curl -fL --retry 3 $T/models/silero_vad.onnx.gz | gunzip > $A/tinyasr-vad.onnx
curl -fL --retry 3 $T/LICENSE $T/LICENSE-EXCEPTION.md > $A/tinyasr-LICENSE.txt
curl -fL --retry 3 -o /tmp/DocPDF.ipa https://github.com/dangtuananh311004/nhac-thuoc/releases/download/ios-v1.2.0/DocPDF.ipa
for f in chunkformer.onnx chunkformer-vocab.txt; do unzip -p /tmp/DocPDF.ipa "Payload/DocPDF.app/$f" > "$A/$f"; done
rm /tmp/DocPDF.ipa
ls -l $A
