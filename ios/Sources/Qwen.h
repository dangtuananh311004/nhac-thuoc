// Bộ nghe Qwen3-ASR 1.7B nén 4 bit (Apache-2.0) chạy qua API C của ONNX Runtime.
#pragma once
#include <stddef.h>

typedef struct Qwen Qwen;

/// dir: thư mục có encoder.int4.onnx, decoder_gqa.int4.onnx, embed_tokens.bin; tokens: file qwen-tokens.bin (xem ios/lay-qwen.py).
Qwen *qwen_open(const char *dir, const char *tokens, int threads, char *err, size_t err_size);

/// Âm thanh 16 kHz thang -1…1. hints: các từ hay gặp, UTF-8. Trả về số byte chữ ghi vào out, -1 nếu lỗi, -2 nếu đã có lượt nghe mới hơn.
long qwen_run(Qwen *q, long ticket, const float *pcm, size_t count, const char *hints, char *out, size_t out_size, char *err, size_t err_size);

/// Báo số của lượt nghe mới nhất; lượt cũ đang chạy sẽ dừng sớm. Gọi được từ luồng bất kỳ.
void qwen_newest(long ticket);

void qwen_close(Qwen *q);
