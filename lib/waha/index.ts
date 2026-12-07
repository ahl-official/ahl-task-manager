import { adminLog } from '@/lib/firebase/scores';
import { VINITT_UID } from '@/lib/utils/names';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';

const WAHA_URL = process.env.WAHA_URL!;
const WAHA_SESSION = process.env.WAHA_SESSION ?? 'default';
const WAHA_API_KEY = process.env.WAHA_API_KEY ?? '';
const PORTAL_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://ahl-task-manager.vercel.app';

export function allWhatsAppDisabled(): boolean {
  return process.env.DISABLE_ALL_WHATSAPP === 'true' || process.env.DISABLE_ALL_WHATSAPP === '1';
}

export function voiceupWhatsAppDisabled(): boolean {
  return allWhatsAppDisabled() || process.env.DISABLE_VOICEUP_WHATSAPP === 'true' || process.env.DISABLE_VOICEUP_WHATSAPP === '1';
}

export function automatedWhatsAppDisabled(): boolean {
  return allWhatsAppDisabled() || process.env.DISABLE_WHATSAPP === 'true' || process.env.DISABLE_WHATSAPP === '1';
}

function buildHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (WAHA_API_KEY) headers['X-Api-Key'] = WAHA_API_KEY;
  return headers;
}

/**
 * Resolves a WhatsApp LID (e.g. "168951329857550@lid" or bare "168951329857550")
 * to the underlying phone number's digits (e.g. "919967716945"), via WAHA's
 * /lids/{lid} lookup. Returns null if unresolvable so callers can fall back.
 */
export async function resolveLidToPhone(lid: string, session: string = WAHA_SESSION): Promise<string | null> {
  const bareLid = String(lid ?? '').replace('@lid', '').trim();
  if (!WAHA_URL || !bareLid) return null;
  try {
    const res = await fetch(`${WAHA_URL}/api/${encodeURIComponent(session)}/lids/${encodeURIComponent(bareLid)}`, {
      method: 'GET',
      headers: buildHeaders(),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null) as { pn?: string } | null;
    if (!data?.pn) return null;
    return String(data.pn).replace('@c.us', '').replace(/\D/g, '') || null;
  } catch (err) {
    console.warn('[WAHA] resolveLidToPhone failed:', (err as Error).message);
    return null;
  }
}

/** React to a message with an emoji (e.g. acknowledgement). Returns true on success. */
export async function sendReaction(messageId: string, reaction: string, session: string = WAHA_SESSION): Promise<boolean> {
  if (!WAHA_URL || !messageId) return false;
  try {
    const res = await fetch(`${WAHA_URL}/api/reaction`, {
      method: 'PUT',
      headers: buildHeaders(),
      body: JSON.stringify({ messageId, reaction, session }),
    });
    return res.ok;
  } catch (err) {
    console.warn('[WAHA] sendReaction failed:', (err as Error).message);
    return false;
  }
}

/**
 * Sends plain text to an arbitrary chatId (e.g. a group's "...@g.us" id) as-is —
 * unlike sendWhatsApp(), this does NOT run the phone-number normalization,
 * DISABLE_WHATSAPP, or Vinitt-suppression logic, since none of those apply to a
 * group chat id. Used only for the Idea List's group-chat acknowledgements.
 */
export async function sendGroupText(chatId: string, text: string, session: string = WAHA_SESSION): Promise<boolean> {
  if (!WAHA_URL || !chatId) return false;
  try {
    const res = await fetch(`${WAHA_URL}/api/sendText`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({ session, chatId, text }),
    });
    return res.ok;
  } catch (err) {
    console.warn('[WAHA] sendGroupText failed:', (err as Error).message);
    return false;
  }
}

/** Digits only; ensures Indian country code 91 when missing (no double-prefix). */
export function normalizeWa(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('91') && digits.length >= 12) return digits;
  const last10 = digits.slice(-10);
  if (last10.length === 10) return `91${last10}`;
  return digits;
}

function formatWaId(waNumber: string): string {
  // WAHA expects "919876543210@c.us"
  const digits = normalizeWa(waNumber);
  return `${digits}@c.us`;
}

type ResolveChatIdResult =
  | { ok: true; chatId: string }
  | { ok: false; chatId: string; error: string; status?: number; body?: string };

export type SendWhatsAppResult = {
  ok: boolean;
  chatId: string;
  status?: number;
  body?: string;
  error?: string;
};

