import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import { Timestamp, FieldValue } from 'firebase-admin/firestore';
import { adminDb } from './admin';
import { adminGetUserByUid } from './users';
import type { AHLUser } from '@/types';

const COL = 'otpSessions';
const OTP_TTL_MINUTES = 5;
const MAX_ATTEMPTS = 5;

function getOtpSecret(): string {
  return process.env.OTP_SECRET || process.env.CRON_SECRET || process.env.FIREBASE_PRIVATE_KEY || 'ahl-task-manager';
}

function getVerificationOtpSecrets(): string[] {
  const disableLegacy = process.env.OTP_DISABLE_LEGACY_FALLBACK === 'true';
  const candidates = process.env.OTP_SECRET && disableLegacy
    ? [process.env.OTP_SECRET, process.env.OTP_SECRET_PREVIOUS]
    : [
        getOtpSecret(),
        process.env.OTP_SECRET_PREVIOUS,
        process.env.CRON_SECRET,
        process.env.FIREBASE_PRIVATE_KEY,
      ];
  return Array.from(new Set(candidates.filter((v): v is string => Boolean(v))));
}

function constantTimeHexEqual(a: string, b: string): boolean {
  const actualBuffer = Buffer.from(a);
  const expectedBuffer = Buffer.from(b);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

function hashOtp(sessionId: string, otp: string, secret = getOtpSecret()): string {
  return createHash('sha256')
    .update(`${sessionId}:${otp}:${secret}`)
    .digest('hex');
}

function signPayload(payload: string, secret = getOtpSecret()): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function verifySignature(payload: string, signature: string): boolean {
  return getVerificationOtpSecrets().some(secret => constantTimeHexEqual(signature, signPayload(payload, secret)));
}

function verifyOtpHash(sessionId: string, otp: string, expectedHash: string): boolean {
  return getVerificationOtpSecrets().some(secret => constantTimeHexEqual(expectedHash, hashOtp(sessionId, otp, secret)));
}

export function generateOtp(): string {
  return String(randomInt(100000, 1000000));
}

export async function createOtpSession(user: AHLUser, otp: string): Promise<{ sessionId: string; expiresAt: string }> {
  const sessionId = randomBytes(24).toString('hex');
  const expiresAtDate = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);
  const ref = adminDb.collection(COL).doc(sessionId);

  await ref.set({
    id: sessionId,
    uid: user.uid,
    waNumber: user.waNumber,
    waNumberLast10: user.waNumberLast10,
    otpHash: hashOtp(sessionId, otp),
    attempts: 0,
    used: false,
    expiresAt: Timestamp.fromDate(expiresAtDate),
    createdAt: Timestamp.now(),
  });

  return { sessionId, expiresAt: expiresAtDate.toISOString() };
}

export function createStatelessOtpSession(user: AHLUser, otp: string): { sessionId: string; expiresAt: string } {
  const sessionId = randomBytes(24).toString('hex');
  const expiresAtDate = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000);
  const payload = Buffer.from(JSON.stringify({
    id: sessionId,
    uid: user.uid,
    name: user.name,
    role: user.role,
    department: user.department,
    waNumber: user.waNumber,
    waNumberLast10: user.waNumberLast10,
    otpHash: hashOtp(sessionId, otp),
    expiresAt: expiresAtDate.toISOString(),
  })).toString('base64url');

  return {
    sessionId: `stateless.${payload}.${signPayload(payload)}`,
    expiresAt: expiresAtDate.toISOString(),
  };
}

export function verifyStatelessOtpSession(sessionToken: string, otp: string): AHLUser | null {
  const [, payload, signature] = sessionToken.split('.');
  if (!payload || !signature || !verifySignature(payload, signature)) return null;

  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (new Date(data.expiresAt).getTime() < Date.now()) {
    throw new Error('OTP expired. Please request a new code.');
  }

  if (!verifyOtpHash(data.id, otp, data.otpHash)) {
    throw new Error('Invalid OTP.');
  }

  return {
    uid: data.uid,
    name: data.name,
    role: data.role,
    department: data.department,
    waNumber: data.waNumber,
    waNumberLast10: data.waNumberLast10,
    isActive: true,
    createdAt: Timestamp.now(),
    updatedAt: Timestamp.now(),
  };
}

export async function verifyOtpSession(sessionId: string, otp: string): Promise<AHLUser> {
  if (sessionId.startsWith('stateless.')) {
    const user = verifyStatelessOtpSession(sessionId, otp);
    if (!user) throw new Error('Invalid OTP session. Please request a new code.');
    return user;
  }

  const ref = adminDb.collection(COL).doc(sessionId);
  const snap = await ref.get();

  if (!snap.exists) {
    throw new Error('OTP session not found. Please request a new code.');
  }

  const data = snap.data()!;

  if (data.used) {
    throw new Error('This OTP has already been used. Please request a new code.');
  }

  if ((data.attempts ?? 0) >= MAX_ATTEMPTS) {
    throw new Error('Too many incorrect attempts. Please request a new code.');
  }

  if (data.expiresAt.toMillis() < Date.now()) {
    throw new Error('OTP expired. Please request a new code.');
  }

  if (!verifyOtpHash(sessionId, otp, data.otpHash)) {
    await ref.update({
      attempts: FieldValue.increment(1),
      updatedAt: Timestamp.now(),
    });
    throw new Error('Invalid OTP.');
  }

  await ref.update({
    used: true,
    verifiedAt: Timestamp.now(),
  });

  const user = await adminGetUserByUid(data.uid);
  if (!user || !user.isActive) {
    throw new Error('User not found or inactive.');
  }

  return user;
}
