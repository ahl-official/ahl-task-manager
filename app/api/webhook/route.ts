import { NextRequest, NextResponse } from 'next/server';
import { adminGetUserByWa } from '@/lib/firebase/users';
import { adminGetTask, adminUpdateTaskStatus, serializeTask } from '@/lib/firebase/tasks';
import { adminIncrementScores, adminLog } from '@/lib/firebase/scores';
import {
  sendWhatsApp,
  msgTaskAccepted,
  msgTaskCompleted,
  msgReviseRedirect,
  resolveLidToPhone,
} from '@/lib/waha';
import { handleIdeaGroupMessage } from '@/lib/ideas/webhook';
import { Timestamp } from 'firebase-admin/firestore';
import { formatDate } from '@/lib/utils';
import { isWebhookAuthorized } from '@/lib/utils/webhookAuth';

export async function POST(req: NextRequest) {
  const secret = process.env.WAHA_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: 'Webhook authentication is not configured' }, { status: 503 });
  if (!isWebhookAuthorized(req.headers, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  let rawBody = '';

  try {
    rawBody = await req.text();
    const payload = JSON.parse(rawBody);

    await adminLog('WEBHOOK_RAW', 'Inbound WAHA event', { meta: { payload } });

    // Only handle message events
    const event = payload.event ?? payload.type ?? '';
    if (!event.startsWith('message')) {
      return NextResponse.json({ ok: true });
    }

    const message = payload.payload ?? payload.message ?? payload;

    // Group messages (e.g. "/idea" capture) are handled entirely separately from the
    // 1-to-1 command router below — a group's own id is never a user's WA number.
    const chatId: string = String(message.from ?? message.sender?.id ?? message._data?.from ?? '').trim();
    if (chatId.endsWith('@newsletter') || chatId === 'status@broadcast') {
      return NextResponse.json({ ok: true });
    }
    if (chatId.endsWith('@g.us')) {
      const waSession = String(payload.session ?? '').trim() || undefined;
      await handleIdeaGroupMessage({ groupId: chatId, message, waSession }).catch(err => {
        console.error('[webhook] Idea group handling failed:', err);
      });
      return NextResponse.json({ ok: true });
    }

    // Ignore outgoing direct messages; group /idea commands may come from the connected number.
    if (message.fromMe === true) {
      return NextResponse.json({ ok: true });
    }

    // 1-to-1 chat commands (DONE / ACCEPT / VERIFY / STATUS) are switched off: ordinary chat such as "90 done" was
    // being read as a command and answered by the bot. Set WHATSAPP_COMMANDS_ENABLED=true to turn them back on.
    if (process.env.WHATSAPP_COMMANDS_ENABLED !== 'true') {
      return NextResponse.json({ ok: true });
    }

    // Extract sender and text (1-to-1 DM commands)
    const rawSenderId: string = String(
      message.from ??
      message.sender?.id ??
      message._data?.from ??
      ''
    ).trim();

    // WhatsApp's privacy (LID) system can deliver the sender as "168951329857550@lid"
    // instead of a phone number — resolve it first, or every lookup below silently fails.
    let from: string;
    if (rawSenderId.endsWith('@lid')) {
      from = (await resolveLidToPhone(rawSenderId)) || '';
    } else {
      from = rawSenderId.replace('@c.us', '').replace('@s.whatsapp.net', '');
    }

    // Skip if @lid could not be resolved to a valid phone number
    if (!from) {
      return NextResponse.json({ ok: true });
    }

    const text: string = (
      message.body ??
      message.text?.body ??
      message.content ??
      ''
    ).trim().toUpperCase();

    if (!from || !text) {
      return NextResponse.json({ ok: true });
    }

    await adminLog('INBOUND_WA', `From ${from}: ${text}`, { meta: { from, text, rawSenderId } });

    // Find user by WA number
    const user = await adminGetUserByWa(from);
    if (!user) {
      await sendWhatsApp(from, '❌ Your number is not registered in AHL Task Manager. Please contact admin.');
      return NextResponse.json({ ok: true });
    }

    // Admin can exempt a person's number from command parsing entirely (e.g. someone
    // who uses this number for normal WhatsApp chat, not task commands) — their
    // messages are still logged above, just never matched against DONE/ACCEPT/VERIFY/etc
    // or auto-replied to.
    if (user.waCommandsDisabled) {
      return NextResponse.json({ ok: true });
    }

    // ─── Command routing ──────────────────────────────────────────────────
    // Strict by design: a command word has to stand on its own (not buried in a
    // sentence like "90 done" or "I will verify with you"), with nothing else in
    // the message besides an optional task-id-shaped token. Anything that doesn't
    // match this exactly is ignored — no reply, no hint about command formats —
    // so this number can still be used for ordinary WhatsApp chat without the bot
    // jumping in.
    const tokens = text.split(/\s+/).filter(Boolean);
    const matchCommand = (keywords: string[]): string | null => {
      const idx = tokens.findIndex(t => keywords.includes(t));
      if (idx === -1) return null;
      const rest = tokens.filter((_, i) => i !== idx).join(' ');
      if (rest && !/^(?:T-?\d{4,6}|\d{1,2})$/i.test(rest)) return null;
      return rest;
    };

    const extractTaskId = async (rest: string): Promise<string | null> => {
      const directMatch = rest.match(/^T-?(\d{4,6})$/i);
      if (directMatch) {
        return `T-${directMatch[1].padStart(4, '0')}`;
      }
      const numMatch = rest.match(/^(\d{1,2})$/);
      if (numMatch) {
        const idx = parseInt(numMatch[1], 10);
        if (idx >= 1 && idx <= 50) {
          const { adminGetTasksByAssignee } = await import('@/lib/firebase/tasks');
          const userTasks = await adminGetTasksByAssignee(user.uid);
          const open = userTasks.filter(t => !['Completed', 'Verified', 'Dead', 'Cancelled'].includes(t.status));
          if (open[idx - 1]) {
            return open[idx - 1].taskId;
          }
        }
      }
      return null;
    };

    let rest: string | null;

    // DONE / COMPLETE
    if ((rest = matchCommand(['DONE', 'COMPLETE'])) !== null) {
      const taskId = rest ? await extractTaskId(rest) : null;
      if (taskId) await handleDone(from, user.uid, user.name, taskId);
    }

    // ACCEPT
    else if ((rest = matchCommand(['ACCEPT'])) !== null) {
      const taskId = rest ? await extractTaskId(rest) : null;
      if (taskId) await handleAccept(from, user.uid, user.name, taskId);
    }

    // VERIFY
    else if ((rest = matchCommand(['VERIFY'])) !== null) {
      const taskId = rest ? await extractTaskId(rest) : null;
      if (taskId) await handleVerify(from, user.uid, user.name, taskId);
    }

    // STATUS / TASKS
    else if (text === 'STATUS' || text === 'TASKS' || text === 'MY TASKS') {
      await handleStatus(from, user.uid);
    }

    // REVISE — redirect to portal
    else if ((rest = matchCommand(['REVISE'])) !== null) {
      const taskId = rest ? await extractTaskId(rest) : null;
      if (taskId) await sendWhatsApp(from, msgReviseRedirect(taskId));
    }

    // Anything else is ordinary chat, not a command attempt — stay silent.

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Webhook error', err);
    await adminLog('WEBHOOK_ERROR', 'Webhook processing failed', {
      meta: { error: String(err), rawBody },
    });
    return NextResponse.json({ ok: true }); // Always return 200 to WAHA
  }
}

// ─── Handlers ────────────────────────────────────────────────────────────────

async function handleAccept(from: string, uid: string, name: string, taskId: string) {
  if (!taskId) { await sendWhatsApp(from, '❌ Please specify a task ID. Example: ACCEPT T-0001'); return; }

  const task = await adminGetTask(taskId);
  if (!task) { await sendWhatsApp(from, `❌ Task ${taskId} not found.`); return; }
  if (task.assignedTo !== uid) { await sendWhatsApp(from, `❌ Task ${taskId} is not assigned to you.`); return; }
  if (task.status === 'In Progress' && !task.endDate) {
    await sendWhatsApp(from, `Task *${taskId}* is already active. Please open the portal and set the due date before work is completed.`);
    return;
  }
  if (task.status !== 'Pending Accept') {
    await sendWhatsApp(from, `ℹ️ Task ${taskId} is already ${task.status}.`); return;
  }

  await sendWhatsApp(from, `Please accept *${taskId}* in the portal so you can set the due date before work begins.`);
}

async function handleDone(from: string, uid: string, name: string, taskId: string) {
  if (!taskId) { await sendWhatsApp(from, '❌ Please specify a task ID. Example: *DONE T-6792*'); return; }

  const task = await adminGetTask(taskId);
  if (!task) { await sendWhatsApp(from, `❌ Task ${taskId} not found.`); return; }
  if (task.assignedTo !== uid) { await sendWhatsApp(from, `❌ Task ${taskId} is not assigned to you.`); return; }
  if (['Completed', 'Verified', 'Dead', 'Cancelled'].includes(task.status)) {
    await sendWhatsApp(from, `ℹ️ Task ${taskId} is already ${task.status}.`); return;
  }

  const now = Timestamp.now();
  await adminUpdateTaskStatus(taskId, 'Completed', { completedAt: now });

  const scoreFields: Parameters<typeof adminIncrementScores>[1] = ['tasksCompleted'];
  const endDate = task.delayedDate ?? task.endDate;
  if (endDate && now.toMillis() <= endDate.toMillis()) {
    scoreFields.push('onTimeCount');
  } else if (endDate) {
    scoreFields.push('lateCount');
  }
  await adminIncrementScores(uid, scoreFields).catch(console.error);

  await sendWhatsApp(from, `✅ *${taskId}* marked as complete. Great work!`);
  if (task.handoffWa) {
    await sendWhatsApp(task.handoffWa, msgTaskCompleted({ taskId, description: task.description, assignedToName: name }), taskId).catch(console.error);
  }
  await adminLog('TASK_DONE', `${taskId} done via WA by ${name}`, { taskId, uid });
}

async function handleVerify(from: string, uid: string, name: string, taskId: string) {
  if (!taskId) { await sendWhatsApp(from, '❌ Please specify a task ID. Example: VERIFY T-0001'); return; }

  const task = await adminGetTask(taskId);
  if (!task) { await sendWhatsApp(from, `❌ Task ${taskId} not found.`); return; }
  if (task.handoffUid !== uid) { await sendWhatsApp(from, `❌ You are not the checker for task ${taskId}.`); return; }
  if (task.status !== 'Completed') {
    await sendWhatsApp(from, `ℹ️ Task ${taskId} is not yet completed (status: ${task.status}).`); return;
  }

  await adminUpdateTaskStatus(taskId, 'Verified', { verifiedAt: Timestamp.now() });
  await sendWhatsApp(from, `✅ Task *${taskId}* verified successfully.`);
  await adminLog('TASK_VERIFIED', `${taskId} verified via WA by ${name}`, { taskId, uid });
}

async function handleStatus(from: string, uid: string) {
  const { adminGetTasksByAssignee } = await import('@/lib/firebase/tasks');
  const tasks = await adminGetTasksByAssignee(uid);
  const open  = tasks.filter(t => !['Verified', 'Completed'].includes(t.status));

  if (open.length === 0) {
    await sendWhatsApp(from, '✅ You have no open tasks. Great work!');
    return;
  }

  const lines = open.map(t => {
    const endIso = !t.endDate
      ? null
      : typeof (t.endDate as any).toDate === 'function'
        ? (t.endDate as any).toDate().toISOString()
        : String(t.endDate);
    const dueStr = endIso ? formatDate(endIso) : 'Not set';
    return `• *${t.taskId}* — ${t.description.slice(0, 50)} [${t.status}] Due: ${dueStr}`;
  });

  await sendWhatsApp(from, [`📋 *Your Open Tasks (${open.length}):*`, '', ...lines].join('\n'));
}

