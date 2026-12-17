import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import { adminGetAllUsers } from '@/lib/firebase/users';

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
  mediaMimetype: string | null;
  people: IdeaPerson[];
  createdByWa: string | null;
  createdByName: string | null;
  status: 'Open' | 'Dead Requested' | 'Dead';
  deadRemark: string | null;
  deadRequestedBy: string | null;
  deadDecidedBy: string | null;
  createdAt: string;
  updatedAt: string;
  remarksCount: number;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') || undefined;
  const cursor = searchParams.get('cursor') || undefined;
  const limit = searchParams.get('limit') || undefined;
  const isAdmin = session.role === 'admin';

  try {
    const qs = new URLSearchParams();
    if (status) qs.set('status', status);
    if (cursor) qs.set('cursor', cursor);
    if (limit) qs.set('limit', limit);
    const raw = await cfApi<{ items: Idea[]; hasMore: boolean; nextCursor: string | null }>(`/ideas${qs.toString() ? `?${qs}` : ''}`);
    // Once every tagged person has had their task created, the idea has transformed
    // wholly into (that many) tasks — it drops out of the Idea List entirely rather
    // than lingering with a "Task created" badge. Partial conversion (2 tagged, only
    // 1 done) still shows, since the other person's work hasn't been created yet.
    const all = raw.items.filter(idea => !(idea.people.length > 0 && idea.people.every(p => p.taskCreated)));
    // Visibility: admin sees everything; everyone else only sees ideas where at
    // least one tagged person shares their department (visibility is department-based,
    // not role-based — interns can see these, they just can't create a task from them).
    const data = isAdmin
      ? all
      : all.filter(idea => idea.people.some(p => p.department === session.department));
    return NextResponse.json({
      success: true,
      data,
      hasMore: raw.hasMore,
      nextCursor: raw.nextCursor,
      meta: { isAdmin, role: session.role, department: session.department },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to fetch ideas' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  const content = String(body.content || '').trim();
  const uids: string[] = Array.isArray(body.uids) ? body.uids.map(String) : [];
  if (!content || content.length > 5000) return NextResponse.json({ success: false, error: 'Enter an idea (up to 5,000 characters)' }, { status: 400 });
  if (uids.length > 50 || new Set(uids).size !== uids.length || (session.role !== 'admin' && uids.length === 0)) {
    return NextResponse.json({ success: false, error: 'Select at least one person in your department (up to 50)' }, { status: 400 });
  }

  try {
    const users = await adminGetAllUsers();
    const byUid = new Map(users.filter(user => user.isActive).map(user => [user.uid, user]));
    const people = uids.map(uid => byUid.get(uid));
    if (people.some(person => !person) || (session.role !== 'admin' && people.some(person => person?.department !== session.department))) {
      return NextResponse.json({ success: false, error: 'Choose active people in your department' }, { status: 400 });
    }
    const result = await cfApi<{ id: string }>('/ideas', {
      method: 'POST',
      body: JSON.stringify({
        waMessageId: `portal:${crypto.randomUUID()}`,
        content,
        people: people.map(person => ({ uid: person!.uid, name: person!.name, wa: person!.waNumber || null,
          department: person!.department, note: null })),
        createdByName: session.name,
        createdByWa: session.waNumber || null,
      }),
    });
    return NextResponse.json({ success: true, data: result }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Could not create idea' }, { status: err.status || 500 });
  }
}
