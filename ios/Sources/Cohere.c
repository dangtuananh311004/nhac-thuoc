#include "Cohere.h"
#include <math.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "onnxruntime_c_api.h"

// Các số này lấy từ config.json của model
enum { RATE = 16000, FFT = 512, WIN = 400, HOP = 160, MELS = 128, BINS = FFT / 2 + 1, EOS = 3, MAX_TOKENS = 512,
       MAX_CHUNK = 560000, SEARCH = 80000, QUIET = 1600, MAX_IO = 32 };
static const int64_t PROMPT[] = {13764, 7, 4, 5, 222, 194};     // tiếng Việt, chế độ "clean": bỏ tiếng ậm ừ và chữ lặp
enum { PROMPT_LEN = sizeof PROMPT / sizeof *PROMPT };

typedef struct {
    OrtSession *s;
    size_t n_in, n_out;
    char *in[MAX_IO], *out[MAX_IO];
} Net;

struct Cohere {
    const OrtApi *api;
    OrtEnv *env;
    OrtMemoryInfo *memory;
    OrtAllocator *alloc;        // của ONNX Runtime, không phải giải phóng
    Net enc, init, dec;
    float window[WIN], mel[MELS * BINS];
    char *vocab, **words;       // words[mã] trỏ vào vocab
    size_t n_words;
};

static atomic_long newest;
void cohere_newest(long ticket) { atomic_store(&newest, ticket); }

static bool failed(const OrtApi *api, OrtStatus *status, char *err, size_t n) {
    if (!status) return false;
    snprintf(err, n, "%s", api->GetErrorMessage(status));
    api->ReleaseStatus(status);
    return true;
}
#define TRY(call) do { if (failed(api, api->call, err, en)) goto bad; } while (0)

static bool open_net(Cohere *c, Net *net, const char *dir, const char *name, bool arena, int threads, char *err, size_t en) {
    const OrtApi *api = c->api;
    OrtSessionOptions *o = NULL;
    char path[2048];
    snprintf(path, sizeof path, "%s/%s/model.onnx", dir, name);
    TRY(CreateSessionOptions(&o));
    TRY(SetIntraOpNumThreads(o, threads));
    if (!arena) TRY(DisableCpuMemArena(o));     // không giữ lại bộ nhớ tạm sau mỗi câu
    TRY(CreateSession(c->env, path, o, &net->s));
    TRY(SessionGetInputCount(net->s, &net->n_in));
    TRY(SessionGetOutputCount(net->s, &net->n_out));
    if (net->n_in > MAX_IO || net->n_out > MAX_IO) { snprintf(err, en, "model %s không đúng dạng", name); goto bad; }
    for (size_t i = 0; i < net->n_in; i++) TRY(SessionGetInputName(net->s, i, c->alloc, &net->in[i]));
    for (size_t i = 0; i < net->n_out; i++) TRY(SessionGetOutputName(net->s, i, c->alloc, &net->out[i]));
    api->ReleaseSessionOptions(o);
    return true;
bad:
    if (o) api->ReleaseSessionOptions(o);
    return false;
}

static void close_net(Cohere *c, Net *net) {
    for (int i = 0; i < MAX_IO; i++) {
        if (net->in[i]) c->alloc->Free(c->alloc, net->in[i]);
        if (net->out[i]) c->alloc->Free(c->alloc, net->out[i]);
    }
    if (net->s) c->api->ReleaseSession(net->s);
}

static bool load_tables(Cohere *c, const char *dir) {
    char path[2048];
    snprintf(path, sizeof path, "%s/frontend.f32", dir);
    FILE *f = fopen(path, "rb");
    if (!f) return false;
    bool ok = fread(c->window, sizeof(float), WIN, f) == WIN && fread(c->mel, sizeof(float), MELS * BINS, f) == MELS * BINS;
    fclose(f);
    snprintf(path, sizeof path, "%s/vocab.txt", dir);
    if (!ok || !(f = fopen(path, "rb"))) return false;
    fseek(f, 0, SEEK_END);
    long size = ftell(f);
    rewind(f);
    c->vocab = calloc((size_t)size + 1, 1);
    ok = c->vocab && fread(c->vocab, 1, (size_t)size, f) == (size_t)size;
    fclose(f);
    if (!ok) return false;
    for (long i = 0; i < size; i++) c->n_words += c->vocab[i] == '\n';
    c->words = calloc(c->n_words + 1, sizeof *c->words);
    if (!c->words) return false;
    char *p = c->vocab;
    for (size_t i = 0; i < c->n_words; i++) {
        char *e = strchr(p, '\n');
        if (!e) return false;
        *e = 0;
        c->words[i] = p;
        p = e + 1;
    }
    return c->n_words > EOS;
}

