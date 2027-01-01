package com.xcvg.shiguang;

import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 食光 应用内更新：查版本信息、后台下载 APK、调起系统安装器。
 * 只下载 App 内指定的 GitHub Release 链接，不做静默安装。
 */
@CapacitorPlugin(name = "AppUpdater")
public class UpdaterPlugin extends Plugin {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile int percent = 0;
    private volatile String status = "idle"; // idle | downloading | done | error
    private volatile String err = "";
    private volatile String latestTag = "";

    private File apkFile() {
        return new File(getContext().getCacheDir(), "shiguang-update.apk");
    }

    private static HttpURLConnection open(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent", "Shiguang-App");
        return c;
    }

    private static String followForLocation(String startUrl) throws Exception {
        String u = startUrl;
        for (int i = 0; i < 6; i++) {
            HttpURLConnection c = open(u);
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = c.getHeaderField("Location");
                c.disconnect();
                if (loc == null) break;
                if (loc.startsWith("/")) loc = "https://github.com" + loc;
                u = loc;
                continue;
            }
            c.disconnect();
            break;
        }
        return u;
    }

    /**
     * 用网页跳转（不用 GitHub REST API，避免 60 次/小时 的匿名限流）获取最新 Release 标签和 APK 下载直链。
     */
    @PluginMethod
    public void latest(PluginCall call) {
        worker.execute(() -> {
            try {
                String finalUrl = followForLocation("https://github.com/xcvg661/shiguang/releases/latest");
                String tag = null;
                int idx = finalUrl.lastIndexOf("/tag/");
                if (idx >= 0) tag = finalUrl.substring(idx + 5);
                if (tag == null || tag.isEmpty() || tag.contains("?")) tag = "v0.4.0";
                tag = tag.replaceAll("[?#].*$", "").trim();
                String ver = tag.startsWith("v") ? tag.substring(1) : tag;
                latestTag = tag;
                String dl = "https://github.com/xcvg661/shiguang/releases/download/" + tag + "/shiguang-v" + ver + ".apk";
                JSObject o = new JSObject();
                o.put("tag", tag);
                o.put("version", ver);
                o.put("url", dl);
                call.resolve(o);
            } catch (Throwable e) {
                call.reject("查询失败：" + e.getMessage());
            }
        });
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O
                || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void info(PluginCall call) {
        try {
            PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            JSObject o = new JSObject();
            o.put("versionName", pi.versionName);
            long vc = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
            o.put("versionCode", vc);
            o.put("canInstall", canInstall());
            call.resolve(o);
        } catch (Exception e) {
            call.reject(String.valueOf(e.getMessage()));
        }
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        }
        call.resolve();
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("缺少下载地址"); return; }
        if ("downloading".equals(status)) { call.resolve(); return; }
        status = "downloading";
        percent = 0;
        err = "";
        worker.execute(() -> {
            HttpURLConnection c = null;
            try {
                File outFile = apkFile();
                if (outFile.exists()) outFile.delete();
                URL u = new URL(url);
                c = (HttpURLConnection) u.openConnection();
                c.setConnectTimeout(15000);
                c.setReadTimeout(30000);
                c.setInstanceFollowRedirects(true);
                c.setRequestProperty("User-Agent", "Shiguang-App");
                int code = c.getResponseCode();
                // GitHub 下载链接常跳转到对象存储，跨域再手动跟一次
                int hops = 0;
                while (code >= 300 && code < 400 && hops < 5) {
                    String loc = c.getHeaderField("Location");
                    c.disconnect();
                    if (loc == null) throw new Exception("重定向缺少地址");
                    c = (HttpURLConnection) new URL(loc).openConnection();
                    c.setConnectTimeout(15000);
                    c.setReadTimeout(30000);
                    c.setInstanceFollowRedirects(true);
                    c.setRequestProperty("User-Agent", "Shiguang-App");
                    code = c.getResponseCode();
                    hops++;
                }
                if (code != 200) throw new Exception("下载失败 HTTP " + code);
                long total = c.getContentLengthLong();
                try (InputStream in = c.getInputStream(); FileOutputStream fos = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[16384];
                    long read = 0;
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                        read += n;
                        if (total > 0) percent = (int) Math.min(99, read * 100L / total);
                    }
                }
                if (outFile.length() < 1024 * 1024) throw new Exception("下载文件不完整");
                percent = 100;
                status = "done";
            } catch (Throwable e) {
                status = "error";
                err = String.valueOf(e.getMessage());
                apkFile().delete();
            } finally {
                if (c != null) c.disconnect();
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void progress(PluginCall call) {
        JSObject o = new JSObject();
        o.put("status", status);
        o.put("percent", percent);
        o.put("error", err);
        call.resolve(o);
    }

    @PluginMethod
    public void install(PluginCall call) {
        File f = apkFile();
        if (!f.exists()) { call.reject("安装包不存在，请重新下载"); return; }
        if (!canInstall()) { call.reject("需要允许本应用安装未知来源应用"); return; }
        try {
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.setClipData(ClipData.newRawUri("apk", uri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Throwable e) {
            call.reject("无法打开安装器：" + e.getMessage());
        }
    }
}
