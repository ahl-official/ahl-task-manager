import { timingSafeEqual } from 'crypto';
import { cookies } from 'next/headers';
import type { SessionUser, UserRole } from '@/types';

const SESSION_COOKIE = 'ahl_session';
// Sessions are stateless (no server-side revocation list), so a demoted/deactivated
// user's cookie keeps working until it expires. 14 days bounds that exposure while
// still avoiding frequent re-logins for a WhatsApp-OTP-based login flow.
const SESSION_EXPIRY = 60 * 60 * 24 * 14 * 1000; // 14 days in ms
const encoder = new TextEncoder();

function base64url(input: ArrayBuffer | string): string {
  const bytes = typeof input === 'string' ? encoder.encode(input) : new Uint8Array(input);
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return Buffer.from(binary, 'binary').toString('base64url');
}

function fromBase64url(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function getPrimarySessionSecret(): string {
  const configuredSecret = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET;
  if (process.env.NODE_ENV === 'production' && (!configuredSecret || configuredSecret.length < 32)) {
    throw new Error('SESSION_SECRET must contain at least 32 characters in production');
  }
  return configuredSecret || 'ahl-dev-session-secret';
}

function getVerificationSessionSecrets(): string[] {
  const secrets = [getPrimarySessionSecret()];
  const previous = process.env.SESSION_SECRET_PREVIOUS;
  if (previous && !secrets.includes(previous)) {
    secrets.push(previous);
  }
  return secrets;
}

function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

async function signWithSecret(value: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return base64url(signature);
}

async function sign(value: string): Promise<string> {
  return signWithSecret(value, getPrimarySessionSecret());
}

export async function createSessionCookie(user: SessionUser): Promise<string> {
  const payload = base64url(JSON.stringify({
    ...user,
    exp: Date.now() + SESSION_EXPIRY,
  }));
  return `${payload}.${await sign(payload)}`;
}

export async function verifySessionCookie(sessionCookie: string): Promise<SessionUser | null> {
  try {
    const [payload, signature] = sessionCookie.split('.');
    if (!payload || !signature) return null;
    let verified = false;
    for (const secret of getVerificationSessionSecrets()) {
      const expected = await signWithSecret(payload, secret);
      if (constantTimeEqual(signature, expected)) {
        verified = true;
        break;
      }
    }
    if (!verified) return null;
    const decoded = JSON.parse(fromBase64url(payload));
    if (!decoded.exp || decoded.exp < Date.now()) return null;
    return {
      uid:        decoded.uid,
      name:       decoded.name as string ?? '',
      role:       decoded.role as UserRole ?? 'intern',
      department: decoded.department as string ?? '',
      waNumber:   decoded.waNumber as string ?? '',
    };
  } catch {
    return null;
  }
}

export async function getSession(): Promise<SessionUser | null> {
  const cookieStore = cookies();
  const cookie = cookieStore.get(SESSION_COOKIE);
  if (!cookie) return null;
  return verifySessionCookie(cookie.value);
}

export function setSessionCookieHeaders(sessionCookie: string) {
  const isProd = process.env.NODE_ENV === 'production';
  const secureFlag = isProd ? '; Secure' : '';
  return {
    'Set-Cookie': `${SESSION_COOKIE}=${sessionCookie}; Path=/; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=${SESSION_EXPIRY / 1000}`,
  };
}

export function clearSessionCookieHeaders() {
  const isProd = process.env.NODE_ENV === 'production';
  const secureFlag = isProd ? '; Secure' : '';
  return {
    'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly${secureFlag}; SameSite=Lax; Max-Age=0`,
  };
}