Cohere *cohere_open(const char *dir, int threads, char *err, size_t en) {
    const OrtApi *api = OrtGetApiBase()->GetApi(ORT_API_VERSION);
    if (!api) { snprintf(err, en, "ONNX Runtime không đúng phiên bản"); return NULL; }
    Cohere *c = calloc(1, sizeof *c);
    if (!c) { snprintf(err, en, "thiếu bộ nhớ"); return NULL; }
    c->api = api;
    if (!load_tables(c, dir)) { snprintf(err, en, "app thiếu file của Cohere"); goto bad; }
    TRY(CreateEnv(ORT_LOGGING_LEVEL_ERROR, "cohere", &c->env));
    TRY(CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &c->memory));
    TRY(GetAllocatorWithDefaultOptions(&c->alloc));
    if (!open_net(c, &c->enc, dir, "encoder", false, threads, err, en)
        || !open_net(c, &c->init, dir, "cache_init", false, threads, err, en)
        || !open_net(c, &c->dec, dir, "decoder", true, threads, err, en)) goto bad;
    return c;
bad:
    cohere_close(c);
    return NULL;
}

void cohere_close(Cohere *c) {
    if (!c) return;
    close_net(c, &c->dec);
    close_net(c, &c->init);
    close_net(c, &c->enc);
    if (c->memory) c->api->ReleaseMemoryInfo(c->memory);
    if (c->env) c->api->ReleaseEnv(c->env);
    free(c->words);
    free(c->vocab);
    free(c);
}

