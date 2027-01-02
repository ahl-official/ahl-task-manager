package com.ahl.recorder;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.IOException;
import java.util.UUID;

/** Records in the foreground, so it carries on with the screen off or another app open. */
public class RecorderService extends Service {
    static final String STOP = "com.ahl.recorder.STOP";
    static volatile String activeId;

    private static final int MAX_MS = 4 * 60 * 60 * 1000;
    private static final long MIN_FREE_BYTES = 200L * 1024 * 1024;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaRecorder recorder;
    private PowerManager.WakeLock wakeLock;
    private RobotView bubble;
    private long startedAt;
    private long lastTapAt;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) finishRecording();
        else if (recorder == null) begin();
        else if (bubble == null) showBubble();   // permission given after recording began
        return START_NOT_STICKY;
    }

    private void begin() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("rec", "Recording", NotificationManager.IMPORTANCE_LOW));
        PendingIntent stop = PendingIntent.getService(this, 0,
                new Intent(this, RecorderService.class).setAction(STOP), PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(this, "rec")
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("Listening to the meeting")
                .setUsesChronometer(true)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder(null, "Stop", stop).build())
                .build();
        try {
            if (Build.VERSION.SDK_INT >= 30) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
            else startForeground(1, n);
            if (RecordStore.dir(this).getUsableSpace() < MIN_FREE_BYTES) throw new IOException("Phone storage is almost full");

            String id = UUID.randomUUID().toString();
            activeId = id;
            JSONObject state = new JSONObject();
            RecordStore.put(state, "createdAt", System.currentTimeMillis());
            RecordStore.write(this, id, state);

            recorder = new MediaRecorder();
            recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            // ADTS has no index at the end, so the file stays usable even if the phone dies mid-meeting.
            recorder.setOutputFormat(MediaRecorder.OutputFormat.AAC_ADTS);
            recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            recorder.setAudioChannels(1);
            recorder.setAudioSamplingRate(16000);
            recorder.setAudioEncodingBitRate(32000);
            recorder.setMaxDuration(MAX_MS);
            recorder.setOutputFile(RecordStore.audio(this, id).getPath());
            recorder.setOnInfoListener((r, what, extra) -> {
                if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_DURATION_REACHED) finishRecording();
            });
            recorder.setOnErrorListener((r, what, extra) -> finishRecording());
            recorder.prepare();
            recorder.start();
            AppLog.add(this, "Recording started");
        } catch (Exception e) {
            AppLog.add(this, "Could not start recording: " + e.getMessage());
            Toast.makeText(this, "Could not start recording: " + e.getMessage(), Toast.LENGTH_LONG).show();
            finishRecording();
            return;
        }
        wakeLock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ahl:record");
        wakeLock.acquire(MAX_MS + 60_000L);
        startedAt = SystemClock.elapsedRealtime();
        showBubble();
        Updates.check(this, null);   // ready to offer when the meeting ends
    }

    private void showBubble() {
        if (!Settings.canDrawOverlays(this)) {
            Toast.makeText(this, "Recording. Allow \"display over other apps\" to see the mic widget.",
                    Toast.LENGTH_LONG).show();
            return;
        }
        float dp = getResources().getDisplayMetrics().density;
        bubble = new RobotView(this);
        bubble.setContentDescription("Listening. Double tap to stop recording, drag to move");

        WindowManager wm = getSystemService(WindowManager.class);
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(
                (int) (RobotView.WIDTH_DP * dp), (int) (RobotView.HEIGHT_DP * dp),
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        // Top right corner; x counts inwards from the right edge.
        p.gravity = Gravity.TOP | Gravity.END;
        p.x = (int) (12 * dp);
        p.y = (int) (48 * dp);
        // Dragging can never push the robot off the screen, where it could not be tapped.
        int maxX = getResources().getDisplayMetrics().widthPixels - p.width;
        int maxY = getResources().getDisplayMetrics().heightPixels - p.height;
        float[] down = new float[4];
        bubble.setOnTouchListener((v, e) -> {
            if (e.getAction() == MotionEvent.ACTION_DOWN) {
                down[0] = e.getRawX(); down[1] = e.getRawY(); down[2] = p.x; down[3] = p.y;
            } else if (e.getAction() == MotionEvent.ACTION_MOVE) {
                p.x = Math.max(0, Math.min(maxX, (int) (down[2] - (e.getRawX() - down[0]))));
                p.y = Math.max(0, Math.min(maxY, (int) (down[3] + e.getRawY() - down[1])));
                wm.updateViewLayout(bubble, p);
            } else if (e.getAction() == MotionEvent.ACTION_UP
                    && Math.hypot(e.getRawX() - down[0], e.getRawY() - down[1]) < 12 * dp) {
                // Two quick taps, so that a stray touch cannot end a meeting.
                long now = SystemClock.elapsedRealtime();
                if (now - lastTapAt <= ViewConfiguration.getDoubleTapTimeout() + 100) finishRecording();
                else Toast.makeText(this, "Tap twice to stop", Toast.LENGTH_SHORT).show();
                lastTapAt = now;
            }
            return true;
        });
        wm.addView(bubble, p);
        tick.run();
    }

    private final Runnable tick = new Runnable() {
        @Override public void run() {
            handler.removeCallbacks(this);
            if (bubble == null) return;
            int amplitude = 0;
            try { if (recorder != null) amplitude = recorder.getMaxAmplitude(); } catch (RuntimeException ignored) { }
            bubble.update(amplitude, (SystemClock.elapsedRealtime() - startedAt) / 1000);
            // Ten frames a second is smooth enough and kind to the battery over a long meeting.
            handler.postDelayed(this, 100);
        }
    };

    private void finishRecording() {
        String id = activeId;
        if (recorder != null) {
            try { recorder.stop(); } catch (RuntimeException ignored) { }
            recorder.release();
            recorder = null;
        }
        activeId = null;
        if (id != null) {
            if (RecordStore.audio(this, id).length() > 0) {
                JSONObject state = RecordStore.read(this, id);
                RecordStore.put(state, "done", true);
                try { RecordStore.write(this, id, state); } catch (IOException ignored) { }
                AppLog.add(this, "Recording saved, " + RecordStore.audio(this, id).length() / 1000 + " KB");
                RecordStore.copyToPhone(getApplicationContext());
                UploadJob.schedule(this);
                Toast.makeText(this, "Recording saved on this phone", Toast.LENGTH_LONG).show();
                Updates.offer(this);
            } else {
                AppLog.add(this, "Recording had no audio");
                RecordStore.audio(this, id).delete();
                new java.io.File(RecordStore.dir(this), id + ".json").delete();
            }
        }
        cleanUp();
        stopForeground(true);
        stopSelf();
    }

    private void cleanUp() {
        handler.removeCallbacks(tick);
        if (bubble != null) getSystemService(WindowManager.class).removeView(bubble);
        bubble = null;
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
    }

    @Override public void onDestroy() {
        if (recorder != null) finishRecording();
        super.onDestroy();
    }
}
