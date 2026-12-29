#include "Qwen.h"
#include <fcntl.h>
#include <math.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#include "onnxruntime_c_api.h"

enum { RATE = 16000, WIN = 400, HOP = 160, MELS = 128, BINS = 201, DIM = 2048, VOCAB = 151936, LAYERS = 28, HEADS = 8, HEAD_DIM = 128,
       CAP = 900,               // số chỗ tối đa: từ gợi ý + âm thanh (12,5 mỗi giây) + chữ ra
       MAX_CHUNK = 30 * RATE, SEARCH = 5 * RATE, QUIET = RATE / 10, MAX_HINT = 220, MAX_OUT = 260, KV = LAYERS * 2,
       END_TEXT = 151643, IM_START = 151644, IM_END = 151645, AUDIO_START = 151669, AUDIO_END = 151670, ASR_TEXT = 151704 };

typedef struct { int32_t a, b, to, rank; } Rule;

struct Qwen {
    const OrtApi *api;
    OrtEnv *env;
    OrtMemoryInfo *memory;
    OrtSession *enc, *dec;
    OrtValue *kv[KV];
    float *kv_data[KV];
    char kv_in[KV][40], kv_out[KV][32];
    uint8_t *tokens; size_t tokens_size;        // qwen-tokens.bin, ánh xạ thẳng từ file
    const uint32_t *offsets; const int32_t *byte_ids; const float *mel; const char *bytes;
    Rule *rules; uint32_t rule_mask;
    const uint16_t *embed; size_t embed_size;   // float16, ánh xạ thẳng từ file nên không tốn bộ nhớ
    int32_t prefix[MAX_HINT + 16]; int n_prefix;    // phần đầu câu lệnh đã nằm sẵn trong kv
    float cosine[WIN], sine[WIN], window[WIN];
};

static atomic_long newest;
void qwen_newest(long ticket) { atomic_store(&newest, ticket); }

static bool failed(const OrtApi *api, OrtStatus *status, char *err, size_t n) {
    if (!status) return false;
    snprintf(err, n, "%s", api->GetErrorMessage(status));
    api->ReleaseStatus(status);
    return true;
}
#define TRY(call) do { if (failed(api, api->call, err, en)) goto bad; } while (0)

static const void *map_file(const char *path, size_t *size) {
    int fd = open(path, O_RDONLY);
    struct stat st;
    if (fd < 0) return NULL;
    void *p = fstat(fd, &st) == 0 && st.st_size > 0 ? mmap(NULL, (size_t)st.st_size, PROT_READ, MAP_PRIVATE, fd, 0) : MAP_FAILED;
    close(fd);
    if (p == MAP_FAILED) return NULL;
    *size = (size_t)st.st_size;
    return p;
}

static uint32_t slot(int32_t a, int32_t b) { return ((uint32_t)a * 2654435761u) ^ ((uint32_t)b * 40503u * 65537u); }

static bool load_tokens(Qwen *q, const char *path) {
    q->tokens = (uint8_t *)map_file(path, &q->tokens_size);
    if (!q->tokens || q->tokens_size < 16 || memcmp(q->tokens, "QWT1", 4)) return false;
    const uint32_t *h = (const uint32_t *)q->tokens;
    uint32_t n = h[1], m = h[2], size = h[3];
    size_t want = 16 + ((size_t)n + 1) * 4 + 1024 + (size_t)m * 12 + MELS * BINS * 4 + size;
    if (n != VOCAB || q->tokens_size != want) return false;
    q->offsets = h + 4;
    q->byte_ids = (const int32_t *)(q->offsets + n + 1);
    const int32_t *r = q->byte_ids + 256;
    q->mel = (const float *)(r + 3 * (size_t)m);
    q->bytes = (const char *)(q->mel + MELS * BINS);
    uint32_t cap = 1;
    while (cap < 2 * m) cap <<= 1;
    q->rule_mask = cap - 1;
    if (!(q->rules = malloc(cap * sizeof *q->rules))) return false;
    for (uint32_t i = 0; i < cap; i++) q->rules[i].rank = -1;
    for (uint32_t i = 0; i < m; i++, r += 3) {
        uint32_t at = slot(r[0], r[1]) & q->rule_mask;
        while (q->rules[at].rank >= 0) at = (at + 1) & q->rule_mask;
        q->rules[at] = (Rule){r[0], r[1], r[2], (int32_t)i};
    }
    return true;
}

