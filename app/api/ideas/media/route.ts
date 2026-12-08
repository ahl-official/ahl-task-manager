import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/utils/auth';

// Idea attachments live on WAHA, which requires the API key to fetch — never expose
// that key to the browser. This proxies the request server-side instead, and only
// ever fetches a URL that's actually under our own configured WAHA host (prevents
// this becoming an open SSRF proxy to arbitrary URLs).
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });

  const target = req.nextUrl.searchParams.get('url') || '';
  const wahaBase = (process.env.WAHA_URL || '').replace(/\/+$/, '');
  if (!wahaBase || !target.startsWith(`${wahaBase}/`)) {
    return NextResponse.json({ success: false, error: 'Invalid media URL' }, { status: 400 });
  }

  try {
    const apiKey = process.env.WAHA_API_KEY || '';
    const res = await fetch(target, { headers: apiKey ? { 'X-Api-Key': apiKey } : {} });
    if (!res.ok) return NextResponse.json({ success: false, error: 'Media not found' }, { status: 404 });
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const buf = await res.arrayBuffer();
    return new NextResponse(buf, {
      headers: { 'content-type': contentType, 'cache-control': 'private, max-age=3600' },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Failed to fetch media' }, { status: 500 });
  }
}
