const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const PROJECT_ROOT = __dirname;
const VERSION_FILE = path.join(PROJECT_ROOT, 'public', 'version.json');
let APP_VERSION_CODE = 1;
let APP_VERSION_NAME = '1.0.0';
try {
  const vData = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8'));
  if (vData && vData.android) {
    if (Number.isInteger(vData.android.versionCode)) APP_VERSION_CODE = vData.android.versionCode;
    if (vData.android.versionName) APP_VERSION_NAME = String(vData.android.versionName);
  }
} catch (e) {}

const DEFAULT_SERVER_URL = process.env.AURABEAT_VERCEL_URL || 'https://rythm-music-app.vercel.app';

const BUILD_DIR = path.join(PROJECT_ROOT, 'android-build');
const SDK_DIR = 'C:\\Users\\Devod\\AppData\\Local\\Android\\Sdk';
const BUILD_TOOLS = path.join(SDK_DIR, 'build-tools', '36.1.0');
const PLATFORM_JAR = path.join(SDK_DIR, 'platforms', 'android-35', 'android.jar');
const JDK_BIN = 'C:\\Program Files\\Java\\jdk-11\\bin';
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

const AAPT2 = path.join(BUILD_TOOLS, 'aapt2.exe');
const D8 = path.join(BUILD_TOOLS, 'd8.bat');
const ZIPALIGN = path.join(BUILD_TOOLS, 'zipalign.exe');
const APKSIGNER = path.join(BUILD_TOOLS, 'apksigner.bat');
const JAVAC = path.join(JDK_BIN, 'javac.exe');
const KEYTOOL = path.join(JDK_BIN, 'keytool.exe');
const JAR = path.join(JDK_BIN, 'jar.exe');

console.log(`🥁 Memulai Pembuatan APK Android AuraBeat v${APP_VERSION_NAME} (code ${APP_VERSION_CODE})...`);

if (fs.existsSync(BUILD_DIR)) {
  fs.rmSync(BUILD_DIR, { recursive: true, force: true });
}
fs.mkdirSync(DIST_DIR, { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'res', 'values'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'res', 'layout'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'res', 'mipmap-xxhdpi'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'src', 'com', 'aurabeat', 'rhythmgame'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'bin'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'gen'), { recursive: true });
fs.mkdirSync(path.join(BUILD_DIR, 'assets', 'www'), { recursive: true });

function copyAssetDir(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) copyAssetDir(srcPath, dstPath);
    else fs.copyFileSync(srcPath, dstPath);
  }
}

// 1. Copy app icon + bundled web assets (exclude public/download to avoid embedding APK inside itself)
const iconSrc = path.join(PROJECT_ROOT, 'public', 'icons', 'icon.png');
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(BUILD_DIR, 'res', 'mipmap-xxhdpi', 'ic_launcher.png'));
}

const publicDir = path.join(PROJECT_ROOT, 'public');
const wwwDir = path.join(BUILD_DIR, 'assets', 'www');
for (const fileName of ['index.html', 'version.json']) {
  const fSrc = path.join(publicDir, fileName);
  if (fs.existsSync(fSrc)) fs.copyFileSync(fSrc, path.join(wwwDir, fileName));
}
for (const dirName of ['css', 'js', 'icons']) {
  copyAssetDir(path.join(publicDir, dirName), path.join(wwwDir, dirName));
}