static const Rule *rule(const Qwen *q, int32_t a, int32_t b) {
    for (uint32_t at = slot(a, b) & q->rule_mask; q->rules[at].rank >= 0; at = (at + 1) & q->rule_mask)
        if (q->rules[at].a == a && q->rules[at].b == b) return &q->rules[at];
    return NULL;
}

/// 0 dấu cách, 1 chữ (mọi byte ngoài ASCII coi là chữ), 2 số, 3 dấu câu
static int kind(unsigned char c) {
    if (c == ' ' || c == '\n' || c == '\t' || c == '\r') return 0;
    if (c >= 128 || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) return 1;
    return c >= '0' && c <= '9' ? 2 : 3;
}

/// Đổi chữ thành mã: tách từng từ rồi ghép dần theo luật. Trả về số mã.
static int encode(const Qwen *q, const char *s, int32_t *out, int max) {
    int n = 0;
    while (*s && n < max) {
        const char *e = s + (*s == ' ');
        int k = kind((unsigned char)*e);
        if (k == 2 && e == s) e++;                          // mỗi chữ số một mã
        else if (k == 2 || k == 0) e = s + 1;               // dấu cách đứng riêng
        else while (*e && kind((unsigned char)*e) == k && e - s < 60) e++;
        int32_t w[64];
        int len = 0;
        for (; s < e; s++) w[len++] = q->byte_ids[(unsigned char)*s];
        for (;;) {
            const Rule *best = NULL;
            int at = 0;
            for (int i = 0; i + 1 < len; i++) {
                const Rule *r = rule(q, w[i], w[i + 1]);
                if (r && (!best || r->rank < best->rank)) { best = r; at = i; }
            }
            if (!best) break;
            w[at] = best->to;
            memmove(w + at + 1, w + at + 2, (size_t)(len - at - 2) * sizeof *w);
            len--;
        }
        for (int i = 0; i < len && n < max; i++) out[n++] = w[i];
    }
    return n;
}

static float half(uint16_t h) {
    uint32_t sign = (uint32_t)(h & 0x8000) << 16, exp = (h >> 10) & 31, man = h & 1023, bits;
    if (exp == 0) { float f = (float)man * 0x1p-24f; return sign ? -f : f; }
    bits = sign | ((exp == 31 ? 255 : exp + 112) << 23) | (man << 13);
    float f;
    memcpy(&f, &bits, 4);
    return f;
}

static void embed(const Qwen *q, int32_t id, float *out) {
    const uint16_t *row = q->embed + (size_t)id * DIM;
    for (int i = 0; i < DIM; i++) out[i] = half(row[i]);
}

static bool open_session(Qwen *q, const char *dir, const char *name, int threads, OrtSession **s, char *err, size_t en) {
    const OrtApi *api = q->api;
    OrtSessionOptions *o = NULL;
    char path[2048];
    snprintf(path, sizeof path, "%s/%s", dir, name);
    TRY(CreateSessionOptions(&o));
    TRY(SetIntraOpNumThreads(o, threads));
    TRY(DisableCpuMemArena(o));
    TRY(CreateSession(q->env, path, o, s));
    api->ReleaseSessionOptions(o);
    return true;
bad:
    if (o) api->ReleaseSessionOptions(o);
    return false;
}

Qwen *qwen_open(const char *dir, const char *tokens, int threads, char *err, size_t en) {
    const OrtApi *api = OrtGetApiBase()->GetApi(ORT_API_VERSION);
    if (!api) { snprintf(err, en, "ONNX Runtime không đúng phiên bản"); return NULL; }
    Qwen *q = calloc(1, sizeof *q);
    if (!q) { snprintf(err, en, "thiếu bộ nhớ"); return NULL; }
    q->api = api;
    char path[2048];
    snprintf(path, sizeof path, "%s/embed_tokens.bin", dir);
    if (!load_tokens(q, tokens) || !(q->embed = map_file(path, &q->embed_size)) || q->embed_size != (size_t)VOCAB * DIM * 2) {
        snprintf(err, en, "file của Qwen thiếu hoặc hỏng");
        goto bad;
    }
    for (int i = 0; i < WIN; i++) {
        double a = 6.283185307179586 * i / WIN;
        q->cosine[i] = (float)cos(a); q->sine[i] = (float)sin(a); q->window[i] = (float)(0.5 - 0.5 * cos(a));
    }
    TRY(CreateEnv(ORT_LOGGING_LEVEL_ERROR, "qwen", &q->env));
    TRY(CreateCpuMemoryInfo(OrtArenaAllocator, OrtMemTypeDefault, &q->memory));
    int64_t shape[] = {1, HEADS, CAP, HEAD_DIM};
    size_t bytes = (size_t)HEADS * CAP * HEAD_DIM * sizeof(float);
    for (int i = 0; i < KV; i++) {      // phần chưa dùng tới thì hệ điều hành chưa cấp bộ nhớ thật
        const char *what = i % 2 ? "value" : "key";
        snprintf(q->kv_in[i], sizeof q->kv_in[i], "past_key_values.%d.%s", i / 2, what);
        snprintf(q->kv_out[i], sizeof q->kv_out[i], "present.%d.%s", i / 2, what);
        if (!(q->kv_data[i] = calloc(1, bytes))) { snprintf(err, en, "thiếu bộ nhớ"); goto bad; }
        TRY(CreateTensorWithDataAsOrtValue(q->memory, q->kv_data[i], bytes, shape, 4, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &q->kv[i]));
    }
    if (!open_session(q, dir, "encoder.int4.onnx", threads, &q->enc, err, en)
        || !open_session(q, dir, "decoder_gqa.int4.onnx", threads, &q->dec, err, en)) goto bad;
    return q;
bad:
    qwen_close(q);
    return NULL;
}

