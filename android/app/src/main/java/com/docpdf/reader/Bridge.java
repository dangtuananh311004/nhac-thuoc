package com.docpdf.reader;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Các hàm trang web gọi được qua window.DocPDFAndroid (xem assets/web/android.js). Chạy ở luồng phụ. */
class Bridge {
    private final MainActivity app;
    private final WebView web;
    private final ChunkFormer ear;
    private final TinyASR tiny;

    Bridge(MainActivity app, WebView web) {
        this.app = app;
        this.web = web;
        ear = new ChunkFormer(app.getAssets());
        tiny = new TinyASR(app.getAssets());
        // chỉ nạp sẵn bộ nghe mặc định; ChunkFormer nặng hơn nhiều nên chỉ nạp khi người dùng chọn
        // đợi app mở xong và vẽ xong màn đầu rồi mới nạp, để lúc mở app không bị khựng
        web.postDelayed(() -> { if (!app.isDestroyed()) { if (tiny.available()) tiny.warm(); else ear.warm(); } }, 6000);
        clean(new File(app.getCacheDir(), "gui"));
    }

    void close() {
        ear.close();
        tiny.close();
        if (speech != null) speech.destroy();
        speech = null;
    }

    private void js(String fn, int id, String... args) {
        String code = "window." + fn + "&&" + fn + "(" + id + (args.length > 0 ? "," + String.join(",", args) : "") + ")";
        app.runOnUiThread(() -> { if (!app.isDestroyed()) web.evaluateJavascript(code, null); });
    }

    // ---------------------------------------------------------------- lưu và chia sẻ file

    private static class Outgoing { File file; OutputStream out; String type; }
    private final Map<String, Outgoing> files = new ConcurrentHashMap<>();

    @JavascriptInterface
    public String fileBegin(String name, String type) {
        try {
            String id = UUID.randomUUID().toString();
            File dir = new File(app.getCacheDir(), "gui/" + id);
            Files.createDirectories(dir.toPath());
            Outgoing o = new Outgoing();
            String safe = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
            o.file = new File(dir, safe.length() > 120 ? safe.substring(safe.length() - 120) : safe);
            o.type = type;
            o.out = new FileOutputStream(o.file);
            files.put(id, o);
            return id;
        } catch (IOException e) {
            Log.e("DocPDF", "fileBegin", e);
            return "";
        }
    }

    @JavascriptInterface
    public boolean fileAppend(String id, String b64) {
        Outgoing o = files.get(id);
        if (o == null) return false;
        try {
            o.out.write(Base64.decode(b64, Base64.DEFAULT));
            return true;
        } catch (IOException e) {
            Log.e("DocPDF", "fileAppend", e);
            files.remove(id);
            return false;
        }
    }

    /** how: "save" lưu vào Tải về, "share" mở bảng chia sẻ của Android. */
    @JavascriptInterface
    public boolean fileEnd(String id, String how) {
        Outgoing o = files.remove(id);
        if (o == null) return false;
        try {
            o.out.close();
            if ("save".equals(how)) saveToDownloads(o);
            else share(o);
            return true;
        } catch (IOException e) {
            Log.e("DocPDF", "fileEnd", e);
            return false;
        }
    }

