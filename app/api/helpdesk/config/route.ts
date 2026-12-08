import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  return withVoiceupSession(async () => {
    const data = await cfApi('/helpdesk/config');
    return NextResponse.json({ success: true, data });
  });
}

export async function PUT(req: NextRequest) {
  return withVoiceupSession(async session => {
    if (session.role !== 'admin') {
      return NextResponse.json({ success: false, error: 'Only admin can configure HR Manager' }, { status: 403 });
    }
    const body = await req.json();
    const data = await cfApi('/helpdesk/config', {
      method: 'PUT',
      body: JSON.stringify({
        hrManagerUid: body?.hrManagerUid,
        actorUid: session.uid,
        actorRole: session.role,
      }),
    });
    return NextResponse.json({ success: true, data });
  });
}
