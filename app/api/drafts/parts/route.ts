import { NextRequest, NextResponse } from 'next/server';
import { getUploader } from '@/lib/utils/recorderKey';
import { ASSEMBLYAI_API_KEY, submitAudio } from '@/lib/assemblyai';
import { MIXED_SPEECH } from '@/lib/drafts/speech';
import { cfRaw } from '@/lib/cloudflare/api';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Vercel rejects request bodies above 4.5 MB.
const MAX_PART_BYTES = 4 * 1024 * 1024;

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

// POST /api/drafts/parts?recordingId=&part=&createdAt=: one piece of a recording as the raw body.
// Saves the audio first, then starts its transcription and returns the id for the phone to keep.
// The phone deletes its copy only after this has worked for every part.
export async function POST(req: NextRequest) {
  const session = await getUploader(req);
  if (!session) return fail('Unauthorized', 401);
  if (session.role !== 'admin') return fail("Sir Voice Drafts are for admins only", 403);
  if (!ASSEMBLYAI_API_KEY) return fail('AssemblyAI API key is not configured', 500);

  const recordingId = req.nextUrl.searchParams.get('recordingId') ?? '';
  const part = req.nextUrl.searchParams.get('part') ?? '';
  const createdAt = Number(req.nextUrl.searchParams.get('createdAt')) || Date.now();
  // Older copies of the phone app send no id; refusing them keeps their audio on the phone.
  if (!/^[\w-]{8,64}$/.test(recordingId) || !/^\d{1,3}$/.test(part)) return fail('Update the recorder app', 400);

  try {
    const audio = await req.arrayBuffer();
    if (!audio.byteLength || audio.byteLength > MAX_PART_BYTES) return fail('Each part must be 1 byte to 4 MB', 400);
    const saved = await cfRaw(`/recordings/${recordingId}/parts/${part}?createdAt=${createdAt}`, {
      method: 'PUT',
      headers: { 'content-type': 'audio/aac' },
      body: audio,
    });
    if (!saved.ok) {
      const reason = (await saved.json().catch(() => ({}))).error ?? `server replied ${saved.status}`;
      return fail(`Could not save the recording: ${reason}`, 502);
    }
    const transcriptId = await submitAudio(audio, MIXED_SPEECH);
    return NextResponse.json({ success: true, data: { transcriptId } }, { status: 201 });
  } catch (err: any) {
    console.error('POST /api/drafts/parts error', err);
    return fail(err.message ?? 'Failed to send this part for transcription', 502);
  }
}
