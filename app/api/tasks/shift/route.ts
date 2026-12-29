import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { adminGetTask, serializeTask } from '@/lib/firebase/tasks';
import { adminGetUserByUid } from '@/lib/firebase/users';
import { adminDb } from '@/lib/firebase/admin';
import { Timestamp } from 'firebase-admin/firestore';
import { sendWhatsApp, msgTaskAssigned } from '@/lib/waha';
import { adminLog } from '@/lib/firebase/scores';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import { cfTask } from '@/lib/cloudflare/models';
import type { Task } from '@/types';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  try {
    const { taskId, targetUid, shiftNote = '' } = await req.json();

    if (!taskId || !targetUid) {
      return NextResponse.json({ success: false, error: 'Task ID and target user are required' }, { status: 400 });
    }

    const task = await adminGetTask(taskId);
    if (!task) {
      return NextResponse.json({ success: false, error: 'Task not found' }, { status: 404 });
    }

    if (task.status === 'Completed' || task.status === 'Verified' || task.status === 'Dead') {
      return NextResponse.json({ success: false, error: 'Completed, verified, or dead tasks cannot be shifted' }, { status: 400 });
    }

    const taskCategory = (task.category || '').toLowerCase();
    if (taskCategory !== 'one time' && taskCategory !== 'delegation' && taskCategory !== 'one-time') {
      return NextResponse.json({ success: false, error: 'Only One Time tasks can be shifted. Recurring tasks cannot be shifted.' }, { status: 400 });
    }

    if (session.role !== 'admin' && task.assignedTo !== session.uid) {
      return NextResponse.json({ success: false, error: 'You can only shift tasks assigned to you' }, { status: 403 });
    }

    const targetUser = await adminGetUserByUid(targetUid);
    if (!targetUser || !targetUser.isActive) {
      return NextResponse.json({ success: false, error: 'Target user not found or inactive' }, { status: 400 });
    }

    if (targetUser.uid === task.assignedTo) {
      return NextResponse.json({ success: false, error: 'Cannot shift task to the current assignee' }, { status: 400 });
    }

    // A shift now fully reassigns the task in place — same task ID, new assignee — rather
    // than creating a linked child and leaving a "Shifted (...)" parent behind. The old
    // assignee loses the task outright and it stops counting toward their MIS immediately.
    // Shifting the same task again later is allowed; there's no parent/child chain to bound.
    if (hasCloudflareApi()) {
      const result = await cfApi<{ task?: any; childTask?: any }>('/tasks/shift', {
        method: 'POST', body: JSON.stringify({
          taskId: task.taskId, targetUid: targetUser.uid, shiftNote,
          actorUid: session.uid, actorName: session.name, actorRole: session.role, actorDepartment: session.department,
        }),
      });
      // `childTask` is the pre-migration worker's response shape; accepted only so this route
      // keeps working if it deploys before the worker does. Safe to drop once both are live.
      const updated = cfTask(result.task ?? result.childTask)!;
      await adminLog('TASK_SHIFTED', `${task.taskId} shifted to ${targetUser.name}`, { taskId: task.taskId, uid: session.uid }).catch(() => {});
      if (targetUser.waNumber) await sendWhatsApp(targetUser.waNumber, msgTaskAssigned({ taskId: updated.taskId, description: updated.description, priority: updated.priority, endDate: updated.endDate?.toDate().toISOString().slice(0, 10) || 'Pending', createdByName: session.name, datesRequired: !updated.endDate, acceptanceRequired: false }), updated.taskId).catch(() => {});
      return NextResponse.json({ success: true, data: { task: serializeTask(updated) } });
    }

    const cleanNote = String(shiftNote).trim();
    const newNotes = (task.notes || '') + '\n[Shifted by ' + session.name + ': ' + (task.assignedToName || task.assignedTo) + ' -> ' + targetUser.name + ']: ' + cleanNote;
    const now = Timestamp.now();
    const updates: Partial<Task> = {
      assignedTo: targetUser.uid,
      assignedToName: targetUser.name,
      assignedToWa: targetUser.waNumber || '',
      department: targetUser.department || task.department,
      status: 'In Progress',
      revisionStatus: 'none',
      notes: newNotes,
      acceptedAt: now,
      updatedAt: now,
      isShifted: true,
      shiftedByUid: session.uid,
      shiftedByName: session.name,
      shiftedNote: cleanNote || undefined,
      shiftedAt: now,
    };

    await adminDb.collection('tasks').doc(task.taskId).update(updates);

    await adminLog('TASK_SHIFTED', `Task ${task.taskId} shifted to ${targetUser.name} by ${session.name}`, {
      taskId: task.taskId,
      uid: session.uid,
      meta: { targetUid: targetUser.uid },
    });

    // Send WhatsApp notification to target user
    if (targetUser.waNumber) {
      const dueText = task.endDate ? (typeof (task.endDate as any).toDate === 'function' ? (task.endDate as any).toDate().toISOString().slice(0, 10) : String(task.endDate)) : 'Pending';
      await sendWhatsApp(
        targetUser.waNumber,
        msgTaskAssigned({
          taskId: task.taskId,
          description: task.description,
          priority: task.priority,
          endDate: dueText,
          createdByName: session.name,
          datesRequired: !task.endDate,
          acceptanceRequired: false,
        }),
        task.taskId,
      ).catch(() => {});
    }

    const updatedTask = await adminGetTask(task.taskId);
    return NextResponse.json({
      success: true,
      data: { task: updatedTask ? serializeTask(updatedTask) : null },
    });
  } catch (err: any) {
    console.error('POST /api/tasks/shift error', err);
    return NextResponse.json({ success: false, error: err.message || 'Failed to shift task' }, { status: 500 });
  }
}
