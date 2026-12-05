import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/voiceup/api';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const body = await req.json().catch(() => ({}));
    const data = await cfApi(`/voiceup/issues/${encodeURIComponent(params.id)}/accept`, {
      method: 'POST',
      body: JSON.stringify({
        note: body?.note,
        actorUid: session.uid,
        actorName: session.name,
        actorRole: session.role,
      }),
    });
    return NextResponse.json({ success: true, data });
  });
}
