package com.ahl.recorder;

import android.Manifest;
import android.app.Activity;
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

    static String baseUrl(Context c) {
        return c.getSharedPreferences("app", MODE_PRIVATE).getString("url", "https://ahl-task-manager.vercel.app");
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

        button(page, "1. Allow microphone and notifications", () -> requestPermissions(Build.VERSION.SDK_INT >= 33
                ? new String[] { Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS }
                : new String[] { Manifest.permission.RECORD_AUDIO }, 1));
        button(page, "2. Allow the floating bubble", () -> startActivity(new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName()))));
        button(page, "3. Log in", this::login);
        button(page, "Send waiting recordings now", () -> { save(); UploadJob.schedule(this); });

        ScrollView scroll = new ScrollView(this);
        scroll.addView(page);
        setContentView(scroll);
    }

    private void button(LinearLayout page, String label, Runnable action) {
        Button b = new Button(this);
        b.setText(label);
        b.setOnClickListener(v -> action.run());
        page.addView(b);
    }

    private void save() {
        String url = address.getText().toString().trim().replaceAll("/+$", "");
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
                    UploadJob.schedule(MainActivity.this);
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
        Updates.check(this, () -> {
            if (web == null && !updateShown && !isFinishing() && Updates.available(this)) {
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
