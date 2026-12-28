#include "OrtRunner.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "onnxruntime_c_api.h"

struct OrtRunner {
    const OrtApi *api;
    OrtEnv *env;
    OrtSession *session;
    OrtMemoryInfo *memory;
};

// Ghi lý do lỗi rồi giải phóng status. Trả về 1 nếu có lỗi.
static int failed(const OrtApi *api, OrtStatus *status, char *err, size_t err_size) {
    if (!status) return 0;
    snprintf(err, err_size, "%s", api->GetErrorMessage(status));
    api->ReleaseStatus(status);
    return 1;
}

OrtRunner *ort_runner_open(const char *model_path, int threads, char *err, size_t err_size) {
    const OrtApi *api = OrtGetApiBase()->GetApi(ORT_API_VERSION);
    if (!api) { snprintf(err, err_size, "ONNX Runtime không đúng phiên bản"); return NULL; }
    OrtRunner *r = calloc(1, sizeof *r);
    if (!r) { snprintf(err, err_size, "thiếu bộ nhớ"); return NULL; }
    r->api = api;
    OrtSessionOptions *options = NULL;
    int bad = failed(api, api->CreateEnv(ORT_LOGGING_LEVEL_ERROR, "docpdf", &r->env), err, err_size)
        || failed(api, api->CreateSessionOptions(&options), err, err_size)
        || failed(api, api->SetIntraOpNumThreads(options, threads), err, err_size)
        || failed(api, api->CreateSession(r->env, model_path, options, &r->session), err, err_size)
        || failed(api, api->CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &r->memory), err, err_size);
    if (options) api->ReleaseSessionOptions(options);
    if (bad) { ort_runner_close(r); return NULL; }
    return r;
}

long ort_runner_run(OrtRunner *r, const float *pcm, size_t count, int64_t *ids, size_t max_ids, char *err, size_t err_size) {
    const OrtApi *api = r->api;
    const char *in_names[] = {"pcm"}, *out_names[] = {"ids"};
    int64_t shape[] = {(int64_t)count};
    OrtValue *input = NULL, *output = NULL;
    OrtTensorTypeAndShapeInfo *info = NULL;
    int64_t *data = NULL;
    size_t n = 0;
    long result = -1;
    if (!failed(api, api->CreateTensorWithDataAsOrtValue(r->memory, (void *)pcm, count * sizeof(float), shape, 1,
                                                        ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &input), err, err_size)
        && !failed(api, api->Run(r->session, NULL, in_names, (const OrtValue *const *)&input, 1, out_names, 1, &output), err, err_size)
        && !failed(api, api->GetTensorTypeAndShape(output, &info), err, err_size)
        && !failed(api, api->GetTensorShapeElementCount(info, &n), err, err_size)
        && !failed(api, api->GetTensorMutableData(output, (void **)&data), err, err_size)) {
        if (n > max_ids) n = max_ids;
        memcpy(ids, data, n * sizeof(int64_t));
        result = (long)n;
    }
    if (info) api->ReleaseTensorTypeAndShapeInfo(info);
    if (output) api->ReleaseValue(output);
    if (input) api->ReleaseValue(input);
    return result;
}

void ort_runner_close(OrtRunner *r) {
    if (!r) return;
    if (r->memory) r->api->ReleaseMemoryInfo(r->memory);
    if (r->session) r->api->ReleaseSession(r->session);
    if (r->env) r->api->ReleaseEnv(r->env);
    free(r);
}
