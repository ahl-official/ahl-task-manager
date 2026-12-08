import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';
import { dispatchVoiceupPush } from '@/lib/helpdesk/push';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const body = await req.json();
    const data = await cfApi(`/helpdesk/issues/${encodeURIComponent(params.id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({
        reason: body?.reason,
        actorUid: session.uid,
        actorName: session.name,
        actorRole: session.role,
      }),
    });
    await dispatchVoiceupPush(params.id, 'issue_rejected').catch(err => {
      console.error('[VoiceUp Push] Reject push error:', err);
    });

    return NextResponse.json({ success: true, data });
  });
}