static void fft(float *re, float *im) {
    static const double TAU = 6.283185307179586;
    for (int i = 1, j = 0; i < FFT; i++) {
        int bit = FFT >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { float t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (int len = 2; len <= FFT; len <<= 1) {
        for (int k = 0; k < len / 2; k++) {
            float wr = (float)cos(TAU * k / len), wi = (float)-sin(TAU * k / len);
            for (int i = k; i < FFT; i += len) {
                int j = i + len / 2;
                float xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
                re[j] = re[i] - xr; im[j] = im[i] - xi;
                re[i] += xr; im[i] += xi;
            }
        }
    }
}

/// Phổ log-mel, chuẩn hoá theo từng dải. Trả về mảng [frames][MELS] cần free.
static float *features(const Cohere *c, const float *pcm, size_t n, size_t *frames, size_t *valid) {
    size_t t = *frames = n / HOP + 1, v = *valid = n / HOP;
    float *x = malloc(n * sizeof *x), *out = calloc(t * MELS, sizeof *out);
    if (!x || !out) { free(x); free(out); return NULL; }
    uint32_t seed = (uint32_t)n;
    float prev = 0;
    for (size_t i = 0; i < n; i++) {        // thêm nhiễu rất nhỏ như lúc huấn luyện, rồi nhấn âm cao
        float noise = 0;
        for (int k = 0; k < 3; k++) { seed = seed * 1664525u + 1013904223u; noise += (float)(seed >> 8) / 8388608.f - 1.f; }
        float s = pcm[i] + 1e-5f * noise;
        x[i] = i ? s - 0.97f * prev : s;
        prev = s;
    }
    for (size_t f = 0; f < v; f++) {
        float re[FFT] = {0}, im[FFT] = {0}, power[BINS];
        for (int i = 0; i < WIN; i++) {
            long at = (long)(f * HOP) + i - WIN / 2;
            if (at >= 0 && at < (long)n) re[i + (FFT - WIN) / 2] = x[at] * c->window[i];
        }
        fft(re, im);
        for (int k = 0; k < BINS; k++) power[k] = re[k] * re[k] + im[k] * im[k];
        for (int m = 0; m < MELS; m++) {
            float s = 0;
            for (int k = 0; k < BINS; k++) s += c->mel[m * BINS + k] * power[k];
            out[f * MELS + m] = logf(s + 0x1p-24f);
        }
    }
    free(x);
    for (int m = 0; m < MELS; m++) {
        double mean = 0, var = 0;
        for (size_t f = 0; f < v; f++) mean += out[f * MELS + m];
        mean /= (double)v;
        for (size_t f = 0; f < v; f++) { double d = out[f * MELS + m] - mean; var += d * d; }
        double scale = 1 / (sqrt(var / (double)(v - 1)) + 1e-5);
        for (size_t f = 0; f < v; f++) out[f * MELS + m] = (float)((out[f * MELS + m] - mean) * scale);
    }
    return out;
}

static int find(char *const *names, size_t n, const char *name) {
    for (size_t i = 0; i < n; i++) if (!strcmp(names[i], name)) return (int)i;
    return -1;
}

static void append(char *out, size_t cap, size_t *len, const char *w) {
    unsigned byte;
    if (strlen(w) == 6 && sscanf(w, "<0x%2X>", &byte) == 1) {
        if (*len + 1 < cap) out[(*len)++] = (char)byte;
        return;
    }
    while (*w) {
        bool space = !strncmp(w, "\xE2\x96\x81", 3);     // ▁ là dấu cách
        if (*len + 1 >= cap) return;
        out[(*len)++] = space ? ' ' : *w;
        w += space ? 3 : 1;
    }
}

/// Nghe một đoạn tối đa 35 giây. 0 nếu xong, -1 nếu lỗi, -2 nếu bị lượt mới thay.
static int run_chunk(Cohere *c, long ticket, const float *pcm, size_t n, char *out, size_t cap, size_t *len, char *err, size_t en) {
    const OrtApi *api = c->api;
    int result = -1;
    size_t frames = 0, valid = 0;
    bool *mask = NULL;
    float *bias = NULL;
    OrtValue *ein[2] = {0}, *eout[2] = {0}, *iin[2] = {0}, *cross[MAX_IO] = {0}, *empty[MAX_IO] = {0},
             *din[MAX_IO] = {0}, *now[MAX_IO] = {0}, *old[MAX_IO] = {0}, *ids = NULL, *pos = NULL, *bv = NULL;
    OrtTensorTypeAndShapeInfo *info = NULL;
    int link[MAX_IO], at_ids = find(c->dec.in, c->dec.n_in, "input_ids"), at_pos = find(c->dec.in, c->dec.n_in, "position_ids"),
        at_bias = find(c->dec.in, c->dec.n_in, "cross_bias"), at_logits = find(c->dec.out, c->dec.n_out, "logits");
    float *x = features(c, pcm, n, &frames, &valid);
    if (!x || !(mask = malloc(frames * sizeof *mask))) { snprintf(err, en, "thiếu bộ nhớ"); goto bad; }
    if (at_ids < 0 || at_pos < 0 || at_bias < 0 || at_logits < 0 || c->enc.n_in != 2 || c->enc.n_out != 2 || c->init.n_in != 2) {
        snprintf(err, en, "model không đúng dạng"); goto bad;
    }
    for (size_t i = 0; i < frames; i++) mask[i] = i < valid;

    int64_t xs[] = {1, (int64_t)frames, MELS}, ms[] = {1, (int64_t)frames};
    int ex = find(c->enc.in, 2, "input_features") == 0 ? 0 : 1;
    TRY(CreateTensorWithDataAsOrtValue(c->memory, x, frames * MELS * sizeof *x, xs, 3, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &ein[ex]));
    TRY(CreateTensorWithDataAsOrtValue(c->memory, mask, frames * sizeof *mask, ms, 2, ONNX_TENSOR_ELEMENT_DATA_TYPE_BOOL, &ein[!ex]));
    TRY(Run(c->enc.s, NULL, (const char *const *)c->enc.in, (const OrtValue *const *)ein, 2, (const char *const *)c->enc.out, 2, eout));
    if (atomic_load(&newest) != ticket) { result = -2; goto bad; }

    int eh = find(c->enc.out, 2, "last_hidden_state") == 0 ? 0 : 1, ih = strstr(c->init.in[0], "hidden_state") ? 0 : 1;
    iin[ih] = eout[eh]; iin[!ih] = eout[!eh];
    TRY(Run(c->init.s, NULL, (const char *const *)c->init.in, (const OrtValue *const *)iin, 2,
            (const char *const *)c->init.out, c->init.n_out, cross));

    size_t ef = 0;
    int32_t *em = NULL;
    TRY(GetTensorTypeAndShape(eout[!eh], &info));
    TRY(GetTensorShapeElementCount(info, &ef));
    api->ReleaseTensorTypeAndShapeInfo(info); info = NULL;
    TRY(GetTensorMutableData(eout[!eh], (void **)&em));
    if (!(bias = malloc(ef * sizeof *bias))) { snprintf(err, en, "thiếu bộ nhớ"); goto bad; }
    for (size_t i = 0; i < ef; i++) bias[i] = em[i] ? 0 : -1e4f;
    int64_t bs[] = {1, 1, 1, (int64_t)ef}, zero[] = {1, 4, 0, 128};
    TRY(CreateTensorWithDataAsOrtValue(c->memory, bias, ef * sizeof *bias, bs, 4, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &bv));

    for (size_t i = 0; i < c->dec.n_in; i++) {      // nối đầu vào của bộ giải mã với đúng nguồn theo tên
        const char *name = c->dec.in[i];
        link[i] = -1;
        if ((int)i == at_ids || (int)i == at_pos) continue;
        if ((int)i == at_bias) { din[i] = bv; continue; }
        int k = find(c->init.out, c->init.n_out, name);
        if (k >= 0) { din[i] = cross[k]; continue; }
        char want[128];
        if (!strncmp(name, "past_key_values.", 16)) {
            snprintf(want, sizeof want, "present.%s", name + 16);
            link[i] = find(c->dec.out, c->dec.n_out, want);
        }
        if (link[i] < 0) { snprintf(err, en, "model thiếu %s", name); goto bad; }
        TRY(CreateTensorAsOrtValue(c->alloc, zero, 4, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &empty[i]));
        din[i] = empty[i];
    }

    int64_t tokens[PROMPT_LEN], places[PROMPT_LEN], next = 0;
    int count = PROMPT_LEN, place = 0;
    memcpy(tokens, PROMPT, sizeof PROMPT);
    // nói nhanh cũng không quá 15 mẩu chữ mỗi giây; chặn trường hợp model lặp mãi một chữ
    int limit = 24 + (int)(n * 15 / RATE);
    if (limit > MAX_TOKENS - PROMPT_LEN) limit = MAX_TOKENS - PROMPT_LEN;
    for (int step = 0; step < limit; step++) {
        if (atomic_load(&newest) != ticket) { result = -2; goto bad; }
        for (int i = 0; i < count; i++) places[i] = place + i;
        int64_t ts[] = {1, count};
        TRY(CreateTensorWithDataAsOrtValue(c->memory, tokens, (size_t)count * sizeof *tokens, ts, 2, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64, &ids));
        TRY(CreateTensorWithDataAsOrtValue(c->memory, places, (size_t)count * sizeof *places, ts, 2, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64, &pos));
        din[at_ids] = ids; din[at_pos] = pos;
        TRY(Run(c->dec.s, NULL, (const char *const *)c->dec.in, (const OrtValue *const *)din, c->dec.n_in,
                (const char *const *)c->dec.out, c->dec.n_out, now));
        api->ReleaseValue(ids); ids = NULL;
        api->ReleaseValue(pos); pos = NULL;
        float *logits;
        size_t total;
        TRY(GetTensorMutableData(now[at_logits], (void **)&logits));
        TRY(GetTensorTypeAndShape(now[at_logits], &info));
        TRY(GetTensorShapeElementCount(info, &total));
        api->ReleaseTensorTypeAndShapeInfo(info); info = NULL;
        if (total < c->n_words) { snprintf(err, en, "model không khớp bảng chữ"); goto bad; }
        logits += total - c->n_words;       // hàng cuối
        next = 0;
        for (size_t i = 1; i < c->n_words; i++) if (logits[i] > logits[next]) next = (int64_t)i;
        for (size_t i = 0; i < c->dec.n_out; i++) {
            if (old[i]) api->ReleaseValue(old[i]);
            old[i] = now[i]; now[i] = NULL;
        }
        for (size_t i = 0; i < c->dec.n_in; i++) if (link[i] >= 0) din[i] = old[link[i]];
        if (next == EOS) break;
        append(out, cap, len, c->words[next]);
        place += count;
        count = 1;
        tokens[0] = next;
    }
    result = 0;
bad:
    if (info) api->ReleaseTensorTypeAndShapeInfo(info);
    if (ids) api->ReleaseValue(ids);
    if (pos) api->ReleaseValue(pos);
    if (bv) api->ReleaseValue(bv);
    for (int i = 0; i < MAX_IO; i++) {
        if (now[i]) api->ReleaseValue(now[i]);
        if (old[i]) api->ReleaseValue(old[i]);
        if (empty[i]) api->ReleaseValue(empty[i]);
        if (cross[i]) api->ReleaseValue(cross[i]);
    }
    for (int i = 0; i < 2; i++) { if (ein[i]) api->ReleaseValue(ein[i]); if (eout[i]) api->ReleaseValue(eout[i]); }
    free(bias); free(mask); free(x);
    return result;
}

long cohere_run(Cohere *c, long ticket, const float *pcm, size_t count, char *out, size_t cap, char *err, size_t en) {
    size_t start = 0, len = 0;
    while (count - start >= 3 * HOP) {
        size_t end = count - start > MAX_CHUNK ? start + MAX_CHUNK : count;
        if (end < count) {      // đoạn dài: cắt ở chỗ yên nhất trong 5 giây cuối
            double best = -1;
            for (size_t p = start + MAX_CHUNK - SEARCH, lim = end - QUIET; p < lim; p += QUIET) {
                double e = 0;
                for (int i = 0; i < QUIET; i++) e += (double)pcm[p + i] * pcm[p + i];
                if (best < 0 || e < best) { best = e; end = p; }
            }
        }
        int r = run_chunk(c, ticket, pcm + start, end - start, out, cap, &len, err, en);
        if (r) return r;
        start = end;
    }
    out[len] = 0;
    return (long)len;
}
