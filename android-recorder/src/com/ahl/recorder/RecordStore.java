package com.ahl.recorder;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.provider.MediaStore;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/** Each recording is an audio file plus a small state file, both in the phone's storage. */
final class RecordStore {
    private static final long KEEP_AFTER_UPLOAD_MS = 7L * 24 * 60 * 60 * 1000;

    static File dir(Context c) {
        File d = new File(c.getFilesDir(), "recordings");
        d.mkdirs();
        return d;
    }

    static File audio(Context c, String id) { return new File(dir(c), id + ".aac"); }

    private static File state(Context c, String id) { return new File(dir(c), id + ".json"); }

    static synchronized JSONObject read(Context c, String id) {
        try {
            return new JSONObject(new String(Files.readAllBytes(state(c, id).toPath()), StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            // A missing or damaged state file must never hide the audio: start its state again.
            JSONObject fresh = new JSONObject();
            put(fresh, "createdAt", audio(c, id).lastModified());
            put(fresh, "parts", new JSONArray());
            return fresh;
        }
    }

    static synchronized void write(Context c, String id, JSONObject value) throws IOException {
        File tmp = new File(dir(c), id + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(value.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
        if (!tmp.renameTo(state(c, id))) throw new IOException("Could not save recording state");
    }

    static List<String> ids(Context c) {
        List<String> ids = new ArrayList<>();
        File[] files = dir(c).listFiles((d, name) -> name.endsWith(".aac"));
        if (files != null) for (File f : files) ids.add(f.getName().substring(0, f.getName().length() - 4));
        return ids;
    }

    /** Every recording the list should show, including sent ones whose audio has been removed. */
    static List<String> history(Context c) {
        List<String> ids = ids(c);
        File[] files = dir(c).listFiles((d, name) -> name.endsWith(".json"));
        if (files != null) for (File f : files) {
            String id = f.getName().substring(0, f.getName().length() - 5);
            if (!ids.contains(id)) ids.add(id);
        }
        ids.sort((a, b) -> Long.compare(read(c, b).optLong("createdAt"), read(c, a).optLong("createdAt")));
        return ids;
    }

    /** Marks recordings cut short by a crash or restart as finished, and clears old uploaded ones. */
    static void tidy(Context c) {
        for (String id : history(c)) {
            if (id.equals(RecorderService.activeId)) continue;
            JSONObject s = read(c, id);
            if (s.optBoolean("uploaded")) {
                if (System.currentTimeMillis() - s.optLong("uploadedAt") > KEEP_AFTER_UPLOAD_MS) {
                    audio(c, id).delete();
                    state(c, id).delete();
                    new File(dir(c), id + ".copied").delete();
                }
            } else if (!s.optBoolean("done") && audio(c, id).exists()) {
                put(s, "done", true);
                try { write(c, id, s); } catch (IOException ignored) { }
            }
        }
    }

    private static final Object COPY_LOCK = new Object();

    /** Removes the audio from the phone. Only for recordings the server has confirmed it holds. */
    static void removeAudio(Context c, String id) {
        synchronized (COPY_LOCK) {
            File marker = new File(dir(c), id + ".copied");
            try {
                String uri = new String(Files.readAllBytes(marker.toPath()), StandardCharsets.UTF_8);
                if (!uri.isEmpty()) c.getContentResolver().delete(Uri.parse(uri), null, null);
            } catch (IOException | RuntimeException e) {
                AppLog.add(c, "No copy in Music to remove: " + e.getClass().getSimpleName());
            }
            marker.delete();
            audio(c, id).delete();
        }
    }

    /**
     * Until a recording has reached the server, keeps a copy in Music/AHL Recordings, where the
     * Files app shows it and uninstalling this app cannot remove it.
     */
    static void copyToPhone(Context c) {
        new Thread(() -> {
            synchronized (COPY_LOCK) {
                for (String id : ids(c)) {
                    File marker = new File(dir(c), id + ".copied");
                    JSONObject s = read(c, id);
                    if (marker.exists() || !s.optBoolean("done") || s.optBoolean("uploaded")) continue;
                    try {
                        Uri uri = copy(c, id);
                        Files.write(marker.toPath(), uri.toString().getBytes(StandardCharsets.UTF_8));
                    } catch (IOException | RuntimeException e) {
                        AppLog.add(c, "Could not copy to Music: " + e.getMessage());   // tried again next time
                    }
                }
            }
        }).start();
    }

    private static Uri copy(Context c, String id) throws IOException {
        ContentResolver resolver = c.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, "Meeting "
                + new SimpleDateFormat("yyyy-MM-dd HH-mm-ss", Locale.US).format(new Date(read(c, id).optLong("createdAt"))) + ".aac");
        values.put(MediaStore.MediaColumns.MIME_TYPE, "audio/aac");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, "Music/AHL Recordings");
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) throw new IOException("Phone did not accept the file");
        try (OutputStream out = resolver.openOutputStream(uri)) {
            Files.copy(audio(c, id).toPath(), out);
        } catch (IOException | RuntimeException e) {
            resolver.delete(uri, null, null);
            throw e;
        }
        values.clear();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(uri, values, null, null);
        return uri;
    }

    static void put(JSONObject o, String key, Object value) {
        try { o.put(key, value); } catch (JSONException e) { throw new IllegalStateException(e); }
    }
}
