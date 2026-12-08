import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const data = await cfApi(
      `/helpdesk/issues/${encodeURIComponent(params.id)}?uid=${encodeURIComponent(session.uid)}&role=${encodeURIComponent(session.role)}`,
    );
    return NextResponse.json({ success: true, data });
  });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const data = await cfApi(`/helpdesk/issues/${encodeURIComponent(params.id)}`, {
      method: 'DELETE',
      body: JSON.stringify({
        actorUid: session.uid,
        actorName: session.name,
      }),
    });
    return NextResponse.json({ success: true, data });
  });
}
