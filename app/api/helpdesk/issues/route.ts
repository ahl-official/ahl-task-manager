import { NextRequest, NextResponse } from 'next/server';
import { cfApi, dispatchVoiceupAssignmentNotification, withVoiceupSession } from '@/lib/helpdesk/api';
import { dispatchVoiceupPush } from '@/lib/helpdesk/push';

export const dynamic = 'force-dynamic';

interface CreatedIssueResult {
  issue: {
    id: string;
    waNotificationStatus?: string;
  };
  task: unknown;
  deduplicated?: boolean;
}

export async function POST(req: NextRequest) {
  return withVoiceupSession(async session => {
    const body = await req.json();
    const idempotencyKey = req.headers.get('x-idempotency-key') || body?.idempotencyKey || undefined;
    const data = await cfApi<CreatedIssueResult>('/helpdesk/issues', {
      method: 'POST',
      body: JSON.stringify({
        title: body?.title,
        description: body?.description,
        priority: body?.priority,
        idempotencyKey,
        actorUid: session.uid,
        actorName: session.name,
      }),
    });

    if (data?.issue?.id && data.issue.waNotificationStatus !== 'sent') {
      await dispatchVoiceupAssignmentNotification(data.issue.id).catch(err => {
        console.error('[VoiceUp API] Notification dispatch error:', err);
      });
    }

    if (data?.issue?.id && !data?.deduplicated) {
      await dispatchVoiceupPush(data.issue.id, 'issue_created').catch(err => {
        console.error('[VoiceUp Push] Issue created push error:', err);
      });
    }

    return NextResponse.json({ success: true, data }, { status: data?.deduplicated ? 200 : 201 });
  });
}