async function resolveChatId(waNumber: string): Promise<ResolveChatIdResult> {
  const fallbackChatId = formatWaId(waNumber);
  const phone = normalizeWa(waNumber);

  if (!WAHA_URL || !phone) {
    return { ok: true, chatId: fallbackChatId };
  }

  const url = `${WAHA_URL}/api/contacts/check-exists?phone=${encodeURIComponent(phone)}&session=${encodeURIComponent(WAHA_SESSION)}`;

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: buildHeaders(),
    });
    const body = await res.text();

    if (!res.ok) {
      console.warn(`WAHA contact check failed: ${res.status}`, body);
      return { ok: true, chatId: fallbackChatId };
    }

    const data = JSON.parse(body) as { numberExists?: boolean; chatId?: string; pn?: string };
    if (data.numberExists === false) {
      return {
        ok: false,
        chatId: fallbackChatId,
        status: res.status,
        body,
        error: 'WhatsApp number does not exist according to WAHA',
      };
    }

    const validChatId = data.pn || (data.chatId && !data.chatId.endsWith('@lid') ? data.chatId : fallbackChatId);
    return { ok: true, chatId: validChatId };
  } catch (err) {
    console.warn('WAHA contact check error', err);
    return { ok: true, chatId: fallbackChatId };
  }
}

let sendQueue = Promise.resolve();

function enqueueSend<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    sendQueue = sendQueue
      .then(async () => {
        try {
          const res = await fn();
          // 2-second gap between each employee's message so they never arrive at the same second
          await new Promise(r => setTimeout(r, 2000));
          resolve(res);
        } catch (err) {
          reject(err);
        }
      })
      .catch((err) => {
        reject(err);
      });
  });
}

let cachedVinittWa: string | null = '919820188505';
let lastVinittWaFetch = 0;

export async function getVinittWa(): Promise<string | null> {
  const now = Date.now();
  if (cachedVinittWa && now - lastVinittWaFetch < 300_000) {
    return cachedVinittWa;
  }
  try {
    if (hasCloudflareApi()) {
      const u = await cfApi<{ waNumber?: string; wa_number?: string }>(`/users/by-uid?uid=${encodeURIComponent(VINITT_UID)}`).catch(() => null);
      if (u) {
        cachedVinittWa = String(u.waNumber || u.wa_number || '').replace(/\D/g, '');
        lastVinittWaFetch = now;
        return cachedVinittWa;
      }
    }
  } catch { }
  return cachedVinittWa || '919820188505';
}

export function isVinittWa(waNumber: unknown, recipientUid?: string): boolean {
  if (recipientUid === VINITT_UID || recipientUid === 'user-vinitt') return true;
  const digits = String(waNumber ?? '').replace(/\D/g, '');
  if (digits.length >= 10 && digits.endsWith('9820188505')) return true;
  if (cachedVinittWa && digits.length >= 10 && cachedVinittWa.endsWith(digits.slice(-10))) return true;
  return false;
}

export function isOtpMessage(text: string): boolean {
  if (!text) return false;
  const heading = text.split('\n', 1)[0] || '';
  return (
    heading.toLowerCase().includes('otp') ||
    text.toLowerCase().includes('login otp') ||
    text.toLowerCase().includes('otp is') ||
    text.toLowerCase().includes('verification code is:')
  );
}

export function isTaskCreationMessage(text: string): boolean {
  if (!text) return false;
  const heading = text.split('\n', 1)[0] || '';
  return (
    heading.includes('Task Assigned') ||
    heading.includes('Task Created') ||
    heading.includes('Task Delegated') ||
    text.startsWith('📋 *New Task Assigned') ||
    text.startsWith('📌 *New') ||
    text.startsWith('📌 *Task Created')
  );
}

function isEssentialMessage(text: string, options?: { bypassDisable?: boolean }): boolean {
  if (options?.bypassDisable === true) return true;
  return isOtpMessage(text) || isTaskCreationMessage(text);
}

