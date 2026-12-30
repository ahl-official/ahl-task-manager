package com.ahl.recorder;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/** Cuts an AAC (ADTS) file between audio frames, so every piece plays on its own. */
final class Adts {
    static List<long[]> split(File file, int maxBytes) throws IOException {
        List<long[]> parts = new ArrayList<>();
        long length = file.length(), start = 0, pos = 0;
        try (InputStream in = new BufferedInputStream(new FileInputStream(file), 1 << 16)) {
            byte[] h = new byte[7];
            while (pos + 7 <= length) {
                in.mark(8);
                readFully(in, h);
                int frame = ((h[3] & 0x03) << 11) | ((h[4] & 0xFF) << 3) | ((h[5] & 0xFF) >> 5);
                boolean valid = (h[0] & 0xFF) == 0xFF && (h[1] & 0xF0) == 0xF0 && frame >= 7;
                if (!valid) {             // damaged bytes: move on one byte and look again
                    in.reset();
                    skipFully(in, 1);
                    pos++;
                    continue;
                }
                if (pos + frame > length) break;   // half-written last frame
                if (pos + frame - start > maxBytes) {
                    parts.add(new long[] { start, pos - start });
                    start = pos;
                }
                skipFully(in, frame - 7);
                pos += frame;
            }
        }
        if (pos > start) parts.add(new long[] { start, pos - start });
        return parts;
    }

    private static void readFully(InputStream in, byte[] b) throws IOException {
        for (int n = 0; n < b.length; ) {
            int r = in.read(b, n, b.length - n);
            if (r < 0) throw new IOException("Unexpected end of recording");
            n += r;
        }
    }

    private static void skipFully(InputStream in, long count) throws IOException {
        while (count > 0) {
            long s = in.skip(count);
            if (s <= 0) throw new IOException("Unexpected end of recording");
            count -= s;
        }
    }
}
