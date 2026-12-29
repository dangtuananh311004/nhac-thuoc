// Bộ nghe Cohere Transcribe 2.0 Nano (Apache-2.0) chạy qua API C của ONNX Runtime.
#pragma once
#include <stddef.h>

typedef struct Cohere Cohere;

/// dir: thư mục có encoder/, cache_init/, decoder/, frontend.f32, vocab.txt (xem ios/lay-cohere.py). NULL nếu lỗi, lý do ghi vào err.
Cohere *cohere_open(const char *dir, int threads, char *err, size_t err_size);

/// Âm thanh 16 kHz thang -1…1, ghi chữ UTF-8 vào out. Trả về số byte, -1 nếu lỗi, -2 nếu đã có lượt nghe mới hơn.
long cohere_run(Cohere *c, long ticket, const float *pcm, size_t count, char *out, size_t out_size, char *err, size_t err_size);

/// Báo số của lượt nghe mới nhất; lượt cũ đang chạy sẽ dừng sớm. Gọi được từ luồng bất kỳ.
void cohere_newest(long ticket);

void cohere_close(Cohere *c);
