import { NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { createRecorderKey } from '@/lib/utils/recorderKey';

export const dynamic = 'force-dynamic';

// POST /api/drafts/phone-key: a logged-in admin's recorder app asks for its own upload key.
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Sir Voice Drafts are for admins only' }, { status: 403 });
  }
  return NextResponse.json({ success: true, data: { key: createRecorderKey(session.uid) } });
}
