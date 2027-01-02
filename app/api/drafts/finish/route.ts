import { NextRequest, NextResponse } from 'next/server';
import { getUploader } from '@/lib/utils/recorderKey';
import { getTranscript } from '@/lib/assemblyai';
import { cfApi } from '@/lib/cloudflare/api';
import { adminGetAllUsers } from '@/lib/firebase/users';
import { extractMeetingDrafts } from '@/lib/drafts/extract';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

// POST /api/drafts/finish { recordingId, transcriptIds }: once every part is transcribed,
// pull out the tasks and save them. Safe to call again: a recording is saved only once.
// 202 means "not ready, ask again"; only 200 and 201 mean the phone's copy is in the drafts.
export async function POST(req: NextRequest) {
  const session = await getUploader(req);
  if (!session) return fail('Unauthorized', 401);
  if (session.role !== 'admin') return fail("Sir Voice Drafts are for admins only", 403);

  const body = await req.json().catch(() => ({}));
  const recordingId = String(body.recordingId ?? '');
  const ids: string[] = Array.isArray(body.transcriptIds) ? body.transcriptIds.map(String) : [];
  if (!/^[\w-]{8,64}$/.test(recordingId) || !ids.length || ids.length > 60) {
    return fail('recordingId and 1-60 transcriptIds are required', 400);
  }

  try {
    const saved = await cfApi<{ count: number }>(`/drafts/batch/${recordingId}`);
    if (saved.count) return NextResponse.json({ success: true, data: { count: saved.count } });

    const parts = await Promise.all(ids.map(id => getTranscript(id)));
    const failedIds = ids.filter((_, i) => parts[i].status === 'error');
    if (failedIds.length) {
      return NextResponse.json({ success: false, error: 'Part of the recording could not be transcribed', failedIds }, { status: 422 });
    }
    if (parts.some(part => part.status !== 'completed')) {
      return NextResponse.json({ success: true, pending: true }, { status: 202 });
    }

    const transcript = parts.map(part => String(part.text ?? '').trim()).filter(Boolean).join(' ');
    if (!transcript) return NextResponse.json({ success: true, data: { count: 0 } });

    const users = await adminGetAllUsers();
    const team = users.filter(user => user.isActive !== false).map(user => ({ uid: user.uid, name: user.name }));
    const drafts = await extractMeetingDrafts(transcript, team, session.uid);
    if (!drafts.length) return NextResponse.json({ success: true, data: { count: 0 } });

    await cfApi('/drafts', {
      method: 'POST',
      // Every draft row carries the transcript, so keep it short enough for the database.
      body: JSON.stringify({ createdBy: session.uid, batchId: recordingId, transcript: transcript.slice(0, 4000), drafts }),
    });
    return NextResponse.json({ success: true, data: { count: drafts.length } }, { status: 201 });
  } catch (err: any) {
    console.error('POST /api/drafts/finish error', err);
    return fail(err.message ?? 'Failed to make drafts from the recording', 502);
  }
}
