import { NextRequest, NextResponse } from 'next/server';
import { cfApi, dispatchVoiceupAssignmentNotification, withVoiceupSession } from '@/lib/helpdesk/api';

export const dynamic = 'force-dynamic';

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  return withVoiceupSession(async session => {
    const detail = await cfApi<{
      issue: { id: string; reporterUid: string; assignedHrUid: string | null; waNotificationStatus?: string };
    }>(`/helpdesk/issues/${encodeURIComponent(params.id)}?uid=${encodeURIComponent(session.uid)}&role=${encodeURIComponent(session.role)}`);

    if (
      session.role !== 'admin' &&
      detail.issue.reporterUid !== session.uid &&
      detail.issue.assignedHrUid !== session.uid
    ) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    if (detail.issue.waNotificationStatus === 'sent') {
      return NextResponse.json({ success: true, data: { alreadySent: true, sent: false } });
    }

    const result = await dispatchVoiceupAssignmentNotification(params.id);
    return NextResponse.json({ success: true, data: result });
  });
}