export async function sendWhatsApp(
  waNumber: string,
  text: string,
  taskId?: string,
  options?: { bypassDisable?: boolean; recipientUid?: string },
): Promise<SendWhatsAppResult> {
  if (allWhatsAppDisabled()) {
    return { ok: false, chatId: formatWaId(waNumber), error: 'All WhatsApp sending disabled (DISABLE_ALL_WHATSAPP)' };
  }
  return enqueueSend(async () => {
    if (!process.env.WAHA_URL) {
      return { ok: true, chatId: formatWaId(waNumber) };
    }

    // Ensure Vinitt's WA number is dynamically loaded by user-vinitt
    await getVinittWa().catch(() => { });

    // DISABLE_WHATSAPP=true only suppresses background triggers/reminders/crons.
    // OTP sending and Task Creation notifications always send.
    const isEssential = isEssentialMessage(text, options);
    if (automatedWhatsAppDisabled() && !isEssential) {
      return { ok: true, chatId: formatWaId(waNumber) };
    }

    // Exception: Vinitt Sir (identified by UID user-vinitt) must ONLY receive Task Creation messages (and Login OTP)
    if (isVinittWa(waNumber, options?.recipientUid) && !isTaskCreationMessage(text) && !isOtpMessage(text)) {
      console.log(`[WAHA] Suppressed message for Vinitt Sir (${waNumber}, UID: ${options?.recipientUid || VINITT_UID}) — only task creation allowed`);
      return { ok: true, chatId: formatWaId(waNumber) };
    }

    const resolved = await resolveChatId(waNumber);
    if (!resolved.ok) {
      console.warn(`[WAHA] Skipped send — number does not exist on WA: ${waNumber}`);
      return { ok: false, chatId: resolved.chatId, status: resolved.status, error: resolved.error };
    }

    const chatId = resolved.chatId;

    try {
      const res = await fetch(`${WAHA_URL}/api/sendText`, {
        method: 'POST',
        headers: buildHeaders(),
        body: JSON.stringify({
          session: WAHA_SESSION,
          chatId,
          text,
        }),
      });

      const body = await res.text();

      if (!res.ok) {
        console.error(`WAHA sendText error: ${res.status}`, body);
        await adminLog('SEND_WA', `FAILED send to ${waNumber}`, {
          meta: { chatId, error: body, status: res.status },
          taskId,
        });
        return { ok: false, chatId, status: res.status, body, error: body };
      }

      await adminLog('SEND_WA', `Sent to ${waNumber}: ${text.slice(0, 50)}...`, {
        meta: { chatId },
        taskId,
      });

      return { ok: true, chatId, status: res.status, body };
    } catch (err) {
      console.error('WAHA sendWhatsApp network error', err);
      await adminLog('SEND_WA', `FAILED network send to ${waNumber}`, {
        meta: { chatId, error: String(err) },
        taskId,
      });
      return { ok: false, chatId, error: String(err) };
    }
  });
}

/** Send a PDF/document via WAHA POST /api/sendFile (base64 body). */
export async function sendWhatsAppFile(input: {
  waNumber: string;
  filename: string;
  mimetype?: string;
  data: Buffer | Uint8Array;
  caption?: string;
  taskId?: string;
  recipientUid?: string;
}): Promise<SendWhatsAppResult> {
  if (allWhatsAppDisabled()) {
    return { ok: false, chatId: formatWaId(input.waNumber), error: 'All WhatsApp sending disabled (DISABLE_ALL_WHATSAPP)' };
  }
  await getVinittWa().catch(() => { });
  if (automatedWhatsAppDisabled() || !process.env.WAHA_URL || isVinittWa(input.waNumber, input.recipientUid)) {
    return { ok: true, chatId: formatWaId(input.waNumber) };
  }

  const resolved = await resolveChatId(input.waNumber);
  if (!resolved.ok) {
    return { ok: false, chatId: resolved.chatId, error: resolved.error };
  }

  const chatId = resolved.chatId;
  const base64 = Buffer.isBuffer(input.data)
    ? input.data.toString('base64')
    : Buffer.from(input.data).toString('base64');
  const mimetype = input.mimetype || 'application/pdf';

  try {
    const res = await fetch(`${WAHA_URL}/api/sendFile`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({
        session: WAHA_SESSION,
        chatId,
        file: {
          mimetype,
          filename: input.filename,
          data: base64,
        },
        caption: input.caption,
      }),
    });

    const body = await res.text();
    if (!res.ok) {
      console.error(`WAHA sendFile error: ${res.status}`, body);
      return { ok: false, chatId, status: res.status, body, error: body };
    }

    return { ok: true, chatId, status: res.status, body };
  } catch (err) {
    console.error('WAHA sendWhatsAppFile network error', err);
    return { ok: false, chatId, error: String(err) };
  }
}

