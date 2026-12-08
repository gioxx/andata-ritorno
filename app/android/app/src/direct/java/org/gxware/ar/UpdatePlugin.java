package org.gxware.ar;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Updates of the APK published on GitHub Releases: reads the release manifest, downloads the APK,
 * checks its SHA-256 and hands it to the system installer. Android itself refuses an APK signed
 * with another key, so a tampered download cannot replace the app.
 */
@CapacitorPlugin(name = "ArUpdate")
public class UpdatePlugin extends Plugin {

    private static final int MANIFEST_MAX = 64 * 1024;
    private static final long APK_MAX = 200L * 1024 * 1024;
    private static volatile UpdatePlugin current;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        current = this;
    }

    /** Called by UpdateReceiver when the system installer gives up. */
    static void failed(int status, String message) {
        UpdatePlugin p = current;
        if (p == null) return;
        JSObject data = new JSObject();
        data.put("status", status);
        data.put("message", message);
        p.notifyListeners("failed", data);
    }

    @PluginMethod
    public void info(PluginCall call) {
        JSObject r = new JSObject();
        r.put("versionCode", BuildConfig.VERSION_CODE);
        r.put("versionName", BuildConfig.VERSION_NAME);
        r.put("debug", BuildConfig.DEBUG);
        call.resolve(r);
    }

    /** Whether A/R may install apps (the user turns it on once, in the settings install() opens). */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(r);
    }

    /** The release manifest as text (fetched here: GitHub's download redirects carry no CORS headers). */
    @PluginMethod
    public void check(PluginCall call) {
        String url = call.getString("url");
        if (!isHttps(url)) {
            call.reject("https URL required");
            return;
        }
        io.execute(() -> {
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                fetch(url, out, MANIFEST_MAX, null);
                JSObject r = new JSObject();
                r.put("manifest", out.toString(StandardCharsets.UTF_8.name()));
                call.resolve(r);
            } catch (Exception e) {
                call.reject("check failed", e);
            }
        });
    }

    /**
     * Download, verify and install. Resolves {status: 'permission'} after opening the settings page
     * where the user lets A/R install apps (asked once), {status: 'installing'} once the system has it.
     */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        String sha256 = call.getString("sha256", "");
        if (!isHttps(url) || !sha256.matches("[0-9a-f]{64}")) {
            call.reject("https URL and SHA-256 required");
            return;
        }
        Context ctx = getContext();
        if (!ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            JSObject r = new JSObject();
            r.put("status", "permission");
            call.resolve(r);
            return;
        }
        io.execute(() -> {
            File apk = new File(ctx.getCacheDir(), "update.apk");
            try {
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (OutputStream out = new FileOutputStream(apk)) {
                    fetch(url, out, APK_MAX, (done, total) -> {
                        JSObject p = new JSObject();
                        p.put("done", done);
                        p.put("total", total);
                        notifyListeners("progress", p);
                    });
                }
                try (InputStream in = new FileInputStream(apk)) {
                    byte[] buf = new byte[64 * 1024];
                    for (int n; (n = in.read(buf)) > 0; ) digest.update(buf, 0, n);
                }
                if (!hex(digest.digest()).equals(sha256)) throw new IOException("SHA-256 mismatch");
                commit(ctx, apk);
                JSObject r = new JSObject();
                r.put("status", "installing");
                call.resolve(r);
            } catch (Exception e) {
                call.reject("install failed", e);
            } finally {
                apk.delete(); // the session keeps its own copy
            }
        });
    }

    private static void commit(Context ctx, File apk) throws IOException {
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(ctx.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // No "Update this app?" screen when A/R installed the current version itself.
            params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        }
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (OutputStream out = session.openWrite("ar.apk", 0, apk.length()); InputStream in = new FileInputStream(apk)) {
                byte[] buf = new byte[64 * 1024];
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                session.fsync(out);
            }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            // Mutable: the installer adds the status and the confirmation intent to it.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            PendingIntent result = PendingIntent.getBroadcast(ctx, id, new Intent(ctx, UpdateReceiver.class), flags);
            session.commit(result.getIntentSender());
        }
    }

    private interface Progress {
        void on(long done, long total);
    }

    private static void fetch(String url, OutputStream out, long max, Progress progress) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(20000);
            c.setReadTimeout(60000);
            c.setInstanceFollowRedirects(true); // GitHub sends release downloads to its storage host
            c.setRequestProperty("Accept", "*/*");
            int code = c.getResponseCode();
            if (code != 200) throw new IOException("HTTP " + code);
            if (!"https".equals(c.getURL().getProtocol())) throw new IOException("redirected off https");
            long total = c.getContentLengthLong();
            if (total > max) throw new IOException("too large");
            try (InputStream in = c.getInputStream()) {
                byte[] buf = new byte[64 * 1024];
                long done = 0;
                long lastReport = 0;
                for (int n; (n = in.read(buf)) > 0; ) {
                    done += n;
                    if (done > max) throw new IOException("too large");
                    out.write(buf, 0, n);
                    if (progress != null && (done - lastReport > 256 * 1024 || done == total)) {
                        lastReport = done;
                        progress.on(done, total);
                    }
                }
            }
        } finally {
            c.disconnect();
        }
    }

    private static boolean isHttps(String url) {
        return url != null && url.toLowerCase(Locale.ROOT).startsWith("https://");
    }

    private static String hex(byte[] bytes) {
        StringBuilder s = new StringBuilder();
        for (byte b : bytes) s.append(String.format(Locale.ROOT, "%02x", b));
        return s.toString();
    }
}
