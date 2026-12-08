import { NextResponse } from 'next/server';
import { cfApi, CloudflareApiError } from '@/lib/cloudflare/api';
import { getSession } from '@/lib/utils/auth';
import { allWhatsAppDisabled, msgTaskAssigned, sendWhatsApp, voiceupWhatsAppDisabled } from '@/lib/waha';
import type { SessionUser } from '@/types';

export interface VoiceupNotificationTask {
  taskId: string;
  description: string;
  priority: string;
  assignedTo: string;
  assignedToWa: string;
  createdByName: string;
}

/** Claim and dispatch the single assignment notification for a VoiceUp issue. */
export async function dispatchVoiceupAssignmentNotification(issueId: string) {
  if (voiceupWhatsAppDisabled()) {
    const reason = allWhatsAppDisabled()
      ? 'All WhatsApp sending disabled (DISABLE_ALL_WHATSAPP)'
      : 'VoiceUp WhatsApp notifications disabled (DISABLE_VOICEUP_WHATSAPP)';
    await cfApi(`/helpdesk/issues/${encodeURIComponent(issueId)}/notification-result`, {
      method: 'POST',
      body: JSON.stringify({ status: 'failed', error: reason }),
    }).catch(() => {});
    return { claimed: false, sent: false, disabled: true, error: reason };
  }

  const claim = await cfApi<{
    claimed: boolean;
    task: VoiceupNotificationTask | null;
  }>(`/helpdesk/issues/${encodeURIComponent(issueId)}/notification-claim`, {
    method: 'POST',
    body: JSON.stringify({}),
  });

  if (!claim.claimed || !claim.task?.assignedToWa) {
    return { claimed: claim.claimed, sent: false };
  }

  try {
    const waMessage = `${msgTaskAssigned({
      taskId: claim.task.taskId,
      description: claim.task.description,
      priority: claim.task.priority,
      endDate: 'Set by assignee in portal',
      createdByName: claim.task.createdByName,
      acceptanceRequired: false,
      datesRequired: true,
    })}\n\n⚠️ *HR Help Desk SLA Warning:* If this raised issue is not completed within the SLA deadline, a *-3 point* score penalty will be applied (up to 20 pts/month).`;

    const waRes = await sendWhatsApp(
      claim.task.assignedToWa,
      waMessage,
      claim.task.taskId,
      { recipientUid: claim.task.assignedTo },
    );

    await cfApi(`/helpdesk/issues/${encodeURIComponent(issueId)}/notification-result`, {
      method: 'POST',
      body: JSON.stringify({
        status: waRes.ok ? 'sent' : 'failed',
        error: waRes.ok ? null : (waRes.error || 'WAHA send failed'),
      }),
    }).catch(() => {});

    return { claimed: true, sent: waRes.ok, error: waRes.error || null };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'WAHA send error';
    await cfApi(`/helpdesk/issues/${encodeURIComponent(issueId)}/notification-result`, {
      method: 'POST',
      body: JSON.stringify({ status: 'failed', error: message }),
    }).catch(() => {});
    return { claimed: true, sent: false, error: message };
  }
}

/** Forward an authenticated VoiceUp request to the local/configured Cloudflare Worker. */
export async function withVoiceupSession(
  handler: (session: SessionUser) => Promise<NextResponse>,
): Promise<NextResponse> {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return await handler(session);
  } catch (err: unknown) {
    if (err instanceof CloudflareApiError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status || 500 });
    }
    const message = err instanceof Error ? err.message : 'VoiceUp request failed';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export { cfApi };
