package com.docpdf.reader;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.view.Display;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Map;
import org.json.JSONObject;

/**
 * Vỏ Android của app Đọc PDF. Giao diện và mọi chức năng nằm trong assets/web/index.html;
 * lớp này chỉ mở trang đó và lo phần trang web không tự làm được.
 */
public class MainActivity extends Activity {
    /** Trang nằm trong APK nhưng chạy dưới địa chỉ này: Google chỉ chấp nhận đăng nhập trả về đúng địa chỉ đã đăng ký. */
    private static final String HOST = "dangtuananh311004.github.io";
    private static final String PATH = "/nhac-thuoc/pdf-reader/";
    private static final String HOME = "https://" + HOST + PATH;

    private static final int PICK_FILES = 1, ASK_MIC = 2, ASK_MIC_SPEECH = 3;
    private static final Map<String, String> MIME = Map.ofEntries(
            Map.entry("html", "text/html"), Map.entry("js", "text/javascript"), Map.entry("mjs", "text/javascript"),
            Map.entry("css", "text/css"), Map.entry("svg", "image/svg+xml"), Map.entry("png", "image/png"),
            Map.entry("wasm", "application/wasm"), Map.entry("woff2", "font/woff2"));

    private WebView web;
    private Bridge bridge;
    private ValueCallback<Uri[]> picking;
    private PermissionRequest micRequest;
    private Runnable afterMic;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#05060F"));
        // Android 15 vẽ app tràn ra sau thanh trạng thái: chừa chỗ cho giờ/pin, thanh điều hướng và bàn phím
        root.setOnApplyWindowInsetsListener((v, in) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(root);
        useFastestDisplay();
        openWeb(root);
        checkWebView();
        String back = oauthFragment(getIntent());
        web.loadUrl(back == null ? HOME : HOME + "#" + back);
    }

