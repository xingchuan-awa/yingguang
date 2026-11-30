package com.yingguang.app;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.URL;

/* 萤光的外壳。打开的时候不用问人 —— 自己找：
   1. 上次连过的，还通就接着用
   2. 本机 127.0.0.1:8088 有服务（自己就是房主）
   3. 在局域网里喊一声，谁跑着服务谁应，应了就连过去
   4. 都没有，才让人选：填个地址进去当客人，或者自己开服务当房主 */
public class MainActivity extends Activity {

    private static final int HTTP_PORT = 8088;
    private static final int DISCO_PORT = 8089;
    private static final String HELLO = "YINGGUANG?";
    private static final int REQ_STORAGE = 7;
    private static final int REQ_FILE = 9;

    private WebView web;
    private ValueCallback<Uri[]> filePathCallback;
    private SharedPreferences sp;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        sp = getSharedPreferences("yg", MODE_PRIVATE);

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        web.setWebViewClient(new WebViewClient());
        /* 网页里点「从相册选」要靠这个才弹得出来 */
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb,
                    FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = cb;
                try {
                    Intent i = params.createIntent();
                    startActivityForResult(Intent.createChooser(i, "选一张图片"), REQ_FILE);
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "YGShell");
        setContentView(web);

        Thread t = new Thread(new Runnable() {
            public void run() {
                boot();
            }
        });
        t.setDaemon(true);
        t.start();
    }

    /* ---------------- 找地址 ---------------- */

    private void boot() {
        /* 上次是用「自己开房」的，这次打开就把服务接着开起来 */
        if (sp.getBoolean("srv", false)) {
            ServerService.start(this);
            for (int i = 0; i < 20; i++) {
                if (ping("http://127.0.0.1:" + HTTP_PORT + "/", 300)) break;
                try {
                    Thread.sleep(150);
                } catch (InterruptedException ignore) {
                }
            }
        }

        String saved = sp.getString("base", "");
        if (saved.length() > 0 && ping(saved, 1500)) {
            show(saved);
            return;
        }

        String local = "http://127.0.0.1:" + HTTP_PORT + "/";
        if (ping(local, 1200)) {
            show(local);
            return;
        }

        String found = discover(2500);
        if (found != null) {
            show(found);
            return;
        }

        show("file:///android_asset/setup.html");
    }

    private void show(final String url) {
        if (url.startsWith("http")) sp.edit().putString("base", url).apply();
        runOnUiThread(new Runnable() {
            public void run() {
                web.loadUrl(url);
            }
        });
    }

    private boolean ping(String base, int ms) {
        HttpURLConnection c = null;
        try {
            String u = base.endsWith("/") ? base : base + "/";
            c = (HttpURLConnection) new URL(u + "api/whoami").openConnection();
            c.setConnectTimeout(ms);
            c.setReadTimeout(ms);
            c.setRequestMethod("GET");
            return c.getResponseCode() == 200;
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private String discover(int ms) {
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(ms);

            byte[] req = HELLO.getBytes("UTF-8");
            sock.send(new DatagramPacket(req, req.length,
                    InetAddress.getByName("255.255.255.255"), DISCO_PORT));
            try {
                sock.send(new DatagramPacket(req, req.length,
                        InetAddress.getByName("192.168.1.255"), DISCO_PORT));
            } catch (Exception ignore) {
                /* 有的路由不让发子网广播，上面那个通用的够了 */
            }

            byte[] buf = new byte[512];
            DatagramPacket back = new DatagramPacket(buf, buf.length);
            sock.receive(back);

            String json = new String(back.getData(), 0, back.getLength(), "UTF-8");
            JSONObject o = new JSONObject(json);
            return "http://" + o.getString("ip") + ":" + o.getInt("port") + "/";
        } catch (Exception e) {
            return null;
        } finally {
            if (sock != null) sock.close();
        }
    }

    /* ---------------- 把自己的服务导出去，让人自己去开房 ---------------- */

    private void exportService() {
        if (Build.VERSION.SDK_INT >= 23
                && checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, REQ_STORAGE);
            say("先给一下存储权限，再点一次");
            return;
        }
        Thread t = new Thread(new Runnable() {
            public void run() {
                String msg = doExport();
                say(msg);
            }
        });
        t.setDaemon(true);
        t.start();
    }

    private String doExport() {
        try {
            File dir = new File(
                    Environment.getExternalStorageDirectory(), "Download/萤光");
            copyAsset("yg", dir);
            return "放好了：Download/萤光\n现在去装 Termux";
        } catch (Exception e) {
            return "导不出去：" + e.getMessage();
        }
    }

    private void copyAsset(String assetPath, File dest) throws Exception {
        String[] kids = getAssets().list(assetPath);
        if (kids == null || kids.length == 0) {
            File parent = dest.getParentFile();
            if (parent != null) parent.mkdirs();
            InputStream in = getAssets().open(assetPath);
            FileOutputStream out = new FileOutputStream(dest);
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            in.close();
            out.close();
        } else {
            dest.mkdirs();
            for (String k : kids) {
                copyAsset(assetPath + "/" + k, new File(dest, k));
            }
        }
    }

    private void say(final String msg) {
        runOnUiThread(new Runnable() {
            public void run() {
                Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show();
            }
        });
    }

    @Override
    protected void onActivityResult(int code, int res, Intent data) {
        if (code == REQ_FILE) {
            if (filePathCallback == null) return;
            Uri[] out = null;
            if (res == RESULT_OK && data != null) {
                if (data.getDataString() != null) {
                    out = new Uri[] { Uri.parse(data.getDataString()) };
                } else if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    out = new Uri[n];
                    for (int i = 0; i < n; i++) {
                        out[i] = data.getClipData().getItemAt(i).getUri();
                    }
                }
            }
            filePathCallback.onReceiveValue(out);
            filePathCallback = null;
            return;
        }
        super.onActivityResult(code, res, data);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_STORAGE && results.length > 0
                && results[0] == PackageManager.PERMISSION_GRANTED) {
            exportService();
        }
    }

    /* ---------------- 给网页的桥 ---------------- */

    private class Bridge {
        @JavascriptInterface
        public void setBase(String url) {
            String u = url == null ? "" : url.trim();
            if (u.length() == 0) return;
            if (!u.endsWith("/")) u = u + "/";
            sp.edit().putString("base", u).apply();
            final String target = u;
            runOnUiThread(new Runnable() {
                public void run() {
                    web.loadUrl(target);
                }
            });
        }

        @JavascriptInterface
        public String getBase() {
            return sp.getString("base", "");
        }

        /* 这台手机在局域网里的地址（wlan 优先，其次热点），别人连房主就填它。
           拿不到返回空串 → 网页那边显示「没连 WiFi」。 */
        @JavascriptInterface
        public String lanIp() {
            String wifi = null, any = null;
            try {
                ConnectivityManager cm =
                        (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm == null) return "";
                for (Network n : cm.getAllNetworks()) {
                    LinkProperties lp = cm.getLinkProperties(n);
                    if (lp == null) continue;
                    String ifn = lp.getInterfaceName();
                    for (LinkAddress la : lp.getLinkAddresses()) {
                        InetAddress a = la.getAddress();
                        if (!(a instanceof Inet4Address)) continue;
                        if (a.isLoopbackAddress() || a.isLinkLocalAddress()) continue;
                        String ip = a.getHostAddress();
                        if (ifn != null && ifn.startsWith("wlan")) {
                            if (wifi == null) wifi = ip;
                        } else if (any == null) {
                            any = ip;
                        }
                    }
                }
            } catch (Exception e) {
                return "";
            }
            return wifi != null ? wifi : (any != null ? any : "");
        }

        /* 剪贴板：地址一键抄走 */
        @JavascriptInterface
        public void copy(String text) {
            if (text == null) return;
            try {
                ClipboardManager cb =
                        (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cb != null) cb.setPrimaryClip(ClipData.newPlainText("萤光", text));
                final String t = text;
                runOnUiThread(new Runnable() {
                    public void run() {
                        Toast.makeText(MainActivity.this, "抄好了", Toast.LENGTH_SHORT).show();
                    }
                });
            } catch (Exception ignore) {
                /* 剪贴板不可用就算了 */
            }
        }

        @JavascriptInterface
        public void clearBase() {
            sp.edit().remove("base").apply();
        }

        /* ------- 在���台手机上直接开房（不用 Termux） ------- */

        @JavascriptInterface
        public boolean startServer() {
            sp.edit().putBoolean("srv", true).apply();
            ServerService.start(MainActivity.this);
            return true;
        }

        @JavascriptInterface
        public void stopServer() {
            sp.edit().putBoolean("srv", false).apply();
            ServerService.stop(MainActivity.this);
        }

        /* 网页轮询这个：服务起来了没。起来了就跳过去 */
        @JavascriptInterface
        public boolean serverOn() {
            if (!ServerService.running()) return false;
            return ping("http://127.0.0.1:" + HTTP_PORT + "/", 600);
        }

        /* 把 APP 里带的服务文件倒到 Download/萤光 */
        @JavascriptInterface
        public void export() {
            exportService();
        }

        /* 换桌面图标：桌面上的图标是 6 个别名之一，只开一个。
           先开新的，再关旧的，半路出问题也不会一个都不剩。 */
        @JavascriptInterface
        public void setIcon(int idx) {
            if (idx < 1 || idx > 5) return;
            final PackageManager pm = getPackageManager();
            final String pkg = getPackageName();
            for (int i = 1; i <= 5; i++) {
                if (i != idx) continue;
                pm.setComponentEnabledSetting(
                        new ComponentName(pkg, pkg + ".Icon" + i),
                        PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                        PackageManager.DONT_KILL_APP);
            }
            for (int i = 1; i <= 5; i++) {
                if (i == idx) continue;
                pm.setComponentEnabledSetting(
                        new ComponentName(pkg, pkg + ".Icon" + i),
                        PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                        PackageManager.DONT_KILL_APP);
            }
        }

        /* 现在用的是第几套 */
        @JavascriptInterface
        public int getIcon() {
            PackageManager pm = getPackageManager();
            String pkg = getPackageName();
            for (int i = 1; i <= 5; i++) {
                int st = pm.getComponentEnabledSetting(new ComponentName(pkg, pkg + ".Icon" + i));
                if (st == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return i;
                if (st == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && i == 1) return 1;
            }
            return 1;
        }

        /* 换完图标退出去，桌面才会重排 */
        @JavascriptInterface
        public void exit() {
            runOnUiThread(new Runnable() {
                public void run() {
                    finish();
                }
            });
        }

        /* 装的到底是哪一版，界面上要看得到 */
        @JavascriptInterface
        public String version() {
            try {
                return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void toast(String text) {
            say(text);
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
