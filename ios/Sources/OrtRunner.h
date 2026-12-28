// Chạy một model ONNX có một đầu vào số thực "pcm" và một đầu ra số nguyên "ids", qua API C của ONNX Runtime.
#pragma once
#include <stddef.h>
#include <stdint.h>

typedef struct OrtRunner OrtRunner;

/// Trả về NULL nếu lỗi; lý do ghi vào err.
OrtRunner *ort_runner_open(const char *model_path, int threads, char *err, size_t err_size);

/// Trả về số mã ghi vào ids, hoặc -1 nếu lỗi.
long ort_runner_run(OrtRunner *r, const float *pcm, size_t count, int64_t *ids, size_t max_ids, char *err, size_t err_size);

void ort_runner_close(OrtRunner *r);
