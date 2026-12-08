import { NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';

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
        isHelpdeskAdmin: session.role === 'admin' && session.uid !== 'user-vinitt',
      },
    },
  });
}
