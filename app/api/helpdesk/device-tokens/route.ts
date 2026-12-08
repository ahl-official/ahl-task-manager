import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  return withVoiceupSession(async session => {
    const body = await req.json().catch(() => ({}));
    const data = await cfApi('/helpdesk/device-tokens', {
      method: 'POST',
      body: JSON.stringify({
        actorUid: session.uid,
        token: body?.token,
        platform: body?.platform || 'android',
      }),
    });
    return NextResponse.json({ success: true, data });
  });
}

export async function DELETE(req: NextRequest) {
  return withVoiceupSession(async session => {
    const body = await req.json().catch(() => ({}));
    const data = await cfApi('/helpdesk/device-tokens', {
      method: 'DELETE',
      body: JSON.stringify({
        actorUid: session.uid,
        token: body?.token,
      }),
    });
    return NextResponse.json({ success: true, data });
  });
}