void qwen_close(Qwen *q) {
    if (!q) return;
    if (q->dec) q->api->ReleaseSession(q->dec);
    if (q->enc) q->api->ReleaseSession(q->enc);
    for (int i = 0; i < KV; i++) { if (q->kv[i]) q->api->ReleaseValue(q->kv[i]); free(q->kv_data[i]); }
    if (q->memory) q->api->ReleaseMemoryInfo(q->memory);
    if (q->env) q->api->ReleaseEnv(q->env);
    if (q->embed) munmap((void *)q->embed, q->embed_size);
    if (q->tokens) munmap(q->tokens, q->tokens_size);
    free(q->rules);
    free(q);
}

/// Phổ log-mel kiểu Whisper, xếp [MELS][frames]. Cần free.
static float *features(const Qwen *q, const float *x, size_t n, size_t *frames) {
    size_t t = *frames = n / HOP;
    float *out = malloc(t * MELS * sizeof *out), top = -1e9f;
    if (!out) return NULL;
    for (size_t f = 0; f < t; f++) {
        float w[WIN], power[BINS];
        for (int i = 0; i < WIN; i++) {
            long at = (long)(f * HOP) + i - WIN / 2;        // soi gương ở hai đầu
            if (at < 0) at = -at;
            if (at >= (long)n) at = 2 * ((long)n - 1) - at;
            w[i] = x[at] * q->window[i];
        }
        for (int k = 0; k < BINS; k++) {
            float re = 0, im = 0;
            for (int i = 0, a = 0; i < WIN; i++) { re += w[i] * q->cosine[a]; im += w[i] * q->sine[a]; if ((a += k) >= WIN) a -= WIN; }
            power[k] = re * re + im * im;
        }
        for (int m = 0; m < MELS; m++) {
            float s = 0;
            for (int k = 0; k < BINS; k++) s += q->mel[m * BINS + k] * power[k];
            s = log10f(s > 1e-10f ? s : 1e-10f);
            if (s > top) top = s;
            out[(size_t)m * t + f] = s;
        }
    }
    for (size_t i = 0; i < t * MELS; i++) out[i] = ((out[i] > top - 8 ? out[i] : top - 8) + 4) / 4;
    return out;
}

