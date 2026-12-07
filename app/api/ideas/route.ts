import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';

export interface IdeaPerson {
  uid: string | null;
  name: string | null;
  wa: string | null;
  note: string | null;
  department: string;
  taskCreated: boolean;
  linkedTaskId: string | null;
}

export interface Idea {
  id: string;
  waMessageId: string;
  groupId: string | null;
  content: string;
  mediaUrl: string | null;
  people: IdeaPerson[];
  createdByWa: string | null;
  createdByName: string | null;
  status: 'Open' | 'Dead Requested' | 'Dead';
  deadRemark: string | null;
  deadRequestedBy: string | null;
  deadDecidedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') || undefined;
  const isAdmin = session.role === 'admin';

  try {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    const all = await cfApi<Idea[]>(`/ideas${qs.toString() ? `?${qs}` : ''}`);
    // Visibility: admin sees everything; everyone else only sees ideas where at
    // least one tagged person shares their department (visibility is department-based,
    // not role-based — interns can see these, they just can't create a task from them).
    const data = isAdmin
      ? all
      : all.filter(idea => idea.people.some(p => p.department === session.department));
    return NextResponse.json({ success: true, data, meta: { isAdmin, role: session.role, department: session.department } });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to fetch ideas' }, { status: 500 });
  }
}