    /** Trang cần WebView tương đối mới. Máy cũ chưa cập nhật thì trang hiện trống, nên báo rõ cách sửa. */
    private void checkWebView() {
        PackageInfo p = WebView.getCurrentWebViewPackage();
        int major = 0;
        try { major = Integer.parseInt(p.versionName.split("\\.")[0]); } catch (RuntimeException ignored) { }
        if (major == 0 || major >= 120) return;
        String pkg = p.packageName;
        new AlertDialog.Builder(this)
                .setTitle("Cần cập nhật WebView")
                .setMessage("Android System WebView trên máy là bản " + major + ", quá cũ để chạy app. Hãy cập nhật trong CH Play rồi mở lại app.")
                .setPositiveButton("Mở CH Play", (d, w) -> start(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + pkg)), "Máy không có CH Play"))
                .setNegativeButton("Để sau", null).show();
    }

    private void openWeb(ViewGroup root) {
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#05060F"));
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setTextZoom(100);
        bridge = new Bridge(this, web);
        web.addJavascriptInterface(bridge, "DocPDFAndroid");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);   // trang tự lo phần chạm mép
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
    }

    /** Nhiều máy 90/120 Hz giữ app ở 60 Hz nếu app không xin. Chọn tần số cao nhất ở đúng độ phân giải đang dùng. */
    private void useFastestDisplay() {
        Display d = getWindowManager().getDefaultDisplay();
        Display.Mode now = d.getMode(), best = now;
        for (Display.Mode m : d.getSupportedModes())
            if (m.getPhysicalWidth() == now.getPhysicalWidth() && m.getPhysicalHeight() == now.getPhysicalHeight() && m.getRefreshRate() > best.getRefreshRate() + 0.5f) best = m;
        if (best == now) return;
        WindowManager.LayoutParams p = getWindow().getAttributes();
        p.preferredDisplayModeId = best.getModeId();
        getWindow().setAttributes(p);
    }

    // ---------------------------------------------------------------- đăng nhập Google

    /**
     * Google chặn đăng nhập trong WebView, nên mở bằng trình duyệt của máy.
     * state thêm "app-" để trang web biết phải chuyển kết quả về docpdf://oauth.
     */
    private void signIn(Uri url) {
        String state = url.getQueryParameter("state");
        if (state == null) state = "";
        if ("none".equals(url.getQueryParameter("prompt"))) {
            // phiên hết hạn: không tự bật trình duyệt, để trang hiện "Đăng nhập lại"
            returnToPage("error=login_required&state=" + Uri.encode(state));
            return;
        }
        Uri.Builder b = url.buildUpon().clearQuery();
        for (String k : url.getQueryParameterNames())
            b.appendQueryParameter(k, k.equals("state") ? "app-" + state : url.getQueryParameter(k));
        Intent i = new Intent(Intent.ACTION_VIEW, b.build());
        Bundle tab = new Bundle();
        tab.putBinder("android.support.customtabs.extra.SESSION", null);   // mở dạng Custom Tab, không rời khỏi app
        i.putExtras(tab);
        start(i, "Máy chưa có trình duyệt để đăng nhập Google");
    }

    private static String oauthFragment(Intent i) {
        Uri u = i == null ? null : i.getData();
        if (u == null || !"docpdf".equals(u.getScheme()) || u.getEncodedFragment() == null) return null;
        i.setData(null);
        return u.getEncodedFragment().replace("state=app-", "state=");
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String back = oauthFragment(i);
        if (back != null) returnToPage(back);
    }

    /** Trang tự so state với lần đăng nhập nó đã gọi, kết quả lạ sẽ bị bỏ. */
    private void returnToPage(String fragment) {
        web.evaluateJavascript("history.replaceState(null,'',location.pathname+location.search+'#'+" + JSONObject.quote(fragment) + ");location.reload()", null);
    }

    // ---------------------------------------------------------------- WebView

    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (!HOST.equals(u.getHost()) || u.getPath() == null || !u.getPath().startsWith(PATH)) return null;
            String name = u.getPath().substring(PATH.length());
            if (name.isEmpty()) name = "index.html";
            String ext = name.substring(name.lastIndexOf('.') + 1);
            String mime = MIME.getOrDefault(ext, "application/octet-stream");
            boolean text = mime.startsWith("text/") || ext.equals("svg");
            try {
                WebResourceResponse res = new WebResourceResponse(mime, text ? "utf-8" : null, getAssets().open("web/" + name));
                res.setResponseHeaders(Map.of("Cache-Control", "no-cache"));   // cài bản mới là thấy ngay
                return res;
            } catch (IOException e) {
                return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", Map.of(), new ByteArrayInputStream(new byte[0]));
            }
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
            Uri u = r.getUrl();
            if (HOST.equals(u.getHost()) || "blob".equals(u.getScheme()) || "about".equals(u.getScheme())) return false;
            if (!r.isForMainFrame()) return true;
            if ("accounts.google.com".equals(u.getHost())) signIn(u);
            else if ("https".equals(u.getScheme()) || "http".equals(u.getScheme()) || "mailto".equals(u.getScheme()))
                start(new Intent(Intent.ACTION_VIEW, u), "Máy không có app để mở link này");
            return true;
        }

        @Override
        public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
            // máy thiếu bộ nhớ và tắt trang: mở lại app thay vì văng
            recreate();
            return true;
        }
    }

    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
            if (picking != null) picking.onReceiveValue(null);
            picking = done;
            boolean pdf = String.join(",", p.getAcceptTypes()).contains("pdf");
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(pdf ? "application/pdf" : "*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(i, PICK_FILES);
            } catch (ActivityNotFoundException e) {
                picking = null;
                return false;
            }
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest r) {
            boolean mic = r.getResources().length == 1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r.getResources()[0]);
            if (!mic || !HOST.equals(r.getOrigin().getHost())) { r.deny(); return; }
            if (hasMic()) { r.grant(r.getResources()); return; }
            if (micRequest != null) micRequest.deny();
            micRequest = r;
            requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, ASK_MIC);
        }
    }

    // ---------------------------------------------------------------- quyền micro, chọn file, nút Back

    boolean hasMic() { return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED; }

    void withMic(Runnable then) {
        if (hasMic()) { then.run(); return; }
        afterMic = then;
        requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, ASK_MIC_SPEECH);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (code == ASK_MIC && micRequest != null) {
            if (hasMic()) micRequest.grant(micRequest.getResources()); else micRequest.deny();
            micRequest = null;
        } else if (code == ASK_MIC_SPEECH && afterMic != null) {
            Runnable r = afterMic;
            afterMic = null;
            r.run();
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK_FILES || picking == null) return;
        Uri[] out = null;
        if (result == RESULT_OK && data != null) {
            ClipData many = data.getClipData();
            if (many != null) {
                out = new Uri[many.getItemCount()];
                for (int i = 0; i < out.length; i++) out[i] = many.getItemAt(i).getUri();
            } else if (data.getData() != null) out = new Uri[] {data.getData()};
        }
        picking.onReceiveValue(out);
        picking = null;
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("!!(window.__docpdfBack&&__docpdfBack())", done -> { if (!"true".equals(done)) moveTaskToBack(true); });
    }

    void start(Intent i, String fail) {
        try { startActivity(i); } catch (ActivityNotFoundException e) { Toast.makeText(this, fail, Toast.LENGTH_LONG).show(); }
    }

    @Override
    protected void onDestroy() {
        bridge.close();
        ((ViewGroup) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
    }
}
