package com.ahl.recorder;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.webkit.CookieManager;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Sends saved recordings when there is a network. Progress is written after every step, so a
 * dropped connection or a restart carries on where it stopped. The audio stays on the phone
 * until the drafts are saved from it; only then is it removed.
 */
public class UploadJob extends JobService {
    private static final int PART_BYTES = 3_500_000;
    private static final Object LOCK = new Object();

    static void schedule(Context c) {
        JobInfo job = new JobInfo.Builder(1, new ComponentName(c, UploadJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setBackoffCriteria(30_000, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .build();
        c.getSystemService(JobScheduler.class).schedule(job);
    }

    @Override public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            boolean again;
            synchronized (LOCK) { again = sendAll(); }
            jobFinished(params, again);
        }).start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) { return true; }

    /** @return true if something is still waiting and the job should be tried again. */
    private boolean sendAll() {
        RecordStore.tidy(this);
        fetchKey();
        boolean again = false;
        for (String id : RecordStore.ids(this)) {
            if (id.equals(RecorderService.activeId)) continue;
            JSONObject state = RecordStore.read(this, id);
            if (state.optBoolean("uploaded")) continue;
            try {
                if (!send(id, state)) again = true;
            } catch (IOException | JSONException | RuntimeException e) {
                RecordStore.put(state, "message", "Waiting to retry: " + e.getMessage());
                AppLog.add(this, "Failed: " + e.getMessage());
                again = true;
            }
            try { RecordStore.write(this, id, state); } catch (IOException ignored) { again = true; }
        }
        return again;
    }

    /**
     * Once logged in, swaps the 14-day login for this phone's own upload key, so recordings keep
     * sending after the login ends. If it cannot be fetched now, the login is used and it is tried again.
     */
    private void fetchKey() {
        String base = MainActivity.baseUrl(this);
        if (MainActivity.phoneKey(this) != null || base.isEmpty()
                || CookieManager.getInstance().getCookie(base) == null) return;
        try {
            Reply reply = post(base + "/api/drafts/phone-key", "application/json", new byte[0]);
            if (reply.status != 200) return;
            MainActivity.setPhoneKey(this, reply.body.getJSONObject("data").getString("key"));
            AppLog.add(this, "This phone now has its own upload key");
        } catch (IOException | JSONException e) {
            AppLog.add(this, "Could not get the upload key yet: " + e.getMessage());
        }
    }

    private boolean send(String id, JSONObject state) throws IOException, JSONException {
        String base = MainActivity.baseUrl(this);
        if (base.isEmpty()) throw new IOException("Set the Task Manager address");

        JSONArray parts = state.optJSONArray("parts");
        if (parts == null || parts.length() == 0) {
            parts = new JSONArray();
            for (long[] p : Adts.split(RecordStore.audio(this, id), PART_BYTES)) {
                parts.put(new JSONObject().put("offset", p[0]).put("length", p[1]));
            }
            if (parts.length() == 0) throw new IOException("The recording has no readable audio");
            state.put("parts", parts);
        }

        long createdAt = state.optLong("createdAt");
        JSONArray ids = new JSONArray();
        for (int i = 0; i < parts.length(); i++) {
            JSONObject part = parts.getJSONObject(i);
            if (!part.has("transcriptId")) {
                state.put("message", "Uploading part " + (i + 1) + " of " + parts.length());
                RecordStore.write(this, id, state);
                byte[] bytes = new byte[part.getInt("length")];
                try (RandomAccessFile file = new RandomAccessFile(RecordStore.audio(this, id), "r")) {
                    file.seek(part.getLong("offset"));
                    file.readFully(bytes);
                }
                AppLog.add(this, "Sending part " + (i + 1) + " of " + parts.length());
                Reply reply = post(base + "/api/drafts/parts?recordingId=" + id + "&part=" + i + "&createdAt=" + createdAt,
                        "application/octet-stream", bytes);
                if (reply.status != 201) return problem(state, reply);
                part.put("transcriptId", reply.body.getJSONObject("data").getString("transcriptId"));
                RecordStore.write(this, id, state);
            }
            ids.put(part.getString("transcriptId"));
        }

        byte[] body = new JSONObject().put("recordingId", id).put("transcriptIds", ids)
                .toString().getBytes(StandardCharsets.UTF_8);
        Reply reply = post(base + "/api/drafts/finish", "application/json", body);
        if (reply.status == 200 || reply.status == 201) {
            int count = reply.body.getJSONObject("data").getInt("count");
            String message = count == 0 ? "Sent. No tasks found, so the audio is kept in Music/AHL Recordings"
                    : "Sent. " + count + " tasks are in Sir Voice Drafts";
            state.put("uploaded", true).put("uploadedAt", System.currentTimeMillis()).put("message", message)
                    .put("bytes", RecordStore.audio(this, id).length());
            // Record success first: if the phone dies here, nothing is sent twice.
            RecordStore.write(this, id, state);
            // Finding nothing may itself be a failure, so that audio is not thrown away.
            if (count > 0) RecordStore.removeAudio(this, id);
            AppLog.add(this, message + (count > 0 ? ". Removed from phone" : ""));
            notifyUser(message);
            return true;
        }
        if (reply.status == 202) {
            state.put("message", "Uploaded. Waiting for transcription");
            AppLog.add(this, "Waiting for transcription");
            return false;
        }
        if (reply.status == 422) {
            // Send only the failed parts again, from the copy on the phone.
            String failed = String.valueOf(reply.body.optJSONArray("failedIds"));
            for (int i = 0; i < parts.length(); i++) {
                JSONObject part = parts.getJSONObject(i);
                if (failed.contains("\"" + part.optString("transcriptId") + "\"")) part.remove("transcriptId");
            }
        }
        return problem(state, reply);
    }

