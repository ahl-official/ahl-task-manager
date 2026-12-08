import { NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/helpdesk/api';

export const dynamic = 'force-dynamic';

export async function GET() {
  return withVoiceupSession(async session => {
    const data = await cfApi(`/helpdesk/issues/my?uid=${encodeURIComponent(session.uid)}`);
    return NextResponse.json({ success: true, data });
  });
}
