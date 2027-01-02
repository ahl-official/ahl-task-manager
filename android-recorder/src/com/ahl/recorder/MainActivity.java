package com.ahl.recorder;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;

/** Set-up and login. Has no icon of its own: AHL Record opens it when needed. */
public class MainActivity extends Activity {
    private EditText address;
    private WebView web;
    private boolean updateShown;
    // First-run popups: which one is open, and what has been tried or put off this time.
    private AlertDialog popup;
    private boolean micDenied, overlayAsked, loginOffered, guidedLogin, putOff;

    static String baseUrl(Context c) {
        return c.getSharedPreferences("app", MODE_PRIVATE).getString("url", "https://ahl-task-manager.vercel.app");
    }

    static String phoneKey(Context c) {
        return c.getSharedPreferences("app", MODE_PRIVATE).getString("key", null);
    }

    static void setPhoneKey(Context c, String key) {
        c.getSharedPreferences("app", MODE_PRIVATE).edit().putString("key", key).apply();
    }

    static boolean ready(Context c) {
        return !baseUrl(c).isEmpty()
                && c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setPadding(48, 96, 48, 48);

        address = new EditText(this);
        address.setHint("Task Manager address, e.g. https://…");
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setText(baseUrl(this));
        page.addView(address);

        button(page, "Log in", this::login);
        button(page, "Check permissions", () -> { putOff = micDenied = overlayAsked = false; guide(); });
        button(page, "Send waiting recordings now", () -> { save(); UploadJob.schedule(this); });

        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
    }

    /** Walks a new install through what it needs, one popup at a time. */
    private void guide() {
        if (web != null || putOff || isFinishing() || (popup != null && popup.isShowing())) return;
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            if (micDenied) {
                // Android stops showing its own popup after a refusal, so only Settings is left.
                ask("Microphone is off", "AHL Record cannot record without it. In the next screen, open "
                        + "Permissions and allow Microphone.", "Open settings",
                        () -> startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri())));
            } else {
                ask("Allow recording", "AHL Record needs the microphone to hear the meeting, and "
                        + "notifications to tell you when tasks are sent.", "Continue",
                        () -> requestPermissions(Build.VERSION.SDK_INT >= 33
                                ? new String[] { Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS }
                                : new String[] { Manifest.permission.RECORD_AUDIO }, 1));
            }
        // Android Go phones block this setting, so there is nothing to send them to.
        } else if (!overlayAsked && !Settings.canDrawOverlays(this)
                && !getSystemService(ActivityManager.class).isLowRamDevice()) {
            ask("Show the floating robot", "It shows that the meeting is being recorded. In the next screen, "
                    + "turn it on for AHL Record, then press back.", "Open settings", () -> {
                overlayAsked = true;
                startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, packageUri()));
            });
        } else if (!loginOffered && !loggedIn()) {
            loginOffered = guidedLogin = true;
            login();
        }
    }

    private void ask(String title, String message, String yes, Runnable then) {
        popup = new AlertDialog.Builder(this)
                .setTitle(title)
                .setMessage(message)
                .setCancelable(false)
                .setPositiveButton(yes, (d, w) -> then.run())
                .setNegativeButton("Later", (d, w) -> putOff = true)
                .show();
    }

    private Uri packageUri() { return Uri.parse("package:" + getPackageName()); }

    private boolean loggedIn() {
        if (phoneKey(this) != null) return true;
        String cookie = CookieManager.getInstance().getCookie(baseUrl(this));
        return cookie != null && cookie.contains("ahl_session=");
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        micDenied = checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED;
    }

    private void button(LinearLayout page, String label, Runnable action) {
        Button b = new Button(this);
        b.setText(label);
        b.setOnClickListener(v -> action.run());
        page.addView(b);
    }

    private void save() {
        String url = address.getText().toString().trim().replaceAll("/+$", "");
        if (!url.equals(baseUrl(this))) setPhoneKey(this, null);
        getSharedPreferences("app", MODE_PRIVATE).edit().putString("url", url).apply();
    }

    private void login() {
        save();
        if (baseUrl(this).isEmpty()) return;
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                String cookie = CookieManager.getInstance().getCookie(url);
                if (cookie != null && cookie.contains("ahl_session=")) {
                    CookieManager.getInstance().flush();
                    // A new login gets a new key, which replaces one that has stopped working.
                    if (!url.contains("/login")) setPhoneKey(MainActivity.this, null);
                    UploadJob.schedule(MainActivity.this);
                    if (guidedLogin && !url.contains("/login")) {
                        guidedLogin = false;
                        new AlertDialog.Builder(MainActivity.this)
                                .setTitle("All set")
                                .setMessage("Tap AHL Record, or press the side button twice, to start recording.")
                                .setCancelable(false)
                                .setPositiveButton("Done", (d, w) -> finish())
                                .show();
                    }
                }
            }
        });
        web.loadUrl(baseUrl(this) + "/login");
        setContentView(web);
    }

    @Override protected void onResume() {
        super.onResume();
        RecordStore.tidy(this);
        RecordStore.copyToPhone(getApplicationContext());
        UploadJob.schedule(this);
        guide();
        Updates.check(this, () -> {
            if (web == null && (popup == null || !popup.isShowing()) && !updateShown && !isFinishing() && Updates.available(this)) {
                updateShown = true;
                startActivity(new Intent(this, UpdateActivity.class));
            }
        });
    }

    @Override protected void onPause() {
        if (web == null) save();
        super.onPause();
    }

    @Override public void onBackPressed() {
        if (web != null) { web = null; recreate(); }
        else super.onBackPressed();
    }
}
