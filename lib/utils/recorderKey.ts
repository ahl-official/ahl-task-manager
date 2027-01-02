import { createHmac, timingSafeEqual } from 'crypto';
import { NextRequest } from 'next/server';
import { getSession } from '@/lib/utils/auth';
import { adminGetUserByUid } from '@/lib/firebase/users';

/**
 * The recorder phone's own key, so it does not depend on a login that ends after 14 days.
 * It is accepted only by the two upload routes. It stops working when the account it was
 * made for is deactivated or is no longer an admin, and after two years.
 */
const LIFETIME_MS = 2 * 365 * 24 * 60 * 60 * 1000;

function secrets(): string[] {
  const primary = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET;
  if (process.env.NODE_ENV === 'production' && (!primary || primary.length < 32)) {
    throw new Error('SESSION_SECRET must contain at least 32 characters in production');
  }
  return [primary || 'ahl-dev-session-secret', process.env.SESSION_SECRET_PREVIOUS || ''].filter(Boolean);
}

// The prefix keeps these apart from session cookies: neither can be passed off as the other.
const sign = (payload: string, secret: string) =>
  createHmac('sha256', secret).update(`recorder:${payload}`).digest('base64url');

export function createRecorderKey(uid: string): string {
  const payload = Buffer.from(JSON.stringify({ uid, exp: Date.now() + LIFETIME_MS })).toString('base64url');
  return `${payload}.${sign(payload, secrets()[0])}`;
}

async function adminForKey(key: string): Promise<{ uid: string; role: string } | null> {
  const [payload, signature] = key.split('.');
  if (!payload || !signature) return null;
  const given = Buffer.from(signature);
  const genuine = secrets().some(secret => {
    const expected = Buffer.from(sign(payload, secret));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
  if (!genuine) return null;
  const { uid, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (!uid || !(exp > Date.now())) return null;
  const user = await adminGetUserByUid(uid);
  if (!user || user.isActive === false || user.role !== 'admin') return null;
  return { uid, role: user.role };
}

/** Who is uploading: the phone's key if it sent a good one, otherwise the logged-in session. */
export async function getUploader(req: NextRequest): Promise<{ uid: string; role: string } | null> {
  const key = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  return (key ? await adminForKey(key) : null) ?? getSession();
}
