import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withVoiceupSession(async session => {
    const month = new URL(req.url).searchParams.get('month') || '';
    const qs = new URLSearchParams({ uid: session.uid });
    if (month) qs.set('month', month);
    const data = await cfApi(`/helpdesk/penalties?${qs.toString()}`);
    return NextResponse.json({ success: true, data });
  });
}
