package com.docpdf.reader;

import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.util.Log;
import java.io.FileInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Bộ nghe tiếng Việt TinyASR của Telegram (github.com/dkaraush/tinyasr, GPL-3.0) chạy trong máy, không cần mạng.
 * Phần gốc ở src/main/cpp/tinyasr_jni.c. Thiếu thư viện hoặc file model thì available() là false và app dùng bộ nghe khác.
 */
class TinyASR {
    private static final String MODEL = "tinyasr-vi.tzf", VAD = "tinyasr-vad.onnx";
    private static final boolean LIB = loadLib();
    private final AssetManager assets;
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private final boolean available;
    private long models;

    private static native long open(ByteBuffer asr, ByteBuffer vad) throws IOException;
    private static native void free(long models);
    private static native byte[] run(long models, float[] pcm, byte[] hints) throws IOException;

    private static boolean loadLib() {
        try { System.loadLibrary("docpdf_tinyasr"); return true; }
        catch (UnsatisfiedLinkError e) { Log.w("DocPDF", "không có thư viện TinyASR"); return false; }
    }

    TinyASR(AssetManager assets) {
        this.assets = assets;
        boolean ok = false;
        if (LIB) try (AssetFileDescriptor fd = assets.openFd(MODEL)) { ok = fd.getLength() > 0; } catch (IOException ignored) { }
        available = ok;
    }

    boolean available() { return available; }

    /** Nạp sẵn để câu đầu tiên không phải chờ. */
    void warm() {
        if (available) queue.execute(() -> { try { load(); } catch (Exception e) { Log.e("DocPDF", "nạp TinyASR", e); } });
    }

    /** hints: tên file, thư mục, thuật ngữ. Bộ nghe nghiêng về các từ này khi âm gần giống. */
    void transcribe(byte[] pcm, String hints, ChunkFormer.Done done) {
        queue.execute(() -> {
            String text;
            try { text = listen(pcm, hints); }
            catch (Exception e) { Log.e("DocPDF", "TinyASR", e); done.result(null, String.valueOf(e.getMessage())); return; }
            done.result(text, null);
        });
    }

    void close() {
        queue.execute(() -> { if (models != 0) free(models); models = 0; });
        queue.shutdown();
    }

    private ByteBuffer map(String name) throws IOException {
        try (AssetFileDescriptor fd = assets.openFd(name); FileInputStream in = fd.createInputStream()) {
            return in.getChannel().map(FileChannel.MapMode.READ_ONLY, fd.getStartOffset(), fd.getLength());
        }
    }

    private void load() throws IOException {
        if (models == 0) models = open(map(MODEL), map(VAD));
    }

    private String listen(byte[] pcm, String hints) throws IOException, JSONException {
        load();
        int count = Math.min(pcm.length / 2, 16000 * 60);
        if (count < 4800) return "";                          // dưới 0,3 giây thì chưa có chữ nào
        float[] x = new float[count + 4800];                  // thêm 0,3 giây im lặng để không cụt chữ cuối
        ByteBuffer b = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < count; i++) x[i] = b.getShort(i * 2) / 32768f;
        String json = new String(run(models, x, (hints + "\0").getBytes(StandardCharsets.UTF_8)), StandardCharsets.UTF_8);
        StringBuilder text = new StringBuilder();
        for (String piece : json.split("\n")) {
            if (piece.isEmpty()) continue;
            JSONArray words = new JSONArray(piece);
            for (int i = 0; i < words.length(); i++) text.append(words.getJSONObject(i).getString("text")).append(' ');
        }
        return text.toString().trim();
    }
}