/**
 * Exact Apps Script helper:
 * whatsappWaha.sendWhatsAppPdfFromDriveLink(phone, pdfUrl, 'processC', message)
 * Sends PDF via WAHA using a Drive file URL.
 */
export async function sendWhatsAppPdfFromDriveLink(
  waNumber: string,
  driveUrl: string,
  _processName: string,
  message: string,
  recipientUid?: string,
): Promise<SendWhatsAppResult> {
  if (allWhatsAppDisabled()) {
    return { ok: false, chatId: formatWaId(waNumber), error: 'All WhatsApp sending disabled (DISABLE_ALL_WHATSAPP)' };
  }
  await getVinittWa().catch(() => { });
  if (automatedWhatsAppDisabled() || !process.env.WAHA_URL || isVinittWa(waNumber, recipientUid)) {
    return { ok: true, chatId: formatWaId(waNumber) };
  }

  const resolved = await resolveChatId(waNumber);
  if (!resolved.ok) {
    return { ok: false, chatId: resolved.chatId, error: resolved.error };
  }

  const chatId = resolved.chatId;

  try {
    const res = await fetch(`${WAHA_URL}/api/sendFile`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({
        session: WAHA_SESSION,
        chatId,
        file: {
          url: driveUrl,
          filename: 'Monthly_Report.pdf',
        },
        caption: message,
      }),
    });

    const body = await res.text();
    if (!res.ok) {
      console.error(`WAHA sendWhatsAppPdfFromDriveLink error: ${res.status}`, body);
      return { ok: false, chatId, status: res.status, body, error: body };
    }

    return { ok: true, chatId, status: res.status, body };
  } catch (err) {
    console.error('WAHA sendWhatsAppPdfFromDriveLink error', err);
    return { ok: false, chatId, error: String(err) };
  }
}

// ─── Message templates ──────────────────────────────────────────────────────

export function msgTaskAssigned(task: {
  taskId: string;
  description: string;
  priority: string;
  endDate: string;
  createdByName: string;
  acceptanceRequired?: boolean;
  datesRequired?: boolean;
}): string {
  const actionLines = task.datesRequired
    ? [
      `Please open the portal and set the start date and due date before completing this task.`,
      `Portal: ${PORTAL_URL}`,
    ]
    : task.acceptanceRequired === false
      ? [
        `This task is active. Acceptance is not required.`,
        `Open the portal: ${PORTAL_URL}`,
      ]
      : [
        `Reply *ACCEPT ${task.taskId}* to accept`,
        `Or open the portal: ${PORTAL_URL}`,
      ];

  return [
    `📋 *New Task Assigned: ${task.taskId}*`,
    ``,
    `*Description:* ${task.description}`,
    `*Priority:* ${task.priority}`,
    `*Due:* ${task.endDate}`,
    `*Assigned by:* ${task.createdByName}`,
    ``,
    ...actionLines,
  ].join('\n');
}

export function msgRecurringTaskAssigned(task: {
  taskId: string;
  category: string;
  description: string;
  assignedToName: string;
  priority?: string;
  createdByName?: string;
  startDate?: string;
  endDate?: string;
}): string {
  const categoryLabel = task.category || 'Task';
  const header = `📌 *New ${categoryLabel} Task Assigned: ${task.taskId}*`;
  const priorityLine = task.priority ? `\n*Priority:* ${task.priority}` : '';
  const dateLine = task.endDate ? `\n*Due / Schedule:* ${task.endDate}` : '';
  const creatorLine = task.createdByName ? `\n*Assigned by:* ${task.createdByName}` : '';

  return [
    header,
    ``,
    `*Task:* ${task.description}`,
    `*Category:* ${categoryLabel}${priorityLine}${dateLine}${creatorLine}`,
    ``,
    `To mark complete, reply: *DONE ${task.taskId}* or open: ${PORTAL_URL}`,
  ].join('\n');
}

export function msgLoginOtp(otp: string): string {
  return [
    `*AHL Task Manager Login OTP*`,
    ``,
    `Your verification code is: *${otp}*`,
    ``,
    `This code expires in 5 minutes. Do not share it with anyone.`,
  ].join('\n');
}

export function msgTaskAccepted(task: { taskId: string; assignedToName: string }): string {
  return `✅ *${task.taskId}* accepted by ${task.assignedToName}. Task is now In Progress.`;
}

