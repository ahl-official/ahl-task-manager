import { NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { isHelpdeskAdminUid } from '@/lib/utils/access';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({
    success: true,
    data: {
      user: {
        ...session,
        isHelpdeskAdmin: isHelpdeskAdminUid(session.uid),
      },
    },
  });
}
