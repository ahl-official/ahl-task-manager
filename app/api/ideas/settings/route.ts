import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';

export interface IdeaSettings {
  allowedGroupIds: string[];
  wahaSession: string;
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ success: false, error: 'Admin only' }, { status: 403 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  try {
    const data = await cfApi<IdeaSettings>('/idea-settings');
    return NextResponse.json({ success: true, data });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to fetch idea settings' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ success: false, error: 'Admin only' }, { status: 403 });
  if (!hasCloudflareApi()) return NextResponse.json({ success: false, error: 'Cloudflare D1 is not configured' }, { status: 503 });

  const body = await req.json().catch(() => ({}));
  try {
    await cfApi('/idea-settings', {
      method: 'PUT',
      body: JSON.stringify({
        allowedGroupIds: Array.isArray(body.allowedGroupIds) ? body.allowedGroupIds.map(String) : [],
        wahaSession: String(body.wahaSession || 'processC'),
        enabled: Boolean(body.enabled),
        updatedBy: session.name,
      }),
    });
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to update idea settings' }, { status: 500 });
  }
}