export function msgTaskCompleted(task: {
  taskId: string;
  description: string;
  assignedToName: string;
}): string {
  return [
    `🏁 *Task Completed: ${task.taskId}*`,
    ``,
    `${task.assignedToName} has marked this task as complete.`,
    ``,
    `*Task:* ${task.description}`,
    ``,
    `Please verify: Reply *VERIFY ${task.taskId}* or open the portal: ${PORTAL_URL}`,
  ].join('\n');
}

export function msgTaskVerified(task: { taskId: string; handoffName: string }): string {
  return `🎉 *Task ${task.taskId}* has been verified by ${task.handoffName}. Great work!`;
}

export function msgRevisionRequested(task: {
  taskId: string;
  description: string;
  requestedByName: string;
  requestedDate: string;
  reason: string;
}): string {
  return [
    `📅 *Revision Requested: ${task.taskId}*`,
    ``,
    `*Requested by:* ${task.requestedByName}`,
    `*New date requested:* ${task.requestedDate}`,
    `*Reason:* ${task.reason}`,
    ``,
    `Please review and approve/reject in the portal: ${PORTAL_URL}`,
  ].join('\n');
}

export function msgRevisionApproved(task: {
  taskId: string;
  newDate: string;
}): string {
  return `✅ Your revision request for *${task.taskId}* has been *approved*. New due date: ${task.newDate}`;
}

export function msgRevisionRejected(task: { taskId: string }): string {
  return `❌ Your revision request for *${task.taskId}* has been *rejected*. Original due date remains. Open portal for details: ${PORTAL_URL}`;
}

export function msgReminder(task: {
  taskId: string;
  description: string;
  endDate: string;
  urgency: '48h' | '24h' | 'today' | 'overdue';
}): string {
  const urgencyText = {
    '48h': '⏰ Due in 48 hours',
    '24h': '⚠️ Due tomorrow',
    'today': '🔴 Due TODAY',
    'overdue': '🚨 OVERDUE',
  }[task.urgency];

  return [
    `${urgencyText}: *${task.taskId}*`,
    ``,
    `${task.description}`,
    `*Due:* ${task.endDate}`,
    ``,
    `Reply *DONE ${task.taskId}* when complete, or open portal for revised dates: ${PORTAL_URL}`,
  ].join('\n');
}

export function msgRecentOverdueTasks(input: {
  name: string;
  tasks: {
    taskId: string;
    description: string;
    dueDate: string;
    daysOverdue: number;
  }[];
}): string {
  const numberEmojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
  const list = input.tasks
    .map((task, index) => {
      const prefix = numberEmojis[index] || `${index + 1}.`;
      const daysText = task.daysOverdue === 1 ? '1 day late' : `${task.daysOverdue} days late`;
      return `${prefix} *${task.taskId}* - ${task.description}\n   📅 *Due Date:* ${task.dueDate} (${daysText})`;
    })
    .join('\n\n');

  return [
    `🚨 *Overdue Task Reminder*`,
    ``,
    `Hi ${input.name}, you have ${input.tasks.length} task(s) from the last 2 days that are pending completion:`,
    ``,
    list,
    ``,
    `Please complete or request an extension in the portal: ${PORTAL_URL}`,
  ].join('\n');
}

export function msgDailyHighPriorityTasks(input: {
  name: string;
  tasks: {
    taskId: string;
    description: string;
    endDate: string;
    status: string;
  }[];
}): string {
  if (input.tasks.length === 0) {
    return [
      `Good morning ${input.name},`,
      ``,
      `You have no open one-time tasks right now.`,
      ``,
      `Portal: ${PORTAL_URL}`,
    ].join('\n');
  }

  const lines = input.tasks.map((task, index) =>
    `${index + 1}. *${task.taskId}* - ${task.description}\n   Due: ${task.endDate} | ${task.status}`
  );

  return [
    `Good morning ${input.name},`,
    ``,
    `*Your first ${input.tasks.length} one-time tasks for today:*`,
    ``,
    ...lines,
    ``,
    `Please check the rest of your tasks on the portal: ${PORTAL_URL}`,
  ].join('\n');
}

