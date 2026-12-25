import { randomUUID } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { ASSEMBLYAI_API_KEY, transcribeAudio } from '@/lib/assemblyai';
import { cfApi } from '@/lib/cloudflare/api';
import { adminGetAllUsers } from '@/lib/firebase/users';
import { extractDrafts } from '@/lib/drafts/extract';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Vercel rejects request bodies above 4.5 MB.
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

// One recording can mix English, Hindi and Marathi. This model switches between them;
// plain language detection would transcribe everything as a single language.
const MIXED_SPEECH = { speech_models: ['assemblyai-stt-3-7'], language_codes: ['en', 'hi', 'mr'] };

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export async function GET() {
  const session = await getSession();
  if (!session) return fail('Unauthorized', 401);
  if (session.role !== 'admin') return fail('Voice drafts are for admins only', 403);

  try {
    const drafts = await cfApi('/drafts');
    return NextResponse.json({ success: true, data: drafts });
  } catch (err: any) {
    console.error('GET /api/drafts error', err);
    return fail(err.message ?? 'Failed to load drafts', 500);
  }
}

// POST /api/drafts: audio recording in, draft tasks saved. Nobody is notified.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return fail('Unauthorized', 401);
  if (session.role !== 'admin') return fail('Voice drafts are for admins only', 403);
  if (!ASSEMBLYAI_API_KEY) return fail('AssemblyAI API key is not configured', 500);

  try {
    const audio = (await req.formData()).get('audio');
    if (!(audio instanceof File)) return fail('Audio recording is required', 400);
    if (audio.size > MAX_AUDIO_BYTES) return fail('Recording is too long. Please record in shorter parts.', 400);

    const users = await adminGetAllUsers();
    const team = users.filter(user => user.isActive !== false).map(user => ({ uid: user.uid, name: user.name }));

    const transcript = await transcribeAudio(audio, MIXED_SPEECH);
    if (!transcript.text) return fail('No speech was detected in the recording', 400);

    const drafts = await extractDrafts(transcript, team, session.uid);
    await cfApi('/drafts', {
      method: 'POST',
      body: JSON.stringify({ createdBy: session.uid, batchId: randomUUID(), transcript: transcript.text, drafts }),
    });

    return NextResponse.json({ success: true, data: { count: drafts.length } }, { status: 201 });
  } catch (err: any) {
    console.error('POST /api/drafts error', err);
    return fail(err.message ?? 'Failed to make drafts from the recording', 500);
  }
}
