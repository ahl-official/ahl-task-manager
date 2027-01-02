package com.ahl.recorder;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.view.View;
import java.util.Locale;

/**
 * The floating listener: a small robot whose halo and mouth move with the voices in the room,
 * so a glance shows that it is hearing. Drawn in code on a 96 x 116 grid.
 */
final class RobotView extends View {
    static final int WIDTH_DP = 96, HEIGHT_DP = 116;

    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Shader halo = new RadialGradient(48, 50, 48,
            new int[] { 0xCC22D3EE, 0x668B5CF6, 0x008B5CF6 }, new float[] { 0.45f, 0.75f, 1f }, Shader.TileMode.CLAMP);
    private final Shader shell = new LinearGradient(20, 24, 76, 80,
            new int[] { 0xFFFFFFFF, 0xFFC7D2FE }, null, Shader.TileMode.CLAMP);
    private float level;        // 0 quiet .. 1 loud, smoothed
    private long seconds;

    RobotView(Context c) { super(c); }

    /** @param amplitude the loudest sample since the last call, 0 to 32767 */
    void update(int amplitude, long elapsedSeconds) {
        float target = (float) Math.min(1, Math.sqrt(amplitude / 12000.0));
        level += (target - level) * (target > level ? 0.6f : 0.25f);
        seconds = elapsedSeconds;
        invalidate();
    }

    @Override protected void onDraw(Canvas c) {
        float scale = getWidth() / (float) WIDTH_DP;
        c.scale(scale, scale);
        long now = SystemClock.uptimeMillis();
        float breathe = (float) Math.sin(now / 450.0);

        // Halo: grows with the voice.
        paint.setShader(halo);
        c.save();
        float grow = 0.82f + 0.18f * level + 0.02f * breathe;
        c.scale(grow, grow, 48, 50);
        c.drawCircle(48, 50, 48, paint);
        c.restore();
        paint.setShader(null);

        c.save();
        c.translate(0, breathe * 1.5f);   // a gentle hover

        // Antenna; its light blinks red while recording.
        fill(0xFFA5B4FC);
        c.drawRect(46.5f, 14, 49.5f, 26, paint);
        fill(now % 1200 < 700 ? 0xFFF43F5E : 0xFF9F1239);
        c.drawCircle(48, 12, 5, paint);

        // Ears.
        fill(0xFF818CF8);
        c.drawRoundRect(14, 42, 22, 62, 4, 4, paint);
        c.drawRoundRect(74, 42, 82, 62, 4, 4, paint);

        // Head and dark face screen.
        paint.setShader(shell);
        c.drawRoundRect(20, 24, 76, 80, 22, 22, paint);
        paint.setShader(null);
        fill(0xFF111827);
        c.drawRoundRect(27, 33, 69, 72, 15, 15, paint);

        // Eyes, blinking now and then.
        fill(0xFF22D3EE);
        float eye = now % 3800 < 160 ? 1f : 5f + level;
        c.drawRoundRect(35, 47 - eye, 43, 47 + eye, 4, 4, paint);
        c.drawRoundRect(53, 47 - eye, 61, 47 + eye, 4, 4, paint);

        // Mouth: a small sound meter.
        for (int i = 0; i < 5; i++) {
            float wave = 0.55f + 0.45f * (float) Math.abs(Math.sin(now / 110.0 + i * 1.3));
            float half = 1.2f + 5.5f * level * wave;
            float x = 36.5f + i * 5f;
            c.drawRoundRect(x, 62 - half, x + 3, 62 + half, 1.5f, 1.5f, paint);
        }
        c.restore();

        // Timer.
        fill(0xE6111827);
        c.drawRoundRect(18, 92, 78, 112, 10, 10, paint);
        fill(0xFFFFFFFF);
        paint.setTextSize(12);
        paint.setTypeface(Typeface.DEFAULT_BOLD);
        paint.setTextAlign(Paint.Align.CENTER);
        c.drawText(String.format(Locale.US, "%d:%02d:%02d", seconds / 3600, seconds / 60 % 60, seconds % 60), 48, 106.5f, paint);
    }

    private void fill(int colour) { paint.setColor(colour); }
}
