import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { cfApi, CloudflareApiError } from '@/lib/cloudflare/api';

export const dynamic = 'force-dynamic';

// PATCH /api/drafts/:id: edit a draft or move its status. The worker checks ownership.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ success: false, error: 'Voice drafts are for admins only' }, { status: 403 });

  try {
    const body = await req.json();
    await cfApi(`/drafts/${encodeURIComponent(params.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...body, createdBy: session.uid }),
    });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('PATCH /api/drafts error', err);
    const status = err instanceof CloudflareApiError ? err.status : 500;
    return NextResponse.json({ success: false, error: err.message ?? 'Failed to update draft' }, { status });
  }
}
