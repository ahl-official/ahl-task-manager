import { NextRequest, NextResponse } from 'next/server';
import { cfApi, withVoiceupSession } from '@/lib/voiceup/api';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const data = await cfApi(
      `/voiceup/issues/${encodeURIComponent(params.id)}?uid=${encodeURIComponent(session.uid)}&role=${encodeURIComponent(session.role)}`,
    );
    return NextResponse.json({ success: true, data });
  });
}
