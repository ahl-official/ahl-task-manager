import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import type { Idea } from '../route';
import { adminGetAllUsers } from '@/lib/firebase/users';

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  const isAdmin = session.role === 'admin';
  const isLeader = session.role === 'leader';
  const body = await req.json().catch(() => ({}));
  const action = String(body.action || '');

  // Reassigning who's tagged on an idea (and deciding Dead requests) stays admin/leader —
  // those affect the idea for everyone. Creating a task from it is scoped per-person below.
  if ((action === 'decide_dead' || action === 'revive') && !isAdmin) {
    return NextResponse.json({ success: false, error: 'Admin only' }, { status: 403 });
  }
  if (action === 'assign' && !isAdmin && !isLeader) {
    return NextResponse.json({ success: false, error: 'Only admin or leader can do this' }, { status: 403 });
  }

  try {
    const existing = await cfApi<Idea>(`/ideas/${encodeURIComponent(params.id)}`);
    const inMyDepartment = existing.people.some(p => p.department === session.department);

    if (!isAdmin && !inMyDepartment) {
      return NextResponse.json({ success: false, error: 'Idea is outside your department' }, { status: 403 });
    }
    if (action === 'edit' && session.role === 'intern') {
      return NextResponse.json({ success: false, error: 'Interns cannot edit ideas' }, { status: 403 });
    }

    if (action === 'request_dead') {
      if (!isAdmin && !isLeader && !inMyDepartment) {
        return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
      }
    }

    const payload: Record<string, unknown> = { action };
    if (action === 'edit') {
      payload.content = String(body.content || '').trim();
      if (!payload.content) return NextResponse.json({ success: false, error: 'Content is required' }, { status: 400 });
    } else if (action === 'assign') {
      if (!Array.isArray(body.people) || body.people.length > 50) {
        return NextResponse.json({ success: false, error: 'Select up to 50 people' }, { status: 400 });
      }
      const activeUsers = await adminGetAllUsers();
      const byUid = new Map(activeUsers.filter(user => user.isActive !== false).map(user => [user.uid, user]));
      const uids = body.people.map((person: any) => String(person.uid || ''));
      if (uids.some((uid: string) => !uid || (!byUid.has(uid) && !existing.people.some(person => person.uid === uid && person.taskCreated)))
        || new Set(uids).size !== uids.length) {
        return NextResponse.json({ success: false, error: 'Select distinct active users' }, { status: 400 });
      }
      payload.people = uids.map((uid: string) => {
        const previous = existing.people.find(person => person.uid === uid);
        const user = byUid.get(uid);
        return { uid, name: user?.name || previous?.name || null, wa: previous?.wa || null, note: previous?.note || null,
          department: user?.department || previous?.department || 'Unassigned', taskCreated: Boolean(previous?.taskCreated),
          linkedTaskId: previous?.linkedTaskId || null };
      });
    } else if (action === 'request_dead') {
      payload.remark = String(body.remark || '').trim();
      payload.requestedBy = session.name;
      if (!payload.remark) return NextResponse.json({ success: false, error: 'A remark is required' }, { status: 400 });
    } else if (action === 'decide_dead') {
      payload.decision = body.decision === 'approve' ? 'approve' : 'reject';
      payload.decidedBy = session.name;
    } else if (action === 'revive') {
      // no extra payload fields needed
    } else {
      return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    }

    await cfApi(`/ideas/${encodeURIComponent(params.id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to update idea' }, { status: err.status || 500 });
  }
}
