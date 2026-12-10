import { NextRequest, NextResponse } from 'next/server';
import { adminAuth } from '@/lib/firebase/admin';
import { verifyOtpSession } from '@/lib/firebase/otp';
import { adminLog } from '@/lib/firebase/scores';
import { isFirestoreQuotaError } from '@/lib/firebase/errors';
import { cfApi, CloudflareApiError, hasCloudflareApi } from '@/lib/cloudflare/api';
import { createSessionCookie, setSessionCookieHeaders } from '@/lib/utils/auth';
import { isHelpdeskAdminUid } from '@/lib/utils/access';

// POST /api/auth/verify-otp
// Body: { sessionId: string, otp: string }
// Returns Firebase custom token + user info
export async function POST(req: NextRequest) {
  try {
    const { sessionId, otp } = await req.json();

    if (!sessionId || !otp) {
      return NextResponse.json({ success: false, error: 'OTP session and code are required' }, { status: 400 });
    }

    const normalizedOtp = String(otp).replace(/\D/g, '');
    if (normalizedOtp.length !== 6) {
      return NextResponse.json({ success: false, error: 'Enter the 6-digit OTP' }, { status: 400 });
    }

    if (hasCloudflareApi()) {
      const data = await cfApi<{ user: { uid: string; name: string; role: any; department: string; waNumber: string } }>('/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ sessionId, otp: normalizedOtp }),
      }, { auth: false });

      const sessionCookie = await createSessionCookie(data.user);
      const headers = setSessionCookieHeaders(sessionCookie);
      const res = NextResponse.json({
        success: true,
        data: {
          user: {
            ...data.user,
            isHelpdeskAdmin: isHelpdeskAdminUid(data.user.uid),
          },
        },
      });
      res.headers.set('Set-Cookie', headers['Set-Cookie']);
      return res;
    }

    const user = await verifyOtpSession(sessionId, normalizedOtp);

    const customToken = await adminAuth.createCustomToken(user.uid, {
      role:       user.role,
      department: user.department,
      waNumber:   user.waNumber,
      name:       user.name,
    });

    if (!sessionId.startsWith('stateless.')) {
      await adminLog('INBOUND_WA', `OTP login verified: ${user.name}`, { uid: user.uid });
    }

    const sessionCookie = await createSessionCookie({
      uid:        user.uid,
      name:       user.name,
      role:       user.role,
      department: user.department,
      waNumber:   user.waNumber,
    });
    const headers = setSessionCookieHeaders(sessionCookie);

    const res = NextResponse.json({
      success: true,
      data: {
        customToken,
        user: {
          uid:        user.uid,
          name:       user.name,
          role:       user.role,
          department: user.department,
          waNumber:   user.waNumber,
        },
      },
    });
    res.headers.set('Set-Cookie', headers['Set-Cookie']);
    return res;
  } catch (err: any) {
    console.error('Verify OTP error', err);
    if (!(err instanceof CloudflareApiError) && isFirestoreQuotaError(err)) {
      return NextResponse.json({
        success: false,
        error: 'Firebase quota is exhausted right now. Please try again after quota resets or billing is enabled.',
      }, { status: 503 });
    }
    const status = typeof err?.status === 'number' && err.status >= 400 ? err.status : 401;
    return NextResponse.json({ success: false, error: err.message ?? 'OTP verification failed' }, { status });
  }
}
