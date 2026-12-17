import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import type { Idea } from '../../route';

export interface IdeaRemark {
  id: string;
  ideaId: string;
  authorUid: string | null;
  authorName: string;
  text: string;
  createdAt: string;
}

async function assertVisible(id: string, session: { role: string; department: string }) {
  const idea = await cfApi<Idea>(`/ideas/${encodeURIComponent(id)}`);
  const isAdmin = session.role === 'admin';
  const inMyDepartment = idea.people.some(p => p.department === session.department);
  if (!isAdmin && !inMyDepartment) {
    const err: any = new Error('Idea is outside your department');
    err.status = 403;
    throw err;
  }
  return idea;
}

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  try {
    await assertVisible(params.id, session);
    const data = await cfApi<IdeaRemark[]>(`/ideas/${encodeURIComponent(params.id)}/remarks`);
    return NextResponse.json({ success: true, data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to load remarks' }, { status: err.status || 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const text = String(body.text || '').trim();
  if (!text || text.length > 2000) {
    return NextResponse.json({ success: false, error: 'Enter a remark (up to 2,000 characters)' }, { status: 400 });
  }

  try {
    await assertVisible(params.id, session);
    const data = await cfApi<IdeaRemark>(`/ideas/${encodeURIComponent(params.id)}/remarks`, {
      method: 'POST',
      body: JSON.stringify({ text, authorUid: session.uid, authorName: session.name }),
    });
    return NextResponse.json({ success: true, data }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to add remark' }, { status: err.status || 500 });
  }
}