/// Đưa n vector vào bộ giải mã, từ vị trí past. Trả về mã kế tiếp, -1 nếu lỗi.
static int64_t step(Qwen *q, float *vectors, int n, int past, char *err, size_t en) {
    const OrtApi *api = q->api;
    int64_t next = -1, one = 1, places[CAP], vs[] = {1, n, DIM}, ps[] = {1, n}, single[] = {1};
    int32_t last = past + n - 1, total = past + n;
    OrtValue *own[5] = {0}, *next_value = NULL, *outs[KV + 1] = {0};
    const OrtValue *ins[KV + 5];
    const char *in_names[KV + 5] = {"input_embeds", "position_ids", "num_logits_to_keep", "seqlens_k", "total_sequence_length"}, *out_names[KV + 1];
    for (int i = 0; i < n; i++) places[i] = past + i;
    TRY(CreateTensorWithDataAsOrtValue(q->memory, vectors, (size_t)n * DIM * 4, vs, 3, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &own[0]));
    TRY(CreateTensorWithDataAsOrtValue(q->memory, places, (size_t)n * 8, ps, 2, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64, &own[1]));
    TRY(CreateTensorWithDataAsOrtValue(q->memory, &one, 8, single, 1, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT64, &own[2]));
    TRY(CreateTensorWithDataAsOrtValue(q->memory, &last, 4, single, 1, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT32, &own[3]));
    TRY(CreateTensorWithDataAsOrtValue(q->memory, &total, 4, NULL, 0, ONNX_TENSOR_ELEMENT_DATA_TYPE_INT32, &own[4]));
    for (int i = 0; i < 5; i++) ins[i] = own[i];
    for (int i = 0; i < KV; i++) {      // đọc và ghi cùng một vùng nhớ, không phải chép lại mỗi chữ
        ins[5 + i] = outs[1 + i] = q->kv[i];
        in_names[5 + i] = q->kv_in[i];
        out_names[1 + i] = q->kv_out[i];
    }
    out_names[0] = "next_tokens";
    if (failed(api, api->Run(q->dec, NULL, in_names, ins, KV + 5, out_names, KV + 1, outs), err, en)) goto bad;
    next_value = outs[0];
    int64_t *data;
    TRY(GetTensorMutableData(next_value, (void **)&data));
    next = data[0];
bad:
    if (next_value) api->ReleaseValue(next_value);
    for (int i = 0; i < 5; i++) if (own[i]) api->ReleaseValue(own[i]);
    return next;
}

static bool looping(const int32_t *r, int n) {      // model lặp mãi một cụm: cụm dài tới 16 mã, lặp 3 lần
    for (int g = 1; g <= 16 && n >= 3 * g + 3; g++) {
        int i = 0;
        while (i < 2 * g + 3 && r[n - 1 - i] == r[n - 1 - i - g]) i++;
        if (i == 2 * g + 3) return true;
    }
    return false;
}

static void append(const Qwen *q, char *out, size_t cap, size_t *len, int32_t id) {
    for (uint32_t i = q->offsets[id]; i < q->offsets[id + 1]; i++) if (*len + 1 < cap) out[(*len)++] = q->bytes[i];
}

/// Nghe một đoạn tối đa 30 giây. 0 nếu xong, -1 nếu lỗi, -2 nếu bị lượt mới thay.
static int run_chunk(Qwen *q, long ticket, const float *pcm, size_t n, const char *hints, char *out, size_t cap, size_t *len, char *err, size_t en) {
    const OrtApi *api = q->api;
    int result = -1;
    size_t frames = 0, total = 0;
    OrtValue *in = NULL, *heard = NULL;
    OrtTensorTypeAndShapeInfo *info = NULL;
    float *vectors = NULL, *sound = NULL, *mel = features(q, pcm, n, &frames);
    if (!mel) { snprintf(err, en, "thiếu bộ nhớ"); goto bad; }
    int64_t shape[] = {1, MELS, (int64_t)frames};
    const char *in_name = "mel", *out_name = "audio_features";
    TRY(CreateTensorWithDataAsOrtValue(q->memory, mel, frames * MELS * 4, shape, 3, ONNX_TENSOR_ELEMENT_DATA_TYPE_FLOAT, &in));
    TRY(Run(q->enc, NULL, &in_name, (const OrtValue *const *)&in, 1, &out_name, 1, &heard));
    if (atomic_load(&newest) != ticket) { result = -2; goto bad; }
    TRY(GetTensorTypeAndShape(heard, &info));
    TRY(GetTensorShapeElementCount(info, &total));
    TRY(GetTensorMutableData(heard, (void **)&sound));
    int n_sound = (int)(total / DIM);

    int32_t head[MAX_HINT + 16];
    int h = 0, base = 0;
    head[h++] = IM_START; h += encode(q, "system\n", head + h, 4);
    h += encode(q, hints, head + h, MAX_HINT);
    head[h++] = IM_END; h += encode(q, "\n", head + h, 1);
    head[h++] = IM_START; h += encode(q, "user\n", head + h, 4);
    head[h++] = AUDIO_START;
    // Từ gợi ý giống câu trước thì phần đầu đã tính sẵn, chỉ tính từ chỗ khác
    while (base < h && base < q->n_prefix && head[base] == q->prefix[base]) base++;

    // Lượt đầu để model tự đoán tiếng; nó đoán tiếng lạ (không phải Việt, Anh) thì nghe lại, ép tiếng Việt.
    for (int forced = 0; forced < 2; forced++) {
        int32_t tail[24], r[MAX_OUT];
        int t = 0, m = 0, k = 0, text = forced ? 0 : -1;
        tail[t++] = AUDIO_END; tail[t++] = IM_END; t += encode(q, "\n", tail + t, 1);
        tail[t++] = IM_START; t += encode(q, "assistant\n", tail + t, 4);
        if (forced) { t += encode(q, "language Vietnamese", tail + t, 6); tail[t++] = ASR_TEXT; }
        int from = forced ? h : base, past = from, count = h - from + n_sound + t;
        if (past + count + 8 > CAP) { snprintf(err, en, "đoạn nói quá dài"); goto bad; }
        free(vectors);
        if (!(vectors = malloc((size_t)count * DIM * sizeof *vectors))) { snprintf(err, en, "thiếu bộ nhớ"); goto bad; }
        for (int i = from; i < h; i++) embed(q, head[i], vectors + (size_t)k++ * DIM);
        memcpy(vectors + (size_t)k * DIM, sound, (size_t)n_sound * DIM * sizeof *vectors);
        k += n_sound;
        for (int i = 0; i < t; i++) embed(q, tail[i], vectors + (size_t)k++ * DIM);
        q->n_prefix = 0;
        int64_t next = step(q, vectors, count, past, err, en);
        if (next < 0) goto bad;
        memcpy(q->prefix, head, (size_t)h * sizeof *head);
        q->n_prefix = h;
        past += count;
        while (next != IM_END && next != END_TEXT && next < VOCAB && m < MAX_OUT && past + 1 < CAP) {
            if (atomic_load(&newest) != ticket) { result = -2; goto bad; }
            r[m++] = (int32_t)next;
            if (next == ASR_TEXT && text < 0) text = m;
            if (looping(r, m)) break;
            embed(q, (int32_t)next, vectors);
            next = step(q, vectors, 1, past++, err, en);
            if (next < 0) goto bad;
        }
        if (!forced) {
            char tongue[80];
            size_t l = 0;
            for (int i = 0; i < (text < 0 ? m : text); i++) append(q, tongue, sizeof tongue, &l, r[i]);
            tongue[l] = 0;
            if (strstr(tongue, "language None")) break;                 // không có tiếng nói
            if (text < 0 || !(strstr(tongue, "Vietnamese") || strstr(tongue, "English"))) continue;
        }
        for (int i = text; i < m; i++) append(q, out, cap, len, r[i]);
        break;
    }
    result = 0;
bad:
    if (info) api->ReleaseTensorTypeAndShapeInfo(info);
    if (heard) api->ReleaseValue(heard);
    if (in) api->ReleaseValue(in);
    free(vectors); free(mel);
    return result;
}

