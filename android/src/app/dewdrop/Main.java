package app.dewdrop;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.Collections;
import java.util.Locale;
import java.util.Set;

/**
 * Shows the web app from the files inside this APK. Its page can reach Google's Gemini and
 * nothing else. It has the microphone only while the page records.
 */
public class Main extends Activity {
    private static final String HOST = "appassets.androidplatform.net"; // reserved by Google for this
    private static final String HOME = "https://" + HOST + "/index.html";
    private static final String GEMINI = "generativelanguage.googleapis.com";
    /** The only pages it may open, each in its own app or in the browser. */
    private static final Set<String> PAGES = Set.of("chatgpt.com", "claude.ai", "gemini.google.com", "www.perplexity.ai",
            "perplexity.ai", "copilot.microsoft.com", "chat.deepseek.com", "aistudio.google.com");

    private WebView web;
    private PermissionRequest waiting;
    private float density;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        density = getResources().getDisplayMetrics().density;
        // Only the test build, which is never published, can be looked into.
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        web.setBackgroundColor(getColor(android.R.color.transparent));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "DewdropApp");
        web.setWebViewClient(new Files());
        web.setWebChromeClient(new Microphone());
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            web.setOnApplyWindowInsetsListener((view, insets) -> { fit(insets); return WindowInsets.CONSUMED; });
        }
        web.loadUrl(address(getIntent()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (textOf(intent) != null) web.loadUrl(address(intent));
    }

    /** Text that was selected in, or shared from, another app. */
    private static String textOf(Intent intent) {
        CharSequence text = intent.getCharSequenceExtra(Intent.ACTION_PROCESS_TEXT.equals(intent.getAction()) ? Intent.EXTRA_PROCESS_TEXT : Intent.EXTRA_TEXT);
        if (text == null || text.length() == 0) return null;
        return text.subSequence(0, Math.min(text.length(), 20_000)).toString();
    }

    private static String address(Intent intent) {
        String text = textOf(intent);
        return text == null ? HOME : HOME + "?text=" + Uri.encode(text);
    }

    private String safe = "";

    /** The picture reaches behind the clock and the buttons below; words and buttons do not. */
    private void fit(WindowInsets insets) {
        Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        int keyboard = insets.getInsets(WindowInsets.Type.ime()).bottom;
        web.setPadding(0, 0, 0, 0);
        View parent = (View) web.getParent();
        parent.setPadding(bars.left, 0, bars.right, keyboard);
        safe = String.format(Locale.ROOT, "document.documentElement.style.setProperty('--above','%.1fpx');document.documentElement.style.setProperty('--below','%.1fpx')",
                bars.top / density, keyboard > 0 ? 0f : bars.bottom / density);
        web.evaluateJavascript(safe, null);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.dewdropBack ? window.dewdropBack() : false", used -> {
            if (!"true".equals(used)) finish();
        });
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private class Files extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (GEMINI.equals(url.getHost()) && "https".equals(url.getScheme())) return null; // the internet
            if (!HOST.equals(url.getHost())) return nothing(403);
            String path = url.getPath() == null ? "" : url.getPath().substring(1);
            if (path.contains("..")) return nothing(404);
            try {
                String kind = path.endsWith(".html") ? "text/html" : path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css"
                        : path.endsWith(".png") ? "image/png" : path.endsWith(".woff2") ? "font/woff2" : "text/plain";
                return new WebResourceResponse(kind, kind.startsWith("text") ? "utf-8" : null, getAssets().open(path));
            } catch (IOException e) {
                return nothing(404);
            }
        }

        private WebResourceResponse nothing(int code) {
            return new WebResourceResponse("text/plain", "utf-8", code, "No", Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (HOST.equals(request.getUrl().getHost())) return false;
            show(request.getUrl().toString());
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            if (!safe.isEmpty()) view.evaluateJavascript(safe, null);
        }
    }

    private class Microphone extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            boolean sound = request.getResources().length == 1 && PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(request.getResources()[0]);
            if (!sound || !HOST.equals(request.getOrigin().getHost())) {
                request.deny();
            } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                request.grant(request.getResources());
            } else {
                waiting = request;
                requestPermissions(new String[] {Manifest.permission.RECORD_AUDIO}, 1);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        if (waiting == null) return;
        if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) waiting.grant(waiting.getResources());
        else waiting.deny();
        waiting = null;
    }

    private void show(String address) {
        Uri url = Uri.parse(address);
        if (!"https".equals(url.getScheme()) || !PAGES.contains(url.getHost())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException e) {
            // No browser. The prompt is on the clipboard.
        }
    }

    /** What the page can ask for. */
    private class Bridge {
        /** True if the text came from a box in another app that can take the better one. */
        @JavascriptInterface
        public boolean canReplace() {
            Intent intent = getIntent();
            return Intent.ACTION_PROCESS_TEXT.equals(intent.getAction()) && !intent.getBooleanExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, false);
        }

        @JavascriptInterface
        public void replace(String text) {
            runOnUiThread(() -> {
                setResult(RESULT_OK, new Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, text));
                finish();
            });
        }

        @JavascriptInterface
        public void copy(String text) {
            runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Prompt", text)));
        }

        @JavascriptInterface
        public void open(String address) {
            runOnUiThread(() -> show(address));
        }

        /** Light or dark clock and buttons, to suit the theme. */
        @JavascriptInterface
        public void dark(boolean dark) {
            runOnUiThread(() -> {
                int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                View root = getWindow().getDecorView();
                root.setSystemUiVisibility(dark ? root.getSystemUiVisibility() & ~light : root.getSystemUiVisibility() | light);
            });
        }
    }
}
