package com.ahl.recorder;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

/** The update popup. Downloading and installing is left to the browser and Android. */
public class UpdateActivity extends Activity {
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        String notes = Updates.notes(this);
        new AlertDialog.Builder(this)
                .setTitle("Update AHL Record")
                .setMessage("A new version is ready." + (notes.isEmpty() ? "" : "\n\n" + notes)
                        + "\n\nTap Update, then open the downloaded file and tap Install.")
                .setPositiveButton("Update", (d, w) -> startActivity(new Intent(Intent.ACTION_VIEW,
                        Uri.parse(Updates.SERVER + "/app/ahl-record.apk"))))
                .setNegativeButton("Later", null)
                .setOnDismissListener(d -> finish())
                .show();
    }
}
