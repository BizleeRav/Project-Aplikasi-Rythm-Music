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

const DEFAULT_SERVER_URL = process.env.AURABEAT_VERCEL_URL || 'https://project-aplikasi-rythm-music.vercel.app';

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

// 1. Copy app icon
const iconSrc = path.join(PROJECT_ROOT, 'public', 'icons', 'icon.png');
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(BUILD_DIR, 'res', 'mipmap-xxhdpi', 'ic_launcher.png'));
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
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.graphics.Color;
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
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String PREFS_NAME = "aurabeat_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String DEFAULT_URL = "${DEFAULT_SERVER_URL}";

    private WebView webView;
    private String currentUrl;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(R.layout.activity_main);
        applyImmersiveMode();

        currentUrl = getSavedServerUrl();

        webView = findViewById(R.id.webview);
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
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showOfflineConfigPage();
                }
            }
        });

        webView.loadUrl(currentUrl);
    }

    public String getSavedServerUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String url = prefs.getString(KEY_SERVER_URL, DEFAULT_URL);
        if (url == null || url.trim().isEmpty()) return DEFAULT_URL;
        return url.trim();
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

    public void downloadAndInstallUpdate(final String apkUrl) {
        runOnUiThread(() -> {
            try {
                Toast.makeText(this, "Mengunduh update AuraBeat...", Toast.LENGTH_SHORT).show();
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm == null) {
                    openExternalBrowser(apkUrl);
                    return;
                }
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
                            Uri fileUri = dm.getUriForDownloadedFile(downloadId);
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
            + "<input id='u' value='" + escapedUrl + "' placeholder='https://project-aplikasi-rythm-music.vercel.app' />"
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

  console.log('📁 [5/6] Memasukkan classes.dex ke dalam APK...');
  process.chdir(path.join(BUILD_DIR, 'bin'));
  execSync(`"${JAR}" -uf "${path.join(BUILD_DIR, 'initial.apk')}" classes.dex`, { stdio: 'inherit' });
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
