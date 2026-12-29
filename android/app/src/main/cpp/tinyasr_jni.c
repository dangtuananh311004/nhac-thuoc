/* Cầu nối Java ↔ TinyASR (xem TinyASR.java). lay-tinyasr.sh biên dịch file này thành libdocpdf_tinyasr.so. */
#include <jni.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "tinyasr.h"

static jlong fail(JNIEnv *env, const char *why) {
    (*env)->ThrowNew(env, (*env)->FindClass(env, "java/io/IOException"), why);
    return 0;
}

/* Số nhân nhanh của máy, để bộ nghe không phải chờ nhân chậm. */
static int big_cores(void) {
    int cap[64], n = 0, max = 0, big = 0;
    for (; n < 64; n++) {
        char path[80];
        snprintf(path, sizeof path, "/sys/devices/system/cpu/cpu%d/cpu_capacity", n);
        FILE *f = fopen(path, "r");
        if (!f) break;
        if (fscanf(f, "%d", &cap[n]) != 1) cap[n] = 0;
        fclose(f);
        if (cap[n] > max) max = cap[n];
    }
    for (int i = 0; i < n; i++) if (max > 0 && cap[i] * 10 >= max * 9) big++;
    return big < 1 ? 2 : big > 4 ? 4 : big;
}

/* asr, vad: ByteBuffer trỏ thẳng vào file model trong APK */
JNIEXPORT jlong JNICALL Java_com_docpdf_reader_TinyASR_open(JNIEnv *env, jclass c, jobject asr, jobject vad) {
    char why[400] = "";
    void *a = (*env)->GetDirectBufferAddress(env, asr), *v = (*env)->GetDirectBufferAddress(env, vad);
    if (!a || !v) return fail(env, "không đọc được file model");
    tinyasr_models *m = tinyasr_load(a, (size_t)(*env)->GetDirectBufferCapacity(env, asr),
                                     v, (size_t)(*env)->GetDirectBufferCapacity(env, vad), why, sizeof why);
    if (!m) return fail(env, why);
    tinyasr_set_threads(m, (uint32_t)big_cores());
    return (jlong)(intptr_t)m;
}

JNIEXPORT void JNICALL Java_com_docpdf_reader_TinyASR_free(JNIEnv *env, jclass c, jlong m) {
    tinyasr_free((tinyasr_models *)(intptr_t)m);
}

/* Trả về các mảng JSON [{"text":…}] nối nhau bằng xuống dòng, mã UTF-8. hints: UTF-8, kết thúc bằng byte 0. */
JNIEXPORT jbyteArray JNICALL Java_com_docpdf_reader_TinyASR_run(JNIEnv *env, jclass c, jlong m, jfloatArray pcm, jbyteArray hints) {
    char why[400] = "";
    tinyasr_file *f = tinyasr_file_new((tinyasr_models *)(intptr_t)m, "vi", 0, why, sizeof why);
    if (!f) { fail(env, why); return NULL; }
    jbyte *h = (*env)->GetByteArrayElements(env, hints, NULL);
    if (h && *h) tinyasr_file_set_context(f, NULL, (const char *)h, NULL, 0);
    if (h) (*env)->ReleaseByteArrayElements(env, hints, h, JNI_ABORT);
    jsize n = (*env)->GetArrayLength(env, pcm);
    jfloat *x = (*env)->GetFloatArrayElements(env, pcm, NULL);
    if (!x) { tinyasr_file_free(f); return NULL; }
    tinyasr_file_push(f, x, (size_t)n);
    (*env)->ReleaseFloatArrayElements(env, pcm, x, JNI_ABORT);
    tinyasr_file_finish(f);
    char *out = NULL;
    size_t len = 0;
    for (const char *piece; (piece = tinyasr_file_next(f));) {
        size_t k = strlen(piece);
        char *more = realloc(out, len + k + 1);
        if (!more) break;
        out = more;
        memcpy(out + len, piece, k);
        out[len + k] = '\n';
        len += k + 1;
    }
    tinyasr_file_free(f);
    jbyteArray r = (*env)->NewByteArray(env, (jsize)len);
    if (r && len) (*env)->SetByteArrayRegion(env, r, 0, (jsize)len, (const jbyte *)out);
    free(out);
    return r;
}
