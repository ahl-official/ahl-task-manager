import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const body = await req.json();
    const data = await cfApi(`/helpdesk/issues/${encodeURIComponent(params.id)}/assign`, {
      method: 'POST',
      body: JSON.stringify({
        assigneeUid: body?.assigneeUid,
        actorUid: session.uid,
        actorName: session.name,
        actorRole: session.role,
      }),
    });
    return NextResponse.json({ success: true, data });
  });
}
