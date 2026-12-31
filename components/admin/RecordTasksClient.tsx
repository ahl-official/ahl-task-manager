'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Mic, Square, X } from 'lucide-react';

// 32 kbit/s is clear enough for speech and keeps 15 minutes under the upload limit.
const BITS_PER_SECOND = 32_000;
const MAX_SECONDS = 15 * 60;

type Phase = 'idle' | 'starting' | 'recording' | 'sending' | 'failed';

export default function RecordTasksClient() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('idle');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const audioRef = useRef<Blob | null>(null);
  const cancelledRef = useRef(false);
  const busyRef = useRef(false);

  const send = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    setPhase('sending');
    setError('');
    try {
      const form = new FormData();
      form.append('audio', audio, 'tasks.webm');
      const res = await fetch('/api/drafts', { method: 'POST', body: form });
      const data = await res.json().catch(() => ({ success: false, error: `Upload failed (${res.status})` }));
      if (!data.success) throw new Error(data.error);
      audioRef.current = null;
      router.push('/admin/drafts');
    } catch (err: any) {
      setError(err.message ?? 'Could not send the recording');
      setPhase('failed');
    }
  }, [router]);

  const start = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setError('');
    setPhase('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, { audioBitsPerSecond: BITS_PER_SECOND });
      const chunks: Blob[] = [];
      cancelledRef.current = false;
      recorder.ondataavailable = event => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        busyRef.current = false;
        stream.getTracks().forEach(track => track.stop());
        if (cancelledRef.current) return setPhase('idle');
        audioRef.current = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        void send();
      };
      recorderRef.current = recorder;
      recorder.start(1000);
      setSeconds(0);
      setPhase('recording');
    } catch {
      busyRef.current = false;
      setError('Could not use the microphone. Allow microphone access, then tap the button.');
      setPhase('idle');
    }
  }, [send]);

  const stop = useCallback((cancel = false) => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    cancelledRef.current = cancel;
    recorder.stop();
  }, []);

  // Recording begins as soon as the screen opens (from the side key).
  useEffect(() => {
    void start();
    return () => stop(true);
  }, [start, stop]);

  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => setSeconds(value => value + 1), 1000);
    // Keep the screen on: a locked screen can cut the recording off.
    let lock: { release(): Promise<void> } | null = null;
    (navigator as any).wakeLock?.request('screen').then((value: any) => { lock = value; }).catch(() => {});
    return () => {
      clearInterval(timer);
      void lock?.release();
    };
  }, [phase]);

  useEffect(() => {
    if (seconds >= MAX_SECONDS) stop();
  }, [seconds, stop]);

  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-6 p-6 bg-gray-50 text-center">
      <h1 className="text-xl font-semibold text-gray-900">Record Tasks</h1>

      {phase === 'sending' ? (
        <>
          <Loader2 size={64} className="animate-spin text-brand-600" />
          <p className="text-sm text-gray-500">Making draft tasks. Keep this open.</p>
        </>
      ) : phase === 'recording' ? (
        <>
          <p className="text-4xl font-semibold tabular-nums text-gray-900">{clock}</p>
          <button type="button" onClick={() => stop()} aria-label="Stop and make drafts"
            className="w-40 h-40 rounded-full bg-red-600 text-white flex items-center justify-center shadow-card animate-pulse">
            <Square size={56} fill="currentColor" />
          </button>
          <p className="text-sm text-gray-500">Say what to do, who should do it and by when. Tap to finish.</p>
          <button type="button" className="btn-ghost" onClick={() => stop(true)}><X size={16} /> Cancel</button>
        </>
      ) : phase === 'failed' ? (
        <>
          <p className="text-sm text-red-600">{error}</p>
          <button type="button" className="btn-primary" onClick={() => void send()}>Send again</button>
          <button type="button" className="btn-ghost" onClick={() => { audioRef.current = null; setPhase('idle'); }}>
            Delete this recording
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={() => void start()} disabled={phase === 'starting'} aria-label="Start recording"
            className="w-40 h-40 rounded-full bg-brand-600 text-white flex items-center justify-center shadow-card disabled:opacity-50">
            <Mic size={56} />
          </button>
          <p className="text-sm text-gray-500">{error || 'Tap to record'}</p>
        </>
      )}

      {(phase === 'idle' || phase === 'failed') && (
        <Link href="/admin/drafts" className="btn-secondary">View Sir Voice Drafts</Link>
      )}
    </main>
  );
}