    private void saveToDownloads(Outgoing o) throws IOException {
        ContentResolver cr = app.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.Downloads.DISPLAY_NAME, o.file.getName());
        v.put(MediaStore.Downloads.MIME_TYPE, o.type);
        v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        v.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri to = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (to == null) throw new IOException("MediaStore không nhận file");
        try (OutputStream out = cr.openOutputStream(to)) {
            Files.copy(o.file.toPath(), out);
        } catch (IOException e) {
            cr.delete(to, null, null);
            throw e;
        }
        v.clear();
        v.put(MediaStore.Downloads.IS_PENDING, 0);
        cr.update(to, v, null, null);
        clean(o.file.getParentFile());
    }

    private void share(Outgoing o) {
        Uri u = FileProvider.getUriForFile(app, "com.docpdf.reader.files", o.file);
        Intent i = new Intent(Intent.ACTION_SEND).setType(o.type).putExtra(Intent.EXTRA_STREAM, u)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.setClipData(android.content.ClipData.newRawUri(o.file.getName(), u));
        app.runOnUiThread(() -> app.start(Intent.createChooser(i, o.file.getName()), "Máy không có app để chia sẻ"));
    }

    private static void clean(File f) {
        File[] in = f.listFiles();
        if (in != null) for (File x : in) clean(x);
        f.delete();
    }

    // ---------------------------------------------------------------- bộ nghe trong máy: TinyASR và ChunkFormer

    @JavascriptInterface
    public boolean hasChunkFormer() { return ear.available(); }

    @JavascriptInterface
    public void transcribe(int id, String b64) {
        ear.transcribe(Base64.decode(b64, Base64.DEFAULT), (text, error) -> heard(id, text, error));
    }

    @JavascriptInterface
    public boolean hasTinyASR() { return tiny.available(); }

    @JavascriptInterface
    public void transcribeTiny(int id, String b64, String hints) {
        tiny.transcribe(Base64.decode(b64, Base64.DEFAULT), hints, (text, error) -> heard(id, text, error));
    }

    private void heard(int id, String text, String error) {
        try {
            js("__chunkformer", id, new JSONObject().put(error == null ? "text" : "error", error == null ? text : error).toString());
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    // ---------------------------------------------------------------- bộ nhận giọng nói của Android

    private SpeechRecognizer speech;
    private int speechId;

    @JavascriptInterface
    public boolean hasSpeech() { return SpeechRecognizer.isRecognitionAvailable(app); }

    @JavascriptInterface
    public void speechStart(int id, String lang) {
        app.runOnUiThread(() -> app.withMic(() -> {
            if (speech != null) speech.destroy();
            if (speechId != 0) js("__nativeSpeech", speechId, "'end'");
            speechId = id;
            if (!app.hasMic()) { speechFail(id, "not-allowed"); return; }
            speech = SpeechRecognizer.createSpeechRecognizer(app);
            speech.setRecognitionListener(new Listener(id));
            speech.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5));
        }));
    }

    @JavascriptInterface
    public void speechStop(int id, boolean cancel) {
        app.runOnUiThread(() -> {
            if (id != speechId || speech == null) return;
            if (cancel) { speech.cancel(); speechFail(id, "aborted"); } else speech.stopListening();
        });
    }

    private void speechFail(int id, String why) {
        js("__nativeSpeech", id, "'error'", "{error:'" + why + "'}");
        speechDone(id);
    }

    private void speechDone(int id) {
        js("__nativeSpeech", id, "'end'");
        if (speechId == id) speechId = 0;
    }

    private class Listener implements RecognitionListener {
        private final int id;
        Listener(int id) { this.id = id; }

        private void send(Bundle b, boolean last) {
            List<String> alts = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (alts == null) alts = new ArrayList<>();
            js("__nativeSpeech", id, "'result'", "{final:" + last + ",alts:" + new JSONArray(alts) + "}");
        }

        @Override public void onReadyForSpeech(Bundle b) { js("__nativeSpeech", id, "'start'"); js("__nativeSpeech", id, "'audiostart'"); }
        @Override public void onBeginningOfSpeech() { js("__nativeSpeech", id, "'speechstart'"); }
        @Override public void onPartialResults(Bundle b) { send(b, false); }
        @Override public void onResults(Bundle b) { send(b, true); speechDone(id); }
        @Override public void onError(int code) {
            speechFail(id, switch (code) {
                case SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech";
                case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "not-allowed";
                case SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "audio-capture";
                case SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT, SpeechRecognizer.ERROR_SERVER -> "network";
                default -> "Android " + code;
            });
        }
        @Override public void onRmsChanged(float v) {}
        @Override public void onBufferReceived(byte[] b) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int t, Bundle b) {}
    }
}
