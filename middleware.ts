import { NextRequest, NextResponse } from 'next/server';

const PUBLIC_PATHS = ['/login', '/api/auth/login', '/api/auth/session', '/api/auth/verify-otp', '/api/webhook'];

// Routes that authenticate with a shared secret (CRON_SECRET / admin session checked
// inside the route itself, via isCronOrAdmin) rather than the session cookie — Vercel's
// own cron invocation carries no cookie, so these must bypass the default-deny check below.
const SECRET_OR_ADMIN_API_PATHS = [
  '/api/cron/',
  '/api/mis/cron',
  '/api/reminders/daily-pdf',
  '/api/reminders/daily-priority',
  '/api/reminders/high-priority',
  '/api/reminders/checklist',
  '/api/tasks',
];
const SECRET_OR_ADMIN_API_EXACT = ['/api/reminders'];

// The recorder phone sends its own key instead of a cookie; both routes check it themselves.
const PHONE_KEY_API_EXACT = ['/api/drafts/parts', '/api/drafts/finish'];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Allow public paths
  if (PUBLIC_PATHS.some(p => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  // Allow static files
  if (pathname.startsWith('/_next') || pathname.startsWith('/favicon')) {
    return NextResponse.next();
  }

  if (
    SECRET_OR_ADMIN_API_PATHS.some(p => pathname.startsWith(p)) ||
    SECRET_OR_ADMIN_API_EXACT.includes(pathname) ||
    PHONE_KEY_API_EXACT.includes(pathname)
  ) {
    return NextResponse.next();
  }

  // Check session cookie
  const session = req.cookies.get('ahl_session');
  if (!session) {
    if (pathname.startsWith('/admin') || pathname.startsWith('/portal')) {
      return NextResponse.redirect(new URL('/login', req.url));
    }
    // Default-deny: any other API route is assumed to need a logged-in session unless
    // explicitly listed above. A route that forgets its own getSession() check still
    // fails safe here instead of being open to the internet.
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