/** Matches newdelegation sendDailyTaskReminderMorning tone exactly. */
export function msgDailyTasksDueToday(input: {
  name: string;
  dateLabel: string;
  tasks: { description: string; endDate?: string }[];
}): string {
  if (input.tasks.length === 0) {
    return [
      `📌 *Today's Task Reminder*`,
      ``,
      `📅 *Date: ${input.dateLabel}*`,
      ``,
      `Hi ${input.name}, you have no tasks due today.`,
      ``,
      `Portal: ${PORTAL_URL}`,
    ].join('\n');
  }

  const numberEmojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
  const list = input.tasks
    .map((task, index) => {
      const prefix = numberEmojis[index] || `${index + 1}.`;
      return `${prefix} ${task.description}`;
    })
    .join('\n\n');

  return [
    `📌 *Today's Task Reminder*`,
    ``,
    `📅 *Date: ${input.dateLabel}*`,
    ``,
    `Here is your assigned task for today:`,
    ``,
    list,
  ].join('\n');
}

/** Matches high priority (Red Ball 🔴) reminder message. */
export function msgHighPriorityRedBall(input: {
  name: string;
  tasks: { taskId?: string; description: string; deadline: string }[];
}): string {
  const list = input.tasks
    .map((task, index) => {
      const idPrefix = task.taskId ? `*${task.taskId}* — ` : '';
      return `${index + 1}. ${idPrefix}${task.description}\nDeadline: ${task.deadline}`;
    })
    .join('\n\n');

  const firstTaskId = input.tasks.find(t => t.taskId)?.taskId || 'T-XXXX';

  return [
    `Hello ${input.name},`,
    ``,
    `Below is the High Priority Task 🔴. Please Complete it as soon as possible because it may cause problems in the future.`,
    ``,
    list,
    ``,
    `To mark complete, reply: *DONE ${firstTaskId}* or open: ${PORTAL_URL}`,
  ].join('\n');
}


export function msgChecklistReminder(input: {
  name: string;
  category: 'Daily' | 'Weekly' | 'Monthly';
  tasks: {
    taskId: string;
    description: string;
    status: string;
  }[];
}): string {
  const label = input.category === 'Daily'
    ? 'daily tasks'
    : input.category === 'Weekly'
      ? 'weekly tasks'
      : 'monthly tasks';

  if (input.tasks.length === 0) {
    return [
      `Hi ${input.name},`,
      ``,
      `Your ${label} are already marked complete for this period.`,
      ``,
      `Portal: ${PORTAL_URL}/portal/checklist?category=${encodeURIComponent(input.category)}`,
    ].join('\n');
  }

  const lines = input.tasks.slice(0, 5).map((task, index) =>
    `${index + 1}. *${task.taskId}* - ${task.description}\n   ${task.status}`
  );

  return [
    `Hi ${input.name},`,
    ``,
    `Please mark your ${label} complete on the portal:`,
    ``,
    ...lines,
    ``,
    `Open checklist: ${PORTAL_URL}/portal/checklist?category=${encodeURIComponent(input.category)}`,
  ].join('\n');
}

export function msgReviseRedirect(taskId: string): string {
  return [
    `To request a revised date for *${taskId}*, please use the portal:`,
    ``,
    `${PORTAL_URL}`,
    ``,
    `Open the task → Date Management → Request Revised Date`,
  ].join('\n');
}

export function msgCoordinatorNotification(task: {
  taskId: string;
  description: string;
  assignedToName: string;
  priority: string;
}): string {
  return [
    `📌 *Task Created: ${task.taskId}*`,
    ``,
    `*Task:* ${task.description}`,
    `*Assigned to:* ${task.assignedToName}`,
    `*Priority:* ${task.priority}`,
  ].join('\n');
}

export function msgUnifiedRecurringReminder(input: {
  name: string;
  dateLabel: string;
  tasks: {
    category: 'Daily' | 'Weekly' | 'Monthly' | string;
    description: string;
  }[];
}): string {
  if (input.tasks.length === 0) {
    return [
      `Hello ${input.name},`,
      ``,
      `📅 *Date: ${input.dateLabel}*`,
      ``,
      `You have no pending recurring tasks scheduled for today.`,
      ``,
      `Portal: ${PORTAL_URL}/portal/checklist`,
    ].join('\n');
  }

  const sections = input.tasks.map((t, idx) => {
    return `${idx + 1}. *[${t.category} Task]*\n${t.description.trim()}`;
  }).join('\n\n---\n\n');

  return [
    `Hello ${input.name},`,
    ``,
    `📅 *Checklist for Today (${input.dateLabel})*`,
    ``,
    `Here is your checklist assigned for today:`,
    ``,
    sections,
    ``,
    `Please complete and mark done in the portal:`,
    `${PORTAL_URL}/portal/checklist`,
  ].join('\n');
}


