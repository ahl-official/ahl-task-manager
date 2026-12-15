import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { adminGetTask, adminUpdateTaskStatus, adminDeleteTask, serializeTask } from '@/lib/firebase/tasks';
import { adminGetUserByUid } from '@/lib/firebase/users';
import { adminIncrementScores, adminLog } from '@/lib/firebase/scores';
import { sendWhatsApp, msgTaskAccepted, msgTaskCompleted } from '@/lib/waha';
import { Timestamp } from 'firebase-admin/firestore';
import type { TaskPriority, TaskStatus } from '@/types';
import { canViewTask } from '@/lib/utils/access';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import { cfTask } from '@/lib/cloudflare/models';
import { updateTaskInReadCache } from '@/lib/firebase/readCache';
import { indiaDayOffset, indiaTodayKey } from '@/lib/utils/indiaDate';
import { isAuthorizedSecret } from '@/lib/utils/secretAuth';

const AUTOMATION_UID = 'automation-system';

// Same server credential check as POST /api/tasks. A valid secret takes precedence over cookies.
function isAutomationRequest(req: NextRequest): boolean {
  const authHeader = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || req.headers.get('x-api-secret');
  return isAuthorizedSecret(authHeader, [
    process.env.API_SHARED_SECRET,
    process.env.API_SHARED_SECRET_PREVIOUS,
    process.env.TASK_CREATION_SECRET,
  ]);
}

const AUTOMATION_SESSION = {
  uid: AUTOMATION_UID,
  name: 'Automation',
  waNumber: '',
  role: 'admin' as const,
  department: 'Management',
};

// GET /api/tasks/[id]
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  if (isAutomationRequest(req)) {
    // Automation can read back only the tasks it created, and only a few fields.
    const task = await adminGetTask(params.id);
    if (!task) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });
    if (task.createdBy !== AUTOMATION_UID) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }
    const s = serializeTask(task);
    return NextResponse.json({
      success: true,
      data: {
        taskId: s.taskId,
        status: s.status,
        assignedToName: s.assignedToName,
        endDate: s.endDate,
        completedAt: s.completedAt,
        updatedAt: s.updatedAt,
      },
    });
  }

  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const task = await adminGetTask(params.id);
  if (!task) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });

  if (!canViewTask(session, task)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }

  return NextResponse.json({ success: true, data: serializeTask(task) });
}

