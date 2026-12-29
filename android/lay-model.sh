#!/bin/sh
# Tải bộ nghe tiếng Việt ChunkFormer (171 MB) vào app/src/main/assets. Không có nó app vẫn chạy, chỉ thiếu bộ nghe trong máy.
set -e
cd "$(dirname "$0")"
curl -fL --retry 3 -o /tmp/DocPDF.ipa https://github.com/dangtuananh311004/nhac-thuoc/releases/download/ios-v1.2.0/DocPDF.ipa
for f in chunkformer.onnx chunkformer-vocab.txt; do unzip -p /tmp/DocPDF.ipa "Payload/DocPDF.app/$f" > "app/src/main/assets/$f"; done
rm /tmp/DocPDF.ipa
ls -l app/src/main/assets