/// Khi nghe không rõ, model có lúc đọc lại danh sách gợi ý: chữ ra có 3 mục liền nhau (cách bằng dấu phẩy) đều nằm trong danh sách.
static bool leaked(const char *text, const char *hints) {
    int run = 0;
    for (const char *s = text; *s; ) {
        while (*s == ' ' || *s == ',') s++;
        size_t n = strcspn(s, ","), m = n;
        while (m && (s[m - 1] == '.' || s[m - 1] == ' ')) m--;
        bool known = false;
        for (const char *h = hints; m && *h && !known; ) {
            while (*h == ' ' || *h == ',') h++;
            size_t k = strcspn(h, ",");
            known = k == m && !strncasecmp(h, s, m);
            h += k;
        }
        run = known ? run + 1 : 0;
        if (run >= 3) return true;
        s += n;
    }
    return false;
}

long qwen_run(Qwen *q, long ticket, const float *pcm, size_t count, const char *hints, char *out, size_t cap, char *err, size_t en) {
    size_t start = 0, len = 0;
    while (count - start >= RATE / 10) {
        size_t end = count - start > MAX_CHUNK ? start + MAX_CHUNK : count;
        if (end < count) {      // đoạn dài: cắt ở chỗ yên nhất trong 5 giây cuối
            double best = -1;
            for (size_t p = start + MAX_CHUNK - SEARCH, lim = end - QUIET; p < lim; p += QUIET) {
                double e = 0;
                for (int i = 0; i < QUIET; i++) e += (double)pcm[p + i] * pcm[p + i];
                if (best < 0 || e < best) { best = e; end = p; }
            }
        }
        if (len && len + 1 < cap) out[len++] = ' ';
        size_t before = len;
        int r = run_chunk(q, ticket, pcm + start, end - start, hints, out, cap, &len, err, en);
        out[len] = 0;
        if (!r && leaked(out + before, hints)) {
            len = before;
            r = run_chunk(q, ticket, pcm + start, end - start, "", out, cap, &len, err, en);
        }
        if (r) return r;
        start = end;
    }
    out[len] = 0;
    return (long)len;
}
