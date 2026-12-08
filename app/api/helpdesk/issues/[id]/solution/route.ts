import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';
import { dispatchVoiceupPush } from '@/lib/helpdesk/push';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const body = await req.json();
    const data = await cfApi(`/helpdesk/issues/${encodeURIComponent(params.id)}/solution`, {
      method: 'POST',
      body: JSON.stringify({
        solution: body?.solution,
        actorUid: session.uid,
        actorName: session.name,
        actorRole: session.role,
      }),
    });
    await dispatchVoiceupPush(params.id, 'solution_proposed').catch(err => {
      console.error('[VoiceUp Push] Solution push error:', err);
    });

    return NextResponse.json({ success: true, data });
  });
}