// PATCH /api/tasks/[id]
// Body: { action: 'accept' | 'set-dates' | 'complete' | 'verify' | 'dead' | 'remark' | 'revive' | 'update-priority' }
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const isAutomation = isAutomationRequest(req);
  const session = isAutomation ? AUTOMATION_SESSION : await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const task = await adminGetTask(params.id);
  if (!task) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });

  const { action, startDate, endDate, priority, remark = '', handoffUid } = await req.json();

  if (isAutomation) {
    // Automation may only flag Dead, and only on tasks it created itself.
    if (action !== 'dead') {
      return NextResponse.json({ success: false, error: 'Only the dead action is allowed with the API secret' }, { status: 403 });
    }
    if (task.createdBy !== AUTOMATION_UID) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }
    if (task.status === 'Dead') {
      // Already closed: nothing to change.
      return NextResponse.json({ success: true, data: serializeTask(task), message: 'Task is already Dead' });
    }
  } else if (!canViewTask(session, task)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }
  const now = Timestamp.now();
  const isAdmin = session.role === 'admin';
  const actorIsAssignee = task.assignedTo === session.uid;
  const actorIsHandoff = task.handoffUid === session.uid;
  const scoreUid = isAdmin ? task.assignedTo : session.uid;
  let updatedTask: Awaited<ReturnType<typeof adminUpdateTaskStatus>> = null;

  try {
    const isVoiceUpTask = String(task.notes || '').includes('[VOICEUP_ISSUE:');
    if (isVoiceUpTask && ['complete', 'verify', 'uncomplete', 'dead'].includes(action)) {
      return NextResponse.json({ success: false, error: 'HelpDesk-linked tasks must be resolved and accepted in HelpDesk' }, { status: 409 });
    }
    if (action === 'uncomplete' && (task.category === 'One Time' || !task.category)) {
      return NextResponse.json({ success: false, error: 'Undo completion is only allowed for recurring tasks, not one-time tasks' }, { status: 400 });
    }
    if (['complete', 'verify', 'uncomplete'].includes(action) && hasCloudflareApi()) {
      const result = cfTask(await cfApi('/tasks/' + encodeURIComponent(params.id) + '/lifecycle', {
        method: 'POST', body: JSON.stringify({ action, actorUid: session.uid, actorRole: session.role, actorName: session.name })
      }))!;
      const shouldNotifyWa =
        action === 'complete' &&
        !['Completed', 'Verified'].includes(task.status) &&
        !isAdmin &&
        Boolean(task.handoffWa) &&
        task.handoffWa !== task.assignedToWa;

      if (shouldNotifyWa) {
        await (async () => {
          const checkerUser = await adminGetUserByUid(task.handoffUid).catch(() => null);
          if (!checkerUser || checkerUser.isActive !== false) {
            await sendWhatsApp(
              task.handoffWa,
              msgTaskCompleted({ taskId: task.taskId, description: task.description, assignedToName: task.assignedToName }),
              task.taskId,
            );
          }
        })().catch(() => {});
      }
      updateTaskInReadCache(params.id, result);
      return NextResponse.json({ success: true, data: serializeTask(result) });
    }
    if (action === 'uncomplete') return NextResponse.json({ success: false, error: 'Cloudflare required for atomic undo' }, { status: 503 });
    if (['accept', 'set-dates', 'revive'].includes(action) && (task.status === 'Completed' || task.status === 'Verified' || task.childTaskId)) return NextResponse.json({ success: false, error: 'This action is not allowed for the current task state' }, { status: 409 });
    if (action === 'revive' && task.status !== 'Dead') return NextResponse.json({ success: false, error: 'Only Dead tasks can be revived' }, { status: 409 });
    if ([startDate, endDate].some(value => value && Number.isNaN(Date.parse(value)))) return NextResponse.json({ success: false, error: 'Invalid date' }, { status: 400 });
    if (action === 'accept') {
      if (!actorIsAssignee && !isAdmin) {
        return NextResponse.json({ success: false, error: 'Only assignee can accept' }, { status: 403 });
      }
      if (startDate && endDate && new Date(endDate) < new Date(startDate)) {
        return NextResponse.json({ success: false, error: 'Due date must be after start date' }, { status: 400 });
      }
      const newStartDate = startDate ? Timestamp.fromDate(new Date(startDate)) : (task.startDate ?? now);
      const newEndDate = endDate ? Timestamp.fromDate(new Date(endDate)) : task.endDate;
      updatedTask = await adminUpdateTaskStatus(params.id, 'In Progress', {
        acceptedAt: now,
        startDate: newStartDate,
        endDate: newEndDate,
      });
      await adminLog('TASK_ACCEPTED', `${params.id} accepted by ${session.name}`, {
        taskId: params.id, uid: session.uid,
      });
    }

    else if (action === 'set-dates') {
      if (!actorIsAssignee && !isAdmin) {
        return NextResponse.json({ success: false, error: 'Only assignee or admin can set dates' }, { status: 403 });
      }
      if (!startDate && !endDate) {
        return NextResponse.json({ success: false, error: 'Select a due date to save' }, { status: 400 });
      }
      const newStartDate = startDate ? Timestamp.fromDate(new Date(startDate)) : (task.startDate ?? task.acceptedAt ?? now);
      const newEndDate = endDate ? Timestamp.fromDate(new Date(endDate)) : task.endDate;
      const startMs = newStartDate ? (typeof (newStartDate as any).toDate === 'function' ? (newStartDate as any).toDate().getTime() : new Date(newStartDate as any).getTime()) : null;
      const endMs = newEndDate ? (typeof (newEndDate as any).toDate === 'function' ? (newEndDate as any).toDate().getTime() : new Date(newEndDate as any).getTime()) : null;
      if (startMs && endMs && endMs < startMs) {
        return NextResponse.json({ success: false, error: 'Due date must be on or after start date' }, { status: 400 });
      }
      if (!isAdmin && endDate) {
        const createdDay = task.createdAt
          ? ((task.createdAt as any).toDate ? (task.createdAt as any).toDate().toISOString().slice(0, 10) : String(task.createdAt).slice(0, 10))
          : indiaTodayKey();
        const endDay = String(endDate).slice(0, 10);
        if (indiaDayOffset(createdDay, endDay) > 10) {
          return NextResponse.json({ success: false, error: 'Due dates more than 10 days from task creation require admin approval' }, { status: 400 });
        }
      }
      updatedTask = await adminUpdateTaskStatus(params.id, 'In Progress', {
        startDate: newStartDate,
        endDate: newEndDate,
        acceptedAt: task.acceptedAt ?? now,
      });
      await adminLog('TASK_ACCEPTED', `${params.id} dates set by ${session.name}`, {
        taskId: params.id, uid: session.uid,
      });
    }

    else if (action === 'complete') {
      if (!actorIsAssignee && !isAdmin) {
        return NextResponse.json({ success: false, error: 'Only assignee can complete' }, { status: 403 });
      }
      if (!isAdmin && !task.endDate) {
        return NextResponse.json({ success: false, error: 'Set due date before completing this task' }, { status: 400 });
      }
      if (task.status === 'Dead') {
        return NextResponse.json({ success: false, error: 'Revive this task before completing it' }, { status: 400 });
      }
      const shouldCountCompletion = task.status !== 'Completed' && task.status !== 'Verified';
      const isRecurring = ['daily', 'weekly', 'monthly'].includes(String(task.category || '').toLowerCase());
      const nextStatus = (isAdmin && !isRecurring) ? 'Verified' : 'Completed';
      const endDate = task.delayedDate ?? task.endDate;
      const completedAtTs = (isAdmin && endDate && now.toMillis() > endDate.toMillis()) ? endDate : now;

      updatedTask = await adminUpdateTaskStatus(params.id, nextStatus, {
        acceptedAt: task.acceptedAt ?? now,
        completedAt: completedAtTs,
        verifiedAt: (isAdmin && !isRecurring) ? now : task.verifiedAt,
      });
      if (shouldCountCompletion) {
        const scoreFields: Parameters<typeof adminIncrementScores>[1] = ['tasksCompleted'];
        // Admin cleanup of a forgotten task always counts as on-time — it shouldn't
        // turn into a late mark against the assignee just because an admin closed it.
        if (isAdmin || (endDate && now.toMillis() <= endDate.toMillis())) {
          scoreFields.push('onTimeCount');
        } else if (endDate) {
          scoreFields.push('lateCount');
        }
        await adminIncrementScores(scoreUid, scoreFields);
      }

      if (!isAdmin && !isRecurring && task.handoffWa && task.handoffWa !== task.assignedToWa) {
        const checkerUser = await adminGetUserByUid(task.handoffUid).catch(() => null);
        if (!checkerUser || checkerUser.isActive !== false) {
          // Notify handoff to verify
          await sendWhatsApp(
            task.handoffWa,
            msgTaskCompleted({
              taskId: task.taskId,
              description: task.description,
              assignedToName: task.assignedToName,
            }),
            task.taskId,
          );
        }
      }

      await adminLog('TASK_DONE', `${params.id} completed by ${session.name}`, {
        taskId: params.id, uid: session.uid,
      });
    }

    else if (action === 'verify') {
      const isRecurring = ['daily', 'weekly', 'monthly'].includes(String(task.category || '').toLowerCase());
      if (isRecurring) {
        return NextResponse.json({ success: false, error: 'Verification is not applicable for recurring tasks; completion is the final step' }, { status: 400 });
      }
      const canVerify = session.role === 'admin' || task.handoffUid === session.uid || task.shiftedByUid === session.uid;
      if (!canVerify) {
        return NextResponse.json({ success: false, error: 'Only checker, delegator, or admin can verify' }, { status: 403 });
      }
      updatedTask = await adminUpdateTaskStatus(params.id, 'Verified', { verifiedAt: now });

      await adminLog('TASK_VERIFIED', `${params.id} verified by ${session.name}`, {
        taskId: params.id, uid: session.uid,
      });
    }

    else if (action === 'update-priority') {
      const nextPriority = String(priority ?? '') as TaskPriority;
      if (!['High', 'Medium', 'Low'].includes(nextPriority)) {
        return NextResponse.json({ success: false, error: 'Invalid priority' }, { status: 400 });
      }
      if (!actorIsAssignee && !actorIsHandoff && !isAdmin) {
        return NextResponse.json({ success: false, error: 'Only the assignee, checker, or admin can change priority' }, { status: 403 });
      }
      if (task.status === 'Completed' || task.status === 'Verified') {
        return NextResponse.json({ success: false, error: 'Completed tasks cannot be reprioritized' }, { status: 400 });
      }
      updatedTask = await adminUpdateTaskStatus(params.id, task.status, { priority: nextPriority });
      await adminLog('TASK_UPDATED', `${params.id} priority changed to ${nextPriority} by ${session.name}`, {
        taskId: params.id, uid: session.uid, meta: { priority: nextPriority },
      });
    }

    else if (action === 'dead') {
      const cleanRemark = String(remark).trim();
      if (!cleanRemark) {
        return NextResponse.json({ success: false, error: 'A remark explaining why the task is dead is required' }, { status: 400 });
      }
      if (cleanRemark.length > 1000) {
        return NextResponse.json({ success: false, error: 'Remark must be 1000 characters or fewer' }, { status: 400 });
      }
      if (!actorIsAssignee && !actorIsHandoff && !isAdmin) {
        return NextResponse.json({ success: false, error: 'Only the assignee, checker, or admin can flag a task Dead' }, { status: 403 });
      }
      if (task.status === 'Completed' || task.status === 'Verified') {
        return NextResponse.json({ success: false, error: 'Completed tasks cannot be flagged Dead' }, { status: 400 });
      }
      const timestamp = new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(new Date());

      if (!isAdmin) {
        // Non-admin requires admin approval: submit revision request of type 'dead'
        const entry = `[DEAD REQUESTED - ${timestamp}] ${session.name}: ${cleanRemark}`;
        const notes = task.notes ? `${task.notes}\n${entry}` : entry;

        if (hasCloudflareApi()) {
          await cfApi('/revisions', {
            method: 'POST',
            body: JSON.stringify({
              taskId: params.id,
              requestedBy: session.uid,
              requestedByName: session.name,
              requestedDate: task.endDate ? task.endDate.toDate().toISOString() : new Date().toISOString(),
              reason: cleanRemark,
              type: 'dead',
              actorRole: session.role,
            }),
          }).catch(err => console.error('Failed to create dead revision in CF:', err));
        }

        updatedTask = await adminUpdateTaskStatus(params.id, 'Dead Requested', {
          notes,
          revisionStatus: 'requested',
          delayReason: cleanRemark,
        });

        await adminLog('TASK_UPDATED', `${params.id} dead status requested by ${session.name}`, {
          taskId: params.id, uid: session.uid, meta: { action: 'dead_requested', reason: cleanRemark },
        });

        return NextResponse.json({
          success: true,
          data: updatedTask ? serializeTask(updatedTask) : null,
          message: 'Dead status request submitted to admin for approval',
        });
      } else {
        // Admin direct flag
        const entry = `[DEAD - ${timestamp}] ${session.name}: ${cleanRemark}`;
        const notes = task.notes ? `${task.notes}\n${entry}` : entry;
        updatedTask = await adminUpdateTaskStatus(params.id, 'Dead', { notes, revisionStatus: 'none', delayReason: null });
        await adminLog('TASK_UPDATED', `${params.id} flagged dead by admin ${session.name}`, {
          taskId: params.id, uid: session.uid, meta: { action: 'dead' },
        });
      }
    }

    else if (action === 'remark' || action === 'revive') {
      const cleanRemark = String(remark).trim();
      if (!cleanRemark) {
        return NextResponse.json({ success: false, error: 'A remark is required' }, { status: 400 });
      }
      if (cleanRemark.length > 1000) {
        return NextResponse.json({ success: false, error: 'Remark must be 1000 characters or fewer' }, { status: 400 });
      }
      if (action === 'revive' && !actorIsAssignee && !actorIsHandoff && !isAdmin) {
        return NextResponse.json({ success: false, error: 'Only the assignee, checker, or admin can revive the task' }, { status: 403 });
      }
      const timestamp = new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      }).format(new Date());
      const marker = action === 'revive' ? 'REVIVED' : 'REMARK';
      const entry = `[${marker} - ${timestamp}] ${session.name}: ${cleanRemark}`;
      const notes = task.notes ? `${task.notes}\n${entry}` : entry;
      const status: TaskStatus = action === 'revive' ? 'In Progress' : task.status;
      const extraUpdates: { notes: string; revisionStatus?: 'none'; delayReason?: null } = { notes };
      if (action === 'revive') {
        extraUpdates.revisionStatus = 'none';
        extraUpdates.delayReason = null;
      }
      updatedTask = await adminUpdateTaskStatus(params.id, status, extraUpdates);
      await adminLog('TASK_UPDATED', `${params.id} ${marker.toLowerCase()} by ${session.name}`, {
        taskId: params.id, uid: session.uid, meta: { action },
      });
    }

    else if (action === 'update-checker') {
      if (!isAdmin) {
        return NextResponse.json({ success: false, error: 'Only admin can change checker' }, { status: 403 });
      }
      if (task.status === 'Completed' || task.status === 'Verified') {
        return NextResponse.json({ success: false, error: 'Completed tasks cannot change checker' }, { status: 400 });
      }
      const newHandoffUid = String(handoffUid || '').trim();
      if (!newHandoffUid) {
        return NextResponse.json({ success: false, error: 'Please select a valid checker' }, { status: 400 });
      }

      const newChecker = await adminGetUserByUid(newHandoffUid);
      if (!newChecker) {
        return NextResponse.json({ success: false, error: 'Selected checker not found' }, { status: 404 });
      }

      updatedTask = await adminUpdateTaskStatus(params.id, task.status, {
        handoffUid: newChecker.uid,
        handoffName: newChecker.name,
        handoffWa: newChecker.waNumber || '',
      });

      await adminLog('TASK_UPDATED', `${params.id} checker changed to ${newChecker.name} by ${session.name}`, {
        taskId: params.id, uid: session.uid, meta: { handoffUid: newChecker.uid, handoffName: newChecker.name },
      });
    }

    else {
      return NextResponse.json({ success: false, error: 'Unknown action' }, { status: 400 });
    }

    // Synchronize status between Parent and Child tasks
    if (updatedTask) {
      if (task.parentTaskId) {
        // Child task changed -> update parent task
        const parentTask = await adminGetTask(task.parentTaskId);
        if (parentTask) {
          let parentStatus: TaskStatus = 'Shifted';
          if (updatedTask.status === 'Verified') parentStatus = 'Shifted (Verified)';
          else if (updatedTask.status === 'Completed') parentStatus = 'Shifted (Completed)';
          else if (updatedTask.status === 'In Progress') parentStatus = 'Shifted (In Progress)';
          else if (updatedTask.status === 'Delay Requested') parentStatus = 'Shifted (Delay Requested)';
          else if (updatedTask.status === 'Overdue') parentStatus = 'Shifted (Overdue)';
          else if (updatedTask.status === 'Pending Accept') parentStatus = 'Shifted (Pending Accept)';
          else if (updatedTask.status === 'Dead') parentStatus = 'Dead';
          else if (updatedTask.status === 'Dead Requested') parentStatus = 'Shifted (Dead Requested)';

          await adminUpdateTaskStatus(task.parentTaskId, parentStatus, {
            completedAt: updatedTask.completedAt,
            verifiedAt: updatedTask.verifiedAt,
            acceptedAt: updatedTask.acceptedAt ?? parentTask.acceptedAt,
          }).catch(() => { });
        }
      } else if (task.childTaskId) {
        // Parent task changed -> update child task
        if (action === 'verify' && updatedTask.status === 'Verified') {
          await adminUpdateTaskStatus(task.childTaskId, 'Verified', { verifiedAt: now }).catch(() => { });
        } else if (action === 'complete') {
          await adminUpdateTaskStatus(task.childTaskId, isAdmin ? 'Verified' : 'Completed', {
            completedAt: now,
            verifiedAt: isAdmin ? now : undefined,
          }).catch(() => { });
        }
      }
    }

    const updated = updatedTask ?? await adminGetTask(params.id);
    return NextResponse.json({ success: true, data: serializeTask(updated!) });
  } catch (err: any) {
    console.error(`PATCH /api/tasks/${params.id} error`, err);
    return NextResponse.json({ success: false, error: err.message }, { status: err.status || 500 });
  }
}

