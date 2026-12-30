// AssemblyAI transcription, shared by the voice-note and voice-draft routes.
export const ASSEMBLYAI_API_KEY = process.env.ASSEMBLYAI_API_KEY ?? '';
export const ASSEMBLYAI_API_URL = 'https://api.assemblyai.com';
export const ASSEMBLYAI_LLM_URL = 'https://llm-gateway.assemblyai.com/v1/chat/completions';
const MAX_POLLS = 45;
const POLL_DELAY_MS = 1500;

function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function readAssemblyResponse(res: Response) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { error: text };
  }
}

export async function assemblyFetch(url: string, init: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: ASSEMBLYAI_API_KEY,
      ...(init.headers ?? {}),
    },
  });
  const body = await readAssemblyResponse(res);
  if (!res.ok) {
    const message = body?.error?.message ?? body?.error ?? `AssemblyAI request failed (${res.status})`;
    throw new Error(message);
  }
  return body;
}

// Uploads audio and starts a transcription job; returns its id without waiting.
export async function submitAudio(audioBuffer: ArrayBuffer, language: Record<string, unknown>) {
  const upload = await assemblyFetch(`${ASSEMBLYAI_API_URL}/v2/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: audioBuffer,
  });

  const transcript = await assemblyFetch(`${ASSEMBLYAI_API_URL}/v2/transcript`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audio_url: upload.upload_url,
      ...language,
      punctuate: true,
      format_text: true,
    }),
  });

  return String(transcript.id);
}

export function getTranscript(id: string) {
  return assemblyFetch(`${ASSEMBLYAI_API_URL}/v2/transcript/${encodeURIComponent(id)}`, { method: 'GET' });
}

export async function transcribeAudio(
  audio: File,
  language: Record<string, unknown> = { language_detection: true },
) {
  const id = await submitAudio(await audio.arrayBuffer(), language);

  for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
    const latest = await getTranscript(id);

    if (latest.status === 'completed') {
      return {
        transcriptId: latest.id,
        text: String(latest.text ?? '').trim(),
      };
    }

    if (latest.status === 'error') {
      throw new Error(latest.error ?? 'AssemblyAI transcription failed');
    }

    await sleep(POLL_DELAY_MS);
  }

  throw new Error('Transcription is taking longer than expected. Please try a shorter recording.');
}
