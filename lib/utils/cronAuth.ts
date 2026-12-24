import { timingSafeEqual } from 'crypto';
import { getSession } from './auth';

export async function isCronOrAdmin(req: Request): Promise<boolean> {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    // Vercel's own cron invocation carries no session cookie, only this header - if the
    // secret is missing, every scheduled job silently 401s with nothing else to show for
    // it. Log loudly so this surfaces instead of looking like "reminders just stopped".
    console.error('[isCronOrAdmin] CRON_SECRET is not configured - scheduled cron requests will be rejected');
  }
  const supplied = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  if (secret) {
    const expected = Buffer.from(secret), actual = Buffer.from(supplied);
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) return true;
  }
  return (await getSession())?.role === 'admin';
}