// 2. strings.xml
fs.writeFileSync(path.join(BUILD_DIR, 'res', 'values', 'strings.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">AuraBeat</string>
</resources>
`);

// 3. styles.xml
fs.writeFileSync(path.join(BUILD_DIR, 'res', 'values', 'styles.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="android:Theme.Material.NoActionBar.Fullscreen">
        <item name="android:windowBackground">#080714</item>
        <item name="android:statusBarColor">#080714</item>
        <item name="android:navigationBarColor">#080714</item>
    </style>
</resources>
`);

// 4. activity_main.xml
fs.writeFileSync(path.join(BUILD_DIR, 'res', 'layout', 'activity_main.xml'), `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="#080714">

    <WebView
        android:id="@+id/webview"
        android:layout_width="match_parent"
        android:layout_height="match_parent" />
</FrameLayout>
`);

// 5. AndroidManifest.xml (Landscape Immersive + Auto-Update Install Permission)
fs.writeFileSync(path.join(BUILD_DIR, 'AndroidManifest.xml'), `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.aurabeat.rhythmgame"
    android:versionCode="${APP_VERSION_CODE}"
    android:versionName="${APP_VERSION_NAME}">

    <uses-sdk
        android:minSdkVersion="24"
        android:targetSdkVersion="35" />

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />

    <application
        android:label="@string/app_name"
        android:icon="@mipmap/ic_launcher"
        android:theme="@style/AppTheme"
        android:usesCleartextTraffic="true"
        android:hardwareAccelerated="true">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop"
            android:screenOrientation="sensorLandscape"
            android:configChanges="orientation|screenSize|keyboardHidden">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`);

// 6. AuraBeatBridge.java
fs.writeFileSync(path.join(BUILD_DIR, 'src', 'com', 'aurabeat', 'rhythmgame', 'AuraBeatBridge.java'), `package com.aurabeat.rhythmgame;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.webkit.JavascriptInterface;

public class AuraBeatBridge {
    private final MainActivity activity;

    public AuraBeatBridge(MainActivity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public boolean isAndroid() {
        return true;
    }

    @JavascriptInterface
    public String getAppVersion() {
        return "${APP_VERSION_NAME}";
    }

    @JavascriptInterface
    public int getVersionCode() {
        return ${APP_VERSION_CODE};
    }

    @JavascriptInterface
    public boolean hasNativeAutoUpdater() {
        return true;
    }

    @JavascriptInterface
    public void checkNativeUpdate() {
        activity.checkNativeUpdate(true);
    }

    @JavascriptInterface
    public String getServerUrl() {
        return activity.getSavedServerUrl();
    }

    @JavascriptInterface
    public void setServerUrl(String url) {
        activity.updateServerUrl(url);
    }

    @JavascriptInterface
    public void downloadAndInstallUpdate(String apkUrl) {
        activity.downloadAndInstallUpdate(apkUrl);
    }

    @JavascriptInterface
    public void openExternalBrowser(String url) {
        activity.openExternalBrowser(url);
    }

    @JavascriptInterface
    public void setMotionSensorsActive(boolean active) {
        activity.setMotionSensorsActive(active);
    }

    @JavascriptInterface
    public String getMotionSnapshot() {
        return activity.getMotionSnapshotJson();
    }

    @JavascriptInterface
    public void vibrate(int ms) {
        try {
            Vibrator v = (Vibrator) activity.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            long dur = Math.max(5, Math.min(200, ms));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(dur);
            }
        } catch (Throwable ignore) {}
    }
}
`);

// 7. MainActivity.java
fs.writeFileSync(path.join(BUILD_DIR, 'src', 'com', 'aurabeat', 'rhythmgame', 'MainActivity.java'), `package com.aurabeat.rhythmgame;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

public class MainActivity extends Activity implements SensorEventListener {
    private static final String PREFS_NAME = "aurabeat_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String DEFAULT_URL = "${DEFAULT_SERVER_URL}";
    private static final int LOCAL_VERSION_CODE = ${APP_VERSION_CODE};
    private static final String LOCAL_VERSION_NAME = "${APP_VERSION_NAME}";
    private static final String GITHUB_VERSION_URL = "https://raw.githubusercontent.com/BizleeRav/Project-Aplikasi-Rythm-Music/main/public/version.json";
    private static final String GITHUB_RELEASE_API_URL = "https://api.github.com/repos/BizleeRav/Project-Aplikasi-Rythm-Music/releases/latest";
    private static final String GITHUB_RELEASE_APK_URL = "https://github.com/BizleeRav/Project-Aplikasi-Rythm-Music/releases/latest/download/AuraBeat.apk";
    private static final int CHUNK_SIZE_BYTES = 524288; // 512 KB parallel chunks

    private WebView webView;
    private String currentUrl;
    private volatile String cachedVisitorData = null;
    private volatile boolean updateDialogShown = false;
    private SensorManager sensorManager;
    private Sensor gameRotSensor;
    private Sensor gyroSensor;
    private Sensor accelSensor;
    private volatile boolean motionSensorsRequested = false;
    private boolean motionSensorsRegistered = false;
    private final float[] imuRotMatrix = new float[9];
    private volatile float imuGx = 0f;
    private volatile float imuGy = 9.81f;
    private volatile float imuGz = 0f;
    private volatile float imuGyroZ = 0f;
    private volatile float imuHz = 0f;
    private volatile long imuLastTsMs = 0L;
    private volatile String imuMode = "none";
    private long imuLastGyroNs = 0L;
    private final Map<String, String[]> streamUrlCache = new HashMap<>();
    private final ExecutorService downloadPool = Executors.newFixedThreadPool(4);
    private final Map<String, byte[]> audioBytesCache = new LinkedHashMap<String, byte[]>(4, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, byte[]> eldest) {
            return size() > 3;
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_main);
        applyImmersiveMode();
        initMotionSensors();

        // Pre-warm visitorData right at startup so first song skips sw.js_data latency
        new Thread(() -> {
            try { getVisitorData(); } catch (Throwable ignore) {}
        }).start();

        // Check GitHub Releases natively so mobile auto-update works independently of Vercel
        new Thread(() -> {
            try {
                Thread.sleep(1500);
                checkNativeUpdate(false);
            } catch (Throwable ignore) {}
        }).start();

        currentUrl = getSavedServerUrl();

        webView = findViewById(R.id.webview);
        SharedPreferences verPrefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        int savedCode = verPrefs.getInt("last_ver_code", 0);
        if (savedCode != LOCAL_VERSION_CODE) {
            webView.clearCache(true);
            verPrefs.edit().putInt("last_ver_code", LOCAL_VERSION_CODE).apply();
        }
        webView.setBackgroundColor(Color.parseColor("#080714"));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AuraBeatBridge(this), "AuraBeatAndroid");
        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                try {
                    if (request != null && request.getUrl() != null && "GET".equalsIgnoreCase(request.getMethod())) {
                        if ("/api/stream-audio".equals(request.getUrl().getPath())) {
                            String videoId = request.getUrl().getQueryParameter("id");
                            if (videoId != null && !videoId.trim().isEmpty()) {
                                WebResourceResponse direct = fetchDirectYoutubeAudioResponse(videoId.trim(), request.getRequestHeaders());
                                if (direct != null) return direct;
                            }
                        }
                        WebResourceResponse bundled = serveBundledAsset(request.getUrl());
                        if (bundled != null) return bundled;
                    }
                } catch (Throwable ignore) {}
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showOfflineConfigPage();
                }
            }
        });

        webView.loadUrl(currentUrl);
    }

    private WebResourceResponse serveBundledAsset(Uri uri) {
        try {
            if (uri == null || currentUrl == null) return null;
            Uri baseUri = Uri.parse(currentUrl);
            String targetHost = baseUri.getHost();
            String reqHost = uri.getHost();
            if (targetHost == null || reqHost == null || !targetHost.equalsIgnoreCase(reqHost)) {
                return null;
            }

            String relPath = uri.getPath();
            if (relPath == null || relPath.isEmpty() || "/".equals(relPath)) {
                relPath = "index.html";
            } else if (relPath.startsWith("/")) {
                relPath = relPath.substring(1);
            }

            if (relPath.isEmpty() || relPath.contains("..") ||
                relPath.startsWith("api/") || relPath.startsWith("download/")) {
                return null;
            }

            InputStream is = getAssets().open("www/" + relPath);
            String lower = relPath.toLowerCase();
            String mime = "application/octet-stream";
            String enc = null;
            if (lower.endsWith(".html") || lower.endsWith(".htm")) {
                mime = "text/html"; enc = "UTF-8";
            } else if (lower.endsWith(".css")) {
                mime = "text/css"; enc = "UTF-8";
            } else if (lower.endsWith(".js") || lower.endsWith(".mjs")) {
                mime = "application/javascript"; enc = "UTF-8";
            } else if (lower.endsWith(".json")) {
                mime = "application/json"; enc = "UTF-8";
            } else if (lower.endsWith(".svg")) {
                mime = "image/svg+xml"; enc = "UTF-8";
            } else if (lower.endsWith(".png")) {
                mime = "image/png";
            } else if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
                mime = "image/jpeg";
            } else if (lower.endsWith(".webp")) {
                mime = "image/webp";
            } else if (lower.endsWith(".ico")) {
                mime = "image/x-icon";
            }

            Map<String, String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse(mime, enc, 200, "OK", headers, is);
        } catch (Throwable ignore) {
            return null;
        }
    }

    private String readAll(InputStream is) throws Exception {
        BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        char[] buf = new char[4096];
        int n;
        while ((n = br.read(buf)) != -1) {
            sb.append(buf, 0, n);
        }
        br.close();
        return sb.toString();
    }

    private String getVisitorData() throws Exception {
        if (cachedVisitorData != null && !cachedVisitorData.isEmpty()) {
            return cachedVisitorData;
        }
        HttpURLConnection conn = (HttpURLConnection) new URL("https://www.youtube.com/sw.js_data").openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36");
        String body = readAll(conn.getInputStream());
        conn.disconnect();
        int idx = body.indexOf('[');
        if (idx > 0) body = body.substring(idx);
        JSONArray arr = new JSONArray(body);
        String vd = arr.getJSONArray(0).getJSONArray(2).getJSONArray(0).getJSONArray(0).getString(13);
        if (vd != null && !vd.isEmpty()) {
            cachedVisitorData = vd;
        }
        return cachedVisitorData;
    }

    private String[] resolveDirectYoutubeAudio(String videoId) throws Exception {
        synchronized (streamUrlCache) {
            String[] cached = streamUrlCache.get(videoId);
            if (cached != null) {
                long exp = Long.parseLong(cached[3]);
                if (System.currentTimeMillis() < exp) return cached;
                streamUrlCache.remove(videoId);
            }
        }

        String vd = getVisitorData();
        if (vd == null || vd.isEmpty()) return null;

        JSONObject client = new JSONObject();
        client.put("clientName", "VISIONOS");
        client.put("clientVersion", "1.02");
        client.put("deviceMake", "Apple");
        client.put("deviceModel", "RealityDevice17,1");
        client.put("osName", "visionOS");
        client.put("osVersion", "26.5.23O471");
        client.put("hl", "en");
        client.put("gl", "ID");
        client.put("visitorData", vd);

        JSONObject ctx = new JSONObject();
        ctx.put("client", client);

        JSONObject payload = new JSONObject();
        payload.put("videoId", videoId);
        payload.put("contentCheckOk", true);
        payload.put("racyCheckOk", true);
        payload.put("context", ctx);

        HttpURLConnection conn = (HttpURLConnection) new URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false").openConnection();
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setConnectTimeout(9000);
        conn.setReadTimeout(9000);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15");
        conn.setRequestProperty("X-YouTube-Client-Name", "101");
        conn.setRequestProperty("X-YouTube-Client-Version", "1.02");
        conn.setRequestProperty("X-Goog-Visitor-Id", vd);
        conn.setRequestProperty("Origin", "https://www.youtube.com");

        byte[] outBytes = payload.toString().getBytes(StandardCharsets.UTF_8);
        OutputStream os = conn.getOutputStream();
        os.write(outBytes);
        os.flush();
        os.close();

        if (conn.getResponseCode() != 200) {
            cachedVisitorData = null;
            conn.disconnect();
            return null;
        }
        String respText = readAll(conn.getInputStream());
        conn.disconnect();

        JSONObject json = new JSONObject(respText);
        JSONObject sd = json.optJSONObject("streamingData");
        if (sd == null) return null;
        JSONArray af = sd.optJSONArray("adaptiveFormats");
        if (af == null) return null;

        String bestUrl = null;
        String bestMime = "audio/webm";
        String bestLen = "";
        int bestScore = -1;

        for (int i = 0; i < af.length(); i++) {
            JSONObject fmt = af.optJSONObject(i);
            if (fmt == null) continue;
            String mime = fmt.optString("mimeType", "");
            String url = fmt.optString("url", "");
            if (!mime.startsWith("audio/") || url.isEmpty()) continue;

            int itag = fmt.optInt("itag", 0);
            int br = fmt.optInt("averageBitrate", fmt.optInt("bitrate", 0));
            boolean isOpus = mime.toLowerCase().contains("webm") || mime.toLowerCase().contains("opus");

            int score;
            if (itag == 250) score = 1000;
            else if (itag == 249) score = 950;
            else if (itag == 251) score = 900;
            else if (itag == 140) score = 850;
            else if (itag == 139) score = 800;
            else score = (isOpus ? 500 : 100) + Math.min(br / 1000, 300);

            if (score > bestScore) {
                bestScore = score;
                bestUrl = url;
                bestMime = mime.contains(";") ? mime.substring(0, mime.indexOf(';')).trim() : mime;
                bestLen = fmt.optString("contentLength", "");
            }
        }

        if (bestUrl == null) return null;
        String[] entry = new String[]{bestUrl, bestMime, bestLen, String.valueOf(System.currentTimeMillis() + 2 * 3600 * 1000L)};
        synchronized (streamUrlCache) {
            streamUrlCache.put(videoId, entry);
        }
        return entry;
    }

    private Map<String, String> buildAudioHeaders(String contentLength, String contentRange) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Access-Control-Expose-Headers", "Content-Type, Content-Length, Content-Range, Accept-Ranges");
        headers.put("Accept-Ranges", "bytes");
        if (contentLength != null && !contentLength.isEmpty()) {
            headers.put("Content-Length", contentLength);
        }
        if (contentRange != null && !contentRange.isEmpty()) {
            headers.put("Content-Range", contentRange);
        }
        return headers;
    }

    private byte[] downloadRangeChunk(String baseUrl, long start, long end) throws Exception {
        String sep = baseUrl.contains("?") ? "&range=" : "?range=";
        String chunkUrl = baseUrl + sep + start + "-" + end;
        Exception lastErr = null;

        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(chunkUrl).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(12000);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15");
                int status = conn.getResponseCode();
                if (status != 200 && status != 206) {
                    throw new Exception("Chunk HTTP " + status);
                }
                InputStream is = conn.getInputStream();
                ByteArrayOutputStream baos = new ByteArrayOutputStream((int) Math.max(1024L, end - start + 1L));
                byte[] buf = new byte[16384];
                int n;
                while ((n = is.read(buf)) != -1) {
                    baos.write(buf, 0, n);
                }
                is.close();
                return baos.toByteArray();
            } catch (Exception e) {
                lastErr = e;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
        throw lastErr != null ? lastErr : new Exception("Chunk download failed");
    }

    private long parseLongSafe(String raw) {
        if (raw == null || raw.trim().isEmpty()) return -1L;
        try {
            return Long.parseLong(raw.trim());
        } catch (Exception e) {
            return -1L;
        }
    }

    private WebResourceResponse fetchDirectYoutubeAudioResponse(String videoId, Map<String, String> reqHeaders) {
        try {
            String[] info = resolveDirectYoutubeAudio(videoId);
            if (info == null) return null;

            String streamUrl = info[0];
            String mime = info[1];
            long totalLen = parseLongSafe(info[2]);

            String rangeHeader = null;
            if (reqHeaders != null) {
                for (Map.Entry<String, String> e : reqHeaders.entrySet()) {
                    if ("range".equalsIgnoreCase(e.getKey()) && e.getValue() != null) {
                        rangeHeader = e.getValue().trim();
                        break;
                    }
                }
            }

            // Fast partial-range response for HTML5 <audio> preview
            if (rangeHeader != null && rangeHeader.toLowerCase().startsWith("bytes=") && totalLen > 0) {
                String spec = rangeHeader.substring(6).trim();
                int commaIdx = spec.indexOf(',');
                if (commaIdx > 0) spec = spec.substring(0, commaIdx).trim();
                String[] parts = spec.split("-", 2);
                long start = parseLongSafe(parts[0]);
                if (start < 0) start = 0;
                long end = (parts.length > 1 && !parts[1].trim().isEmpty())
                    ? parseLongSafe(parts[1])
                    : Math.min(start + CHUNK_SIZE_BYTES - 1L, totalLen - 1L);
                if (end < start || end >= totalLen) end = totalLen - 1L;
                if (end - start + 1L > CHUNK_SIZE_BYTES) {
                    end = start + CHUNK_SIZE_BYTES - 1L;
                }

                byte[] chunk = downloadRangeChunk(streamUrl, start, end);
                String cr = "bytes " + start + "-" + (start + chunk.length - 1L) + "/" + totalLen;
                Map<String, String> respHeaders = buildAudioHeaders(String.valueOf(chunk.length), cr);
                return new WebResourceResponse(mime, null, 206, "Partial Content", respHeaders, new ByteArrayInputStream(chunk));
            }

            // Instant in-memory LRU hit for full track loads
            if (rangeHeader == null) {
                byte[] cachedBytes;
                synchronized (audioBytesCache) {
                    cachedBytes = audioBytesCache.get(videoId);
                }
                if (cachedBytes != null && cachedBytes.length > 0) {
                    Map<String, String> respHeaders = buildAudioHeaders(String.valueOf(cachedBytes.length), null);
                    return new WebResourceResponse(mime, null, 200, "OK", respHeaders, new ByteArrayInputStream(cachedBytes));
                }
            }

            // Parallel 512KB ranged chunk download to bypass YouTube CDN per-connection throttling
            if (rangeHeader == null && totalLen > 0 && totalLen <= 50L * 1024L * 1024L) {
                int numChunks = (int) ((totalLen + CHUNK_SIZE_BYTES - 1L) / CHUNK_SIZE_BYTES);
                List<Future<byte[]>> futures = new ArrayList<>(numChunks);
                for (int i = 0; i < numChunks; i++) {
                    final long s = (long) i * CHUNK_SIZE_BYTES;
                    final long e = Math.min(s + CHUNK_SIZE_BYTES - 1L, totalLen - 1L);
                    futures.add(downloadPool.submit(() -> downloadRangeChunk(streamUrl, s, e)));
                }

                ByteArrayOutputStream assembled = new ByteArrayOutputStream((int) totalLen);
                for (Future<byte[]> f : futures) {
                    byte[] part = f.get();
                    assembled.write(part);
                }
                byte[] fullBytes = assembled.toByteArray();
                if (fullBytes.length > 0) {
                    synchronized (audioBytesCache) {
                        audioBytesCache.put(videoId, fullBytes);
                    }
                    Map<String, String> respHeaders = buildAudioHeaders(String.valueOf(fullBytes.length), null);
                    return new WebResourceResponse(mime, null, 200, "OK", respHeaders, new ByteArrayInputStream(fullBytes));
                }
            }

            // Fallback streaming GET if contentLength is unavailable or custom fallback needed
            HttpURLConnection conn = (HttpURLConnection) new URL(streamUrl).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(20000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15");
            if (rangeHeader != null) {
                conn.setRequestProperty("Range", rangeHeader);
            }

            int status = conn.getResponseCode();
            if (status != 200 && status != 206) {
                synchronized (streamUrlCache) { streamUrlCache.remove(videoId); }
                conn.disconnect();
                return null;
            }

            String ct = conn.getContentType();
            String respMime = (ct != null && ct.startsWith("audio/"))
                ? (ct.contains(";") ? ct.substring(0, ct.indexOf(';')).trim() : ct)
                : mime;

            String cl = conn.getHeaderField("Content-Length");
            if ((cl == null || cl.isEmpty()) && info[2] != null && !info[2].isEmpty()) {
                cl = info[2];
            }
            Map<String, String> respHeaders = buildAudioHeaders(cl, conn.getHeaderField("Content-Range"));
            String reason = status == 206 ? "Partial Content" : "OK";
            return new WebResourceResponse(respMime, null, status, reason, respHeaders, conn.getInputStream());
        } catch (Throwable e) {
            synchronized (streamUrlCache) { streamUrlCache.remove(videoId); }
            return null;
        }
    }

    public String getSavedServerUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String url = prefs.getString(KEY_SERVER_URL, DEFAULT_URL);
        if (url == null || url.trim().isEmpty()) return DEFAULT_URL;
        String trimmed = url.trim();
        if (trimmed.contains("project-aplikasi-rythm-music.vercel.app") || trimmed.contains("aurabeat.vercel.app")) {
            prefs.edit().putString(KEY_SERVER_URL, DEFAULT_URL).apply();
            return DEFAULT_URL;
        }
        return trimmed;
    }

    public void updateServerUrl(final String rawUrl) {
        if (rawUrl == null) return;
        String clean = rawUrl.trim();
        if (!clean.startsWith("http://") && !clean.startsWith("https://")) {
            clean = "https://" + clean;
        }
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        final String finalUrl = clean;
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        prefs.edit().putString(KEY_SERVER_URL, finalUrl).apply();
        currentUrl = finalUrl;
        runOnUiThread(() -> webView.loadUrl(finalUrl));
    }

    public void openExternalBrowser(String url) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "Gagal membuka browser: " + e.getMessage(), Toast.LENGTH_SHORT).show();
        }
    }

    private boolean isNewerSemver(String remote, String local) {
        try {
            String rClean = (remote == null ? "" : remote.trim()).replaceFirst("^[vV]", "");
            String lClean = (local == null ? "" : local.trim()).replaceFirst("^[vV]", "");
            if (rClean.isEmpty() || lClean.isEmpty()) return false;
            String[] rp = rClean.split("[.]");
            String[] lp = lClean.split("[.]");
            int len = Math.max(rp.length, lp.length);
            for (int i = 0; i < len; i++) {
                int rv = i < rp.length ? Integer.parseInt(rp[i].replaceAll("[^0-9]", "0")) : 0;
                int lv = i < lp.length ? Integer.parseInt(lp[i].replaceAll("[^0-9]", "0")) : 0;
                if (rv > lv) return true;
                if (rv < lv) return false;
            }
        } catch (Throwable ignore) {}
        return false;
    }

    public void checkNativeUpdate(final boolean manual) {
        new Thread(() -> {
            int remoteCode = 0;
            String remoteName = "";
            String notes = "";
            String apkUrl = GITHUB_RELEASE_APK_URL;
            boolean fetched = false;

            // Primary: raw version.json from GitHub main
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(GITHUB_VERSION_URL + "?t=" + System.currentTimeMillis()).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(8000);
                conn.setReadTimeout(8000);
                conn.setRequestProperty("User-Agent", "AuraBeat-Android");
                if (conn.getResponseCode() == 200) {
                    JSONObject root = new JSONObject(readAll(conn.getInputStream()));
                    JSONObject androidInfo = root.optJSONObject("android");
                    if (androidInfo != null) {
                        remoteCode = androidInfo.optInt("versionCode", 0);
                        remoteName = androidInfo.optString("versionName", root.optString("version", ""));
                        notes = androidInfo.optString("notes", "");
                        String u = androidInfo.optString("apkUrl", "");
                        if (u != null && u.startsWith("http")) apkUrl = u;
                        fetched = true;
                    }
                }
            } catch (Throwable ignore) {
            } finally {
                if (conn != null) conn.disconnect();
            }

            // Fallback: GitHub Releases latest API
            if (!fetched) {
                HttpURLConnection ghConn = null;
                try {
                    ghConn = (HttpURLConnection) new URL(GITHUB_RELEASE_API_URL).openConnection();
                    ghConn.setRequestMethod("GET");
                    ghConn.setConnectTimeout(8000);
                    ghConn.setReadTimeout(8000);
                    ghConn.setRequestProperty("User-Agent", "AuraBeat-Android");
                    ghConn.setRequestProperty("Accept", "application/vnd.github+json");
                    if (ghConn.getResponseCode() == 200) {
                        JSONObject rel = new JSONObject(readAll(ghConn.getInputStream()));
                        remoteName = rel.optString("tag_name", "").replaceFirst("^[vV]", "");
                        notes = rel.optString("body", "");
                        JSONArray assets = rel.optJSONArray("assets");
                        if (assets != null) {
                            for (int i = 0; i < assets.length(); i++) {
                                JSONObject a = assets.optJSONObject(i);
                                if (a != null && "AuraBeat.apk".equalsIgnoreCase(a.optString("name", ""))) {
                                    String dl = a.optString("browser_download_url", "");
                                    if (!dl.isEmpty()) apkUrl = dl;
                                    break;
                                }
                            }
                        }
                        if (!remoteName.isEmpty()) fetched = true;
                    }
                } catch (Throwable ignore) {
                } finally {
                    if (ghConn != null) ghConn.disconnect();
                }
            }

            if (!fetched) {
                if (manual) {
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "Gagal memeriksa update. Cek koneksi internet.", Toast.LENGTH_SHORT).show());
                }
                return;
            }

            final boolean hasUpdate = (remoteCode > LOCAL_VERSION_CODE) || isNewerSemver(remoteName, LOCAL_VERSION_NAME);
            if (!hasUpdate) {
                if (manual) {
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "AuraBeat sudah versi terbaru (v" + LOCAL_VERSION_NAME + ")", Toast.LENGTH_SHORT).show());
                }
                return;
            }

            if (!manual && updateDialogShown) return;
            updateDialogShown = true;

            final String finalVer = remoteName.isEmpty() ? String.valueOf(remoteCode) : remoteName;
            final String finalNotes = (notes != null && !notes.trim().isEmpty())
                ? notes.trim()
                : "Pembaruan performa dan fitur terbaru AuraBeat siap dipasang.";
            final String finalApkUrl = apkUrl;

            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                new AlertDialog.Builder(MainActivity.this, android.R.style.Theme_Material_Dialog_Alert)
                    .setTitle("Update AuraBeat v" + finalVer + " Tersedia")
                    .setMessage(finalNotes + "\\n\\nVersi terpasang: v" + LOCAL_VERSION_NAME)
                    .setPositiveButton("Unduh & Pasang", (d, w) -> downloadAndInstallUpdate(finalApkUrl))
                    .setNegativeButton("Nanti", null)
                    .show();
            });
        }).start();
    }

    public void downloadAndInstallUpdate(final String apkUrl) {
        runOnUiThread(() -> {
            try {
                Toast.makeText(this, "Mengunduh update AuraBeat...", Toast.LENGTH_SHORT).show();
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) {
                    openExternalBrowser(apkUrl);
                    return;
                }
                try {
                    File staleApk = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "AuraBeat.apk");
                    if (staleApk.exists()) staleApk.delete();
                } catch (Throwable ignore) {}

                Uri uri = Uri.parse(apkUrl);
                DownloadManager.Request request = new DownloadManager.Request(uri);
                request.setTitle("AuraBeat Update");
                request.setDescription("Mengunduh versi terbaru AuraBeat...");
                request.setMimeType("application/vnd.android.package-archive");
                request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "AuraBeat.apk");

                final long downloadId = dm.enqueue(request);

                BroadcastReceiver onComplete = new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context context, Intent intent) {
                        try {
                            long completedId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                            if (completedId != -1L && completedId != downloadId) return;
                            unregisterReceiver(this);

                            boolean dlOk = false;
                            Cursor c = dm.query(new DownloadManager.Query().setFilterById(downloadId));
                            if (c != null) {
                                if (c.moveToFirst()) {
                                    int statusIdx = c.getColumnIndex(DownloadManager.COLUMN_STATUS);
                                    if (statusIdx >= 0 && c.getInt(statusIdx) == DownloadManager.STATUS_SUCCESSFUL) {
                                        dlOk = true;
                                    }
                                }
                                c.close();
                            }

                            Uri fileUri = dlOk ? dm.getUriForDownloadedFile(downloadId) : null;
                            if (fileUri != null) {
                                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                                installIntent.setDataAndType(fileUri, "application/vnd.android.package-archive");
                                installIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                                startActivity(installIntent);
                            } else {
                                openExternalBrowser(apkUrl);
                            }
                        } catch (Exception e) {
                            openExternalBrowser(apkUrl);
                        }
                    }
                };

                IntentFilter dlFilter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
                if (Build.VERSION.SDK_INT >= 33) {
                    registerReceiver(onComplete, dlFilter, Context.RECEIVER_EXPORTED);
                } else {
                    registerReceiver(onComplete, dlFilter);
                }
            } catch (Exception e) {
                openExternalBrowser(apkUrl);
            }
        });
    }

    private void showOfflineConfigPage() {
        String escapedUrl = currentUrl.replace("'", "");
        String html = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
            + "<style>body{margin:0;background:#080714;color:#f5f7ff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;}"
            + ".box{width:min(480px,90vw);background:#12102a;border:1px solid rgba(255,255,255,0.15);border-radius:18px;padding:22px;text-align:center;}"
            + "h2{margin:0 0 8px;color:#00e5ff;}p{font-size:13px;color:#9ca3c7;margin:0 0 14px;}"
            + "input{width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:#080714;color:#fff;margin-bottom:12px;}"
            + ".row{display:flex;gap:10px;}button{flex:1;padding:11px;border:none;border-radius:10px;font-weight:700;cursor:pointer;color:#fff;}"
            + ".go{background:linear-gradient(135deg,#ff3b6b,#ff6b4a);}.retry{background:rgba(255,255,255,0.12);}</style></head><body>"
            + "<div class='box'><h2>AuraBeat Server Belum Terhubung</h2>"
            + "<p>Tidak bisa mengakses <b>" + escapedUrl + "</b>.<br>Masukkan URL Vercel atau IP LAN Laptop (contoh: http://192.168.1.5:3100).</p>"
            + "<input id='u' value='" + escapedUrl + "' placeholder='https://rythm-music-app.vercel.app' />"
            + "<div class='row'><button class='retry' onclick='location.reload()'>Coba Lagi</button>"
            + "<button class='go' onclick='saveUrl()'>Hubungkan</button></div></div>"
            + "<script>function saveUrl(){var v=document.getElementById('u').value.trim();if(v&&window.AuraBeatAndroid){window.AuraBeatAndroid.setServerUrl(v);}}</script>"
            + "</body></html>";
        webView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void applyImmersiveMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.statusBars() | WindowInsets.Type.navigationBars());
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
            );
        }
    }

    private void initMotionSensors() {
        try {
            sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
            if (sensorManager == null) return;
            gameRotSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR);
            if (gameRotSensor == null) {
                gameRotSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            }
            gyroSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE);
            accelSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        } catch (Throwable ignore) {}
    }

    public void setMotionSensorsActive(final boolean active) {
        motionSensorsRequested = active;
        runOnUiThread(() -> {
            if (active) registerMotionListeners();
            else unregisterMotionListeners();
        });
    }

    private void registerMotionListeners() {
        if (sensorManager == null || motionSensorsRegistered) return;
        try {
            if (gameRotSensor != null) {
                sensorManager.registerListener(this, gameRotSensor, SensorManager.SENSOR_DELAY_GAME);
            } else if (accelSensor != null) {
                sensorManager.registerListener(this, accelSensor, SensorManager.SENSOR_DELAY_GAME);
            }
            if (gyroSensor != null) {
                sensorManager.registerListener(this, gyroSensor, SensorManager.SENSOR_DELAY_GAME);
            }
            motionSensorsRegistered = true;
            imuLastGyroNs = 0L;
        } catch (Throwable ignore) {}
    }

    private void unregisterMotionListeners() {
        if (sensorManager == null || !motionSensorsRegistered) return;
        try {
            sensorManager.unregisterListener(this);
        } catch (Throwable ignore) {}
        motionSensorsRegistered = false;
    }

    public String getMotionSnapshotJson() {
        return String.format(
            java.util.Locale.US,
            "{\\"gx\\":%.5f,\\"gy\\":%.5f,\\"gz\\":%.5f,\\"gyroZ\\":%.5f,\\"hz\\":%.1f,\\"ts\\":%d,\\"mode\\":\\"%s\\"}",
            imuGx, imuGy, imuGz, imuGyroZ, imuHz, imuLastTsMs, imuMode
        );
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.sensor == null || event.values == null) return;
        final int type = event.sensor.getType();
        final long nowMs = System.currentTimeMillis();
        if (type == Sensor.TYPE_GAME_ROTATION_VECTOR || type == Sensor.TYPE_ROTATION_VECTOR) {
            try {
                SensorManager.getRotationMatrixFromVector(imuRotMatrix, event.values);
                imuGx = imuRotMatrix[6] * 9.81f;
                imuGy = imuRotMatrix[7] * 9.81f;
                imuGz = imuRotMatrix[8] * 9.81f;
                imuMode = "android-imu";
                imuLastTsMs = nowMs;
            } catch (Throwable ignore) {}
        } else if (type == Sensor.TYPE_GYROSCOPE && event.values.length >= 3) {
            // Negate +Z angular rate so CW device turn (steering wheel right) aligns with positive gravity roll delta
            imuGyroZ = -event.values[2];
            if (imuLastGyroNs > 0L && event.timestamp > imuLastGyroNs) {
                float instHz = 1_000_000_000f / (float) (event.timestamp - imuLastGyroNs);
                if (instHz >= 5f && instHz <= 500f) {
                    imuHz = imuHz > 0f ? (imuHz * 0.85f + instHz * 0.15f) : instHz;
                }
            }
            imuLastGyroNs = event.timestamp;
            if ("none".equals(imuMode)) imuMode = "android-gyro";
            imuLastTsMs = nowMs;
        } else if (type == Sensor.TYPE_ACCELEROMETER && gameRotSensor == null && event.values.length >= 3) {
            imuGx = imuGx * 0.65f + event.values[0] * 0.35f;
            imuGy = imuGy * 0.65f + event.values[1] * 0.35f;
            imuGz = imuGz * 0.65f + event.values[2] * 0.35f;
            if (!"android-imu".equals(imuMode)) imuMode = "android-accel";
            imuLastTsMs = nowMs;
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    protected void onPause() {
        unregisterMotionListeners();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (motionSensorsRequested) registerMotionListeners();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) applyImmersiveMode();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView != null && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        unregisterMotionListeners();
        downloadPool.shutdownNow();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}
`);

// 8. Compile APK with Android SDK
try {
  console.log('📦 [1/6] Mengompilasi resource dengan aapt2...');
  execSync(`"${AAPT2}" compile --dir "${path.join(BUILD_DIR, 'res')}" -o "${path.join(BUILD_DIR, 'compiled_res.zip')}"`, { stdio: 'inherit' });

  console.log('🔗 [2/6] Linking resource & menghasilkan R.java...');
  execSync(`"${AAPT2}" link "${path.join(BUILD_DIR, 'compiled_res.zip')}" -I "${PLATFORM_JAR}" --manifest "${path.join(BUILD_DIR, 'AndroidManifest.xml')}" --min-sdk-version 24 --target-sdk-version 35 --java "${path.join(BUILD_DIR, 'gen')}" -o "${path.join(BUILD_DIR, 'initial.apk')}"`, { stdio: 'inherit' });

  console.log('☕ [3/6] Mengompilasi kode Java...');
  const javaSrcDir = path.join(BUILD_DIR, 'src', 'com', 'aurabeat', 'rhythmgame');
  const genDir = path.join(BUILD_DIR, 'gen', 'com', 'aurabeat', 'rhythmgame');
  const javaFiles = [
    `"${path.join(genDir, 'R.java')}"`,
    ...fs.readdirSync(javaSrcDir).filter(f => f.endsWith('.java')).map(f => `"${path.join(javaSrcDir, f)}"`)
  ].join(' ');
  execSync(`"${JAVAC}" -encoding UTF-8 -d "${path.join(BUILD_DIR, 'bin')}" -cp "${PLATFORM_JAR}" ${javaFiles}`, { stdio: 'inherit' });

  console.log('⚡ [4/6] Menghasilkan classes.dex dengan d8...');
  const classFiles = fs.readdirSync(path.join(BUILD_DIR, 'bin', 'com', 'aurabeat', 'rhythmgame'))
    .filter(f => f.endsWith('.class'))
    .map(f => `"${path.join(BUILD_DIR, 'bin', 'com', 'aurabeat', 'rhythmgame', f)}"`)
    .join(' ');
  execSync(`"${D8}" --min-api 24 --output "${path.join(BUILD_DIR, 'bin')}" --lib "${PLATFORM_JAR}" ${classFiles}`, { stdio: 'inherit' });

  console.log('📁 [5/6] Memasukkan classes.dex & web assets ke dalam APK...');
  process.chdir(path.join(BUILD_DIR, 'bin'));
  execSync(`"${JAR}" -uf "${path.join(BUILD_DIR, 'initial.apk')}" classes.dex`, { stdio: 'inherit' });
  process.chdir(BUILD_DIR);
  execSync(`"${JAR}" -uf "${path.join(BUILD_DIR, 'initial.apk')}" assets`, { stdio: 'inherit' });
  process.chdir(PROJECT_ROOT);

  console.log('🔐 [6/6] Zipalign & Menandatangani APK...');
  const alignedApk = path.join(BUILD_DIR, 'aligned.apk');
  const finalApk = path.join(DIST_DIR, 'AuraBeat.apk');
  execSync(`"${ZIPALIGN}" -f 4 "${path.join(BUILD_DIR, 'initial.apk')}" "${alignedApk}"`, { stdio: 'inherit' });

  const keystoreDir = path.join(PROJECT_ROOT, 'android-keystore');
  fs.mkdirSync(keystoreDir, { recursive: true });
  const keystorePath = path.join(keystoreDir, 'aurabeat.keystore');
  if (!fs.existsSync(keystorePath)) {
    execSync(`"${KEYTOOL}" -genkeypair -validity 10000 -dname "CN=AuraBeat,O=AuraBeat,C=ID" -keystore "${keystorePath}" -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048`, { stdio: 'inherit' });
  }

  execSync(`"${APKSIGNER}" sign --ks "${keystorePath}" --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey --out "${finalApk}" "${alignedApk}"`, { stdio: 'inherit' });

  const publicDownloadDir = path.join(PROJECT_ROOT, 'public', 'download');
  fs.mkdirSync(publicDownloadDir, { recursive: true });
  fs.copyFileSync(finalApk, path.join(publicDownloadDir, 'AuraBeat.apk'));

  const releaseDir = path.join(PROJECT_ROOT, 'release');
  fs.mkdirSync(releaseDir, { recursive: true });
  fs.copyFileSync(finalApk, path.join(releaseDir, 'AuraBeat.apk'));

  console.log('========================================================');
  console.log('🎉 APK ANDROID AURABEAT BERHASIL DIBUAT!');
  console.log(`📍 Lokasi File: ${finalApk}`);
  console.log('========================================================');
} catch (err) {
  console.error('❌ Terjadi kesalahan saat membuat APK:', err.message);
  process.exit(1);
}
