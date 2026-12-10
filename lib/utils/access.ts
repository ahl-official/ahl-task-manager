import type { AHLUser, SessionUser, Task, UserScore } from '@/types';

export function isDepartmentLeader(session: Pick<SessionUser, 'role'>): boolean {
  return session.role === 'leader';
}

export function canViewDepartmentData(session: Pick<SessionUser, 'role'>): boolean {
  return session.role === 'admin' || session.role === 'leader';
}

export const HELPDESK_ADMIN_UIDS = new Set(['user-vinitt', 'user-tejal', 'user-javed', 'user-rishi-vartak']);

export function isHelpdeskAdminUid(uid?: string | null): boolean {
  return HELPDESK_ADMIN_UIDS.has(String(uid || '').trim().toLowerCase());
}

export function isHelpdeskLinkedTask(task: { notes?: string | null; description?: string | null }): boolean {
  const notes = String(task?.notes || '');
  const desc = String(task?.description || '');
  return notes.includes('[VOICEUP_ISSUE:') || notes.includes('[HELPDESK_ISSUE:') || /^\[(VoiceUp|HelpDesk)\]/i.test(desc);
}

export function canViewTask(
  session: Pick<SessionUser, 'uid' | 'role' | 'department'>,
  task: Pick<Task, 'assignedTo' | 'createdBy' | 'handoffUid' | 'department'> & { notes?: string | null; description?: string | null },
): boolean {
  if (isHelpdeskLinkedTask(task)) {
    if (isHelpdeskAdminUid(session.uid)) return true;
    return task.assignedTo === session.uid || task.createdBy === session.uid || task.handoffUid === session.uid;
  }
  if (session.role === 'admin') return true;
  if (session.role === 'leader') return Boolean(session.department) && task.department === session.department;
  return task.assignedTo === session.uid || task.createdBy === session.uid || task.handoffUid === session.uid;
}

export function filterTasksForSession<T extends Pick<Task, 'assignedTo' | 'createdBy' | 'handoffUid' | 'department'> & { notes?: string | null; description?: string | null }>(
  session: Pick<SessionUser, 'uid' | 'role' | 'department'>,
  tasks: T[],
): T[] {
  return tasks.filter(task => canViewTask(session, task));
}

export function filterUsersForSession<T extends Pick<AHLUser, 'uid' | 'department'>>(
  session: Pick<SessionUser, 'uid' | 'role' | 'department'>,
  users: T[],
): T[] {
  if (session.role === 'admin') return users;
  if (session.role === 'leader' || session.role === 'member' || session.role === 'intern') {
    const myDept = (session.department || '').trim().toLowerCase();
    return users.filter(user => {
      const userDept = (user.department || '').trim().toLowerCase();
      return !myDept || userDept === myDept;
    });
  }
  return users.filter(user => user.uid === session.uid);
}

export function filterScoresForSession<T extends Pick<UserScore, 'uid' | 'department'>>(
  session: Pick<SessionUser, 'uid' | 'role' | 'department'>,
  scores: T[],
): T[] {
  if (session.role === 'admin') return scores;
  if (session.role === 'leader') return scores.filter(score => score.department === session.department);
  return scores.filter(score => score.uid === session.uid);
}
