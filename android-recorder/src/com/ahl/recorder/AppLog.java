package com.ahl.recorder;

import android.content.Context;
import android.util.Log;

/** Messages for the developer, read from a computer with: adb logcat -s AHL */
final class AppLog {
    static void add(Context c, String message) { Log.i("AHL", message); }
}