// DELETE /api/tasks/[id] — admin only, portal-created tasks (wrong assignee fix)
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Only admin can delete tasks' }, { status: 403 });
  }

  try {
    const task = await adminGetTask(params.id);
    if (!task) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });
    if (task.category !== 'One Time') {
      return NextResponse.json({
        success: false,
        error: 'Only One Time tasks can be deleted. Daily, Weekly, and Monthly tasks cannot be deleted.',
      }, { status: 400 });
    }
    if (task.status === 'Completed' || task.status === 'Verified') {
      return NextResponse.json({
        success: false,
        error: 'Completed or verified tasks cannot be deleted.',
      }, { status: 400 });
    }

    if (task.parentTaskId || task.childTaskId) return NextResponse.json({ success: false, error: 'Shifted tasks must be kept to preserve parent/child tracking; mark Dead instead' }, { status: 409 });
    const deleted = await adminDeleteTask(params.id, { uid: session.uid, name: session.name });
    if (!deleted) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });

    await adminLog('TASK_DELETED', `${params.id} deleted by ${session.name}`, {
      taskId: params.id,
      uid: session.uid,
      meta: {
        assignedTo: task.assignedToName,
        category: task.category,
        description: task.description.slice(0, 120),
      },
    });

    return NextResponse.json({ success: true, data: { taskId: params.id, deleted: true } });
  } catch (err: any) {
    console.error(`DELETE /api/tasks/${params.id} error`, err);
    return NextResponse.json({ success: false, error: err.message }, { status: err.status || 500 });
  }
}