    private boolean problem(JSONObject state, Reply reply) throws JSONException {
        boolean login = reply.status == 401 || reply.status == 403 || (reply.status >= 300 && reply.status < 400);
        String message = login ? "Log in again to send this recording"
                : "Waiting to retry: " + reply.body.optString("error", "server replied " + reply.status);
        if (login) notifyUser(message);
        AppLog.add(this, message + " (status " + reply.status + ")");
        state.put("message", message);
        return false;
    }

    private static final class Reply {
        int status;
        JSONObject body = new JSONObject();
    }

    private Reply post(String address, String type, byte[] bytes) throws IOException {
        HttpURLConnection con = (HttpURLConnection) new URL(address).openConnection();
        try {
            con.setRequestMethod("POST");
            con.setInstanceFollowRedirects(false);
            con.setConnectTimeout(20_000);
            con.setReadTimeout(90_000);
            con.setDoOutput(true);
            con.setFixedLengthStreamingMode(bytes.length);
            con.setRequestProperty("Content-Type", type);
            String cookie = CookieManager.getInstance().getCookie(address);
            if (cookie != null) con.setRequestProperty("Cookie", cookie);
            String key = MainActivity.phoneKey(this);
            if (key != null) con.setRequestProperty("Authorization", "Bearer " + key);
            Reply reply = new Reply();
            try {
                try (OutputStream out = con.getOutputStream()) { out.write(bytes); }
                reply.status = con.getResponseCode();
            } catch (IOException e) {
                throw new IOException("Cannot reach " + new URL(address).getAuthority() + " (" + e.getMessage() + ")");
            }
            try (InputStream in = reply.status < 400 ? con.getInputStream() : con.getErrorStream()) {
                if (in != null) {
                    java.io.ByteArrayOutputStream text = new java.io.ByteArrayOutputStream();
                    byte[] buffer = new byte[8192];
                    for (int n; (n = in.read(buffer)) > 0; ) text.write(buffer, 0, n);
                    try { reply.body = new JSONObject(text.toString("UTF-8")); } catch (JSONException ignored) { }
                }
            }
            return reply;
        } finally {
            con.disconnect();
        }
    }

    private void notifyUser(String message) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("up", "Uploads", NotificationManager.IMPORTANCE_DEFAULT));
        nm.notify(2, new Notification.Builder(this, "up")
                .setSmallIcon(android.R.drawable.stat_sys_upload_done)
                .setContentTitle("AHL Record")
                // Tapping opens setup, which is where to log in again.
                .setContentIntent(android.app.PendingIntent.getActivity(this, 0,
                        new android.content.Intent(this, MainActivity.class), android.app.PendingIntent.FLAG_IMMUTABLE))
                .setAutoCancel(true)
                .setContentText(message)
                .build());
    }
}
