package com.ahl.recorder;

import android.app.Activity;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

/** What the side button opens: start recording, then disappear. */
public class RecordActivity extends Activity {
    private boolean started;

    @Override protected void onResume() {
        super.onResume();
        if (started) return;
        started = true;
        if (!MainActivity.ready(this)) {
            startActivity(new Intent(this, MainActivity.class));
            finish();
            return;
        }
        // Android only lets a microphone service start while something of ours is on screen.
        startForegroundService(new Intent(this, RecorderService.class));
        new Handler(Looper.getMainLooper()).postDelayed(this::finish, 800);
    }
}
