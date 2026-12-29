package com.docpdf.reader;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;
import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.util.Log;
import java.io.BufferedReader;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Bộ nghe tiếng Việt ChunkFormer (khanhld/chunkformer-ctc-large-vie, CC BY-NC 4.0) chạy trong máy, không cần mạng.
 * chunkformer.onnx nhận PCM 16 kHz thang 16 bit, trả về mã chữ của từng khung 80 ms.
 * Không có file model trong assets thì available() là false và app dùng bộ nghe khác.
 */
class ChunkFormer {
    interface Done { void result(String text, String error); }

    private static final String MODEL = "chunkformer.onnx", VOCAB = "chunkformer-vocab.txt";
    private final AssetManager assets;
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private final Map<Long, String> vocab = new HashMap<>();
    private final boolean available;
    private OrtSession session;

    ChunkFormer(AssetManager assets) {
        this.assets = assets;
        boolean ok = false;
        try (AssetFileDescriptor fd = assets.openFd(MODEL)) { ok = fd.getLength() > 0; } catch (IOException ignored) { }
        available = ok;
    }

    boolean available() { return available; }

    /** Nạp sẵn để câu đầu tiên không phải chờ. */
    void warm() {
        if (available) queue.execute(() -> { try { load(); } catch (Exception e) { Log.e("DocPDF", "nạp ChunkFormer", e); } });
    }

    void transcribe(byte[] pcm, Done done) {
        queue.execute(() -> {
            try { done.result(run(pcm), null); }
            catch (Exception e) { Log.e("DocPDF", "ChunkFormer", e); done.result(null, String.valueOf(e.getMessage())); }
        });
    }

    void close() {
        queue.execute(() -> { try { if (session != null) session.close(); } catch (OrtException ignored) { } session = null; });
        queue.shutdown();
    }

    private void load() throws IOException, OrtException {
        if (session != null) return;
        if (vocab.isEmpty()) try (BufferedReader r = new BufferedReader(new InputStreamReader(assets.open(VOCAB), StandardCharsets.UTF_8))) {
            for (String line; (line = r.readLine()) != null; ) {   // mỗi dòng: "chữ mã"
                int cut = line.lastIndexOf(' ');
                if (cut > 0) vocab.put(Long.parseLong(line.substring(cut + 1).trim()), line.substring(0, cut));
            }
        }
        try (AssetFileDescriptor fd = assets.openFd(MODEL); FileInputStream in = fd.createInputStream();
             OrtSession.SessionOptions o = new OrtSession.SessionOptions()) {
            ByteBuffer model = in.getChannel().map(FileChannel.MapMode.READ_ONLY, fd.getStartOffset(), fd.getLength());
            o.setIntraOpNumThreads(4);
            session = OrtEnvironment.getEnvironment().createSession(model, o);
        }
    }

    private String run(byte[] pcm) throws IOException, OrtException {
        load();
        int count = Math.min(pcm.length / 2, 16000 * 60);
        if (count < 4800) return "";                          // dưới 0,3 giây thì chưa có chữ nào
        float[] x = new float[count + 4800];                  // thêm 0,3 giây im lặng để không cụt chữ cuối
        ByteBuffer b = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);
        for (int i = 0; i < count; i++) x[i] = b.getShort(i * 2);
        long[] ids;
        try (OnnxTensor in = OnnxTensor.createTensor(OrtEnvironment.getEnvironment(), FloatBuffer.wrap(x), new long[] {x.length});
             OrtSession.Result out = session.run(Map.of("pcm", in))) {
            ids = (long[]) out.get(0).getValue();
        }
        // CTC: gộp mã lặp liền nhau, bỏ mã 0 (khung không có chữ)
        StringBuilder text = new StringBuilder();
        long last = 0;
        for (long id : ids) {
            String w = vocab.get(id);
            if (id != last && id != 0 && w != null && !w.startsWith("<")) text.append(w);
            last = id;
        }
        return text.toString().replace('\u2581', ' ').trim();
    }
}
