package com.ahl.recorder;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Asks the server whether a newer app exists, and offers it. Never interrupts a recording. */
final class Updates {
    static final String SERVER = "https://ahl-task-manager-api.ai-208.workers.dev";

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("app", Context.MODE_PRIVATE);
    }

    static boolean available(Context c) {
        try {
            long mine = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).getLongVersionCode();
            return prefs(c).getLong("latestVersion", 0) > mine;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }

    static String notes(Context c) { return prefs(c).getString("latestNotes", ""); }

    /** Looks in the background. Being offline or finding nothing published is not an error. */
    static void check(Context context, Runnable then) {
        Context c = context.getApplicationContext();
        new Thread(() -> {
            try {
                HttpURLConnection con = (HttpURLConnection) new URL(SERVER + "/app/latest").openConnection();
                con.setConnectTimeout(10_000);
                con.setReadTimeout(10_000);
                try {
                    if (con.getResponseCode() != 200) return;
                    ByteArrayOutputStream text = new ByteArrayOutputStream();
                    try (InputStream in = con.getInputStream()) {
                        byte[] buffer = new byte[2048];
                        for (int n; (n = in.read(buffer)) > 0; ) text.write(buffer, 0, n);
                    }
                    JSONObject latest = new JSONObject(text.toString("UTF-8"));
                    prefs(c).edit().putLong("latestVersion", latest.getLong("versionCode"))
                            .putString("latestNotes", latest.optString("notes")).apply();
                } finally {
                    con.disconnect();
                }
                if (then != null) new android.os.Handler(android.os.Looper.getMainLooper()).post(then);
            } catch (Exception e) {
                AppLog.add(c, "Could not check for an update: " + e.getMessage());
            }
        }).start();
    }

    /** Called when a recording ends: shows the popup, with a notification in case Android holds it back. */
    static void offer(Context c) {
        if (!available(c)) return;
        Intent open = new Intent(c, UpdateActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("update", "App updates", NotificationManager.IMPORTANCE_DEFAULT));
        nm.notify(3, new Notification.Builder(c, "update")
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setContentTitle("AHL Record update ready")
                .setContentText("Tap to update")
                .setContentIntent(PendingIntent.getActivity(c, 3, open, PendingIntent.FLAG_IMMUTABLE))
                .setAutoCancel(true)
                .build());
        try { c.startActivity(open); } catch (RuntimeException e) { AppLog.add(c, "Update popup blocked"); }
    }
}
