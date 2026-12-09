import { cfApi } from '@/lib/cloudflare/api';
import { adminMessaging } from '@/lib/firebase/admin';

export type VoiceupPushEvent =
  | 'issue_created'
  | 'solution_proposed'
  | 'issue_rejected'
  | 'issue_accepted';

interface ClaimedPushIssue {
  id: string;
  title: string;
  priority: string;
  resolutionDeadline?: string | null;
  effectiveDeadline?: string | null;
  slaRemainingSeconds?: number | null;
  reporterUid: string;
  taskId: string;
}

function formatRemainingTime(seconds?: number | null): string | null {
  if (seconds == null || !Number.isFinite(seconds)) return null;
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function formatUtcDeadline(iso?: string | null): string {
  if (!iso) return 'SLA pending';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'SLA pending';
  return `${d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })} IST`;
}

export async function dispatchVoiceupPush(issueId: string, event: VoiceupPushEvent) {
  const claim = await cfApi<{
    claimed: boolean;
    issue: ClaimedPushIssue | null;
    tokens: string[];
  }>(`/helpdesk/issues/${encodeURIComponent(issueId)}/push-claim`, {
    method: 'POST',
    body: JSON.stringify({ event }),
  });

  if (!claim.claimed || !claim.issue) {
    return { claimed: false, sent: false, reason: 'already_claimed_or_missing' };
  }

  const tokens = Array.isArray(claim.tokens) ? claim.tokens.filter(Boolean) : [];
  if (tokens.length === 0) {
    await cfApi(`/helpdesk/issues/${encodeURIComponent(issueId)}/push-result`, {
      method: 'POST',
      body: JSON.stringify({ event, status: 'failed' }),
    }).catch(() => {});
    return { claimed: true, sent: false, reason: 'no_registered_devices' };
  }

  const deadlineStr = formatUtcDeadline(claim.issue.effectiveDeadline || claim.issue.resolutionDeadline);
  const remainingStr = formatRemainingTime(claim.issue.slaRemainingSeconds);
  let title = '';
  let body = '';
  let channelId = 'helpdesk_updates';
  if (event === 'issue_created') {
    title = `New HelpDesk Issue (${claim.issue.priority})`;
    body = `${claim.issue.title} · Due ${deadlineStr} · Warning: -3 score pts if not completed in SLA`;
    channelId = 'helpdesk_hr_alerts';
  } else if (event === 'solution_proposed') {
    title = 'HR Proposed a Resolution';
    body = `${claim.issue.title} — Tap to review and respond`;
    channelId = 'helpdesk_updates';
  } else if (event === 'issue_rejected') {
    title = `Resolution Rejected (${claim.issue.priority})`;
    body = `${claim.issue.title} (${claim.issue.taskId || claim.issue.id}) — Solution rejected. SLA timer reset${remainingStr ? ` (${remainingStr} remaining)` : ` (due ${deadlineStr})`}.`;
    channelId = 'helpdesk_hr_alerts';
  } else {
    title = 'Issue Resolved by Employee';
    body = `${claim.issue.title} — Closed and verified`;
    channelId = 'helpdesk_hr_alerts';
  }

  try {
    const batch = await adminMessaging.sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: {
        type: `voiceup_${event}`,
        issueId: claim.issue.id,
        taskId: claim.issue.taskId || '',
        priority: claim.issue.priority || 'Medium',
        resolutionDeadline: claim.issue.effectiveDeadline || claim.issue.resolutionDeadline || '',
        slaRemainingSeconds: claim.issue.slaRemainingSeconds != null ? String(claim.issue.slaRemainingSeconds) : '',
        deepLink: `/portal/help?issueId=${encodeURIComponent(claim.issue.id)}`,
        targetScreen: 'issue_detail',
      },
      android: {
        priority: 'high',
        notification: {
          channelId,
          clickAction: 'OPEN_VOICEUP_ISSUE',
        },
      },
    });

    const invalidTokens: string[] = [];
    batch.responses.forEach((resp, idx) => {
      const code = resp.error?.code;
      if (
        !resp.success &&
        (code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token')
      ) {
        invalidTokens.push(tokens[idx]);
      }
    });

    const anySuccess = batch.successCount > 0;
    await cfApi(`/helpdesk/issues/${encodeURIComponent(issueId)}/push-result`, {
      method: 'POST',
      body: JSON.stringify({
        event,
        status: anySuccess ? 'sent' : 'failed',
        invalidTokens,
      }),
    }).catch(() => {});

    return { claimed: true, sent: anySuccess, successCount: batch.successCount, failureCount: batch.failureCount };
  } catch (err) {
    console.error('[VoiceUp Push] FCM send error:', err);
    await cfApi(`/helpdesk/issues/${encodeURIComponent(issueId)}/push-result`, {
      method: 'POST',
      body: JSON.stringify({ event, status: 'failed' }),
    }).catch(() => {});
    return { claimed: true, sent: false };
  }
}
