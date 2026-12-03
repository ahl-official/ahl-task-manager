import {
  collection, doc, getDoc, getDocs, setDoc,
  updateDoc, query, where, orderBy,
} from 'firebase/firestore';
import { Timestamp as AdminTimestamp } from 'firebase-admin/firestore';
import { db } from './client';
import { adminDb } from './admin';
import type { AHLUser } from '@/types';
import { handleFirestoreReadError } from './errors';
import { cachedFirestoreRead, clearFirestoreReadCache, LONG_READ_CACHE_TTL_MS } from './readCache';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import { cfUser } from '@/lib/cloudflare/models';

const COL = 'users';

// ─── Normalize WA number ────────────────────────────────────────────────────

/** Digits only; ensures Indian country code 91 when missing (no double-prefix). */
export function normalizeWa(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  // Already has 91 + 10-digit local number
  if (digits.startsWith('91') && digits.length >= 12) return digits;
  const last10 = digits.slice(-10);
  if (last10.length === 10) return `91${last10}`;
  return digits;
}

export function waLast10(raw: string): string {
  const digits = normalizeWa(raw);
  return digits.slice(-10);
}

// ─── Client-side reads ──────────────────────────────────────────────────────

export async function getUserByUid(uid: string): Promise<AHLUser | null> {
  const snap = await getDoc(doc(db, COL, uid));
  if (snap.exists()) return snap.data() as AHLUser;

  const q = query(collection(db, COL), where('uid', '==', uid));
  const byField = await getDocs(q);
  return byField.empty ? null : byField.docs[0].data() as AHLUser;
}

export async function getUserByWaNumber(waInput: string): Promise<AHLUser | null> {
  const last10 = waLast10(waInput);
  const q = query(
    collection(db, COL),
    where('waNumberLast10', '==', last10),
  );
  const snap = await getDocs(q);
  if (snap.empty) return null;
  return snap.docs
    .map(d => d.data() as AHLUser)
    .find(u => u.isActive) ?? null;
}

export async function getAllUsers(): Promise<AHLUser[]> {
  const snap = await getDocs(query(collection(db, COL), orderBy('name')));
  return snap.docs.map(d => d.data() as AHLUser);
}

export async function getActiveUsers(): Promise<AHLUser[]> {
  const q = query(
    collection(db, COL),
    orderBy('name'),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => d.data() as AHLUser).filter(u => u.isActive);
}

// ─── Server-side (Admin SDK) ─────────────────────────────────────────────────

export async function adminGetUserByWa(waInput: string): Promise<AHLUser | null> {
  if (hasCloudflareApi()) {
    return cfUser(await cfApi(`/users/by-wa?wa=${encodeURIComponent(waInput)}`));
  }

  const last10 = waLast10(waInput);
  const snap = await adminDb
    .collection(COL)
    .where('waNumberLast10', '==', last10)
    .limit(1)
    .get();
  if (snap.empty) return null;
  return snap.docs
    .map(d => d.data() as AHLUser)
    .find(u => u.isActive) ?? null;
}

export async function adminGetUserByUid(uid: string): Promise<AHLUser | null> {
  return cachedFirestoreRead(`users:by-uid:${uid}`, LONG_READ_CACHE_TTL_MS, async () => {
    if (hasCloudflareApi()) {
      try {
        return cfUser(await cfApi(`/users/by-uid?uid=${encodeURIComponent(uid)}`));
      } catch (err) {
        console.warn(`[adminGetUserByUid] Cloudflare read failed for ${uid}:`, err);
        return null;
      }
    }

    try {
      const snap = await adminDb.collection(COL).doc(uid).get();
      if (snap.exists) return snap.data() as AHLUser;

      const byField = await adminDb
        .collection(COL)
        .where('uid', '==', uid)
        .limit(1)
        .get();

      return byField.empty ? null : byField.docs[0].data() as AHLUser;
    } catch (err) {
      handleFirestoreReadError('adminGetUserByUid', err);
      return null;
    }
  });
}

export async function adminGetAllUsers(options: { fresh?: boolean } = {}): Promise<AHLUser[]> {
  const loadUsers = async () => {
    if (hasCloudflareApi()) {
      try {
        const users = await cfApi<any[]>(options.fresh ? '/users?fresh=true' : '/users');
        return users.map(cfUser).filter(Boolean) as AHLUser[];
      } catch (err) {
        handleFirestoreReadError('adminGetAllUsers_cf', err);
        throw err; // let cachedFirestoreRead decide: serve last-known-good cache, else []
      }
    }

    try {
      const snap = await adminDb.collection(COL).orderBy('name').get();
      return snap.docs.map(d => d.data() as AHLUser);
    } catch (err) {
      handleFirestoreReadError('adminGetAllUsers', err);
      return [];
    }
  };

  if (options.fresh) {
    clearFirestoreReadCache('users:');
    return loadUsers();
  }

  return cachedFirestoreRead('users:all', LONG_READ_CACHE_TTL_MS, loadUsers, []);
}

export async function adminCreateUser(user: Omit<AHLUser, 'createdAt' | 'updatedAt'>): Promise<void> {
  if (hasCloudflareApi()) {
    await cfApi('/users', {
      method: 'POST',
      body: JSON.stringify(user),
    });
    clearFirestoreReadCache('users:');
    return;
  }

  const now = AdminTimestamp.now();
  await adminDb.collection(COL).doc(user.uid).set({
    ...user,
    waNumber: normalizeWa(user.waNumber),
    waNumberLast10: waLast10(user.waNumber),
    createdAt: now,
    updatedAt: now,
  });
  clearFirestoreReadCache('users:');
}

export async function adminUpdateUser(uid: string, data: Partial<AHLUser>): Promise<void> {
  if (hasCloudflareApi()) {
    await cfApi('/users', {
      method: 'PATCH',
      body: JSON.stringify({ uid, ...data }),
    });
    clearFirestoreReadCache('users:');
    return;
  }

  const updateData: Partial<AHLUser> & Record<string, unknown> = { ...data };

  if (typeof data.waNumber === 'string') {
    updateData.waNumber = normalizeWa(data.waNumber);
    updateData.waNumberLast10 = waLast10(data.waNumber);
  }

  let ref = adminDb.collection(COL).doc(uid);
  const snap = await ref.get();

  if (!snap.exists) {
    const byField = await adminDb
      .collection(COL)
      .where('uid', '==', uid)
      .limit(1)
      .get();
    if (byField.empty) throw new Error('User not found');
    ref = byField.docs[0].ref;
  }

  await ref.update({
    ...updateData,
    updatedAt: AdminTimestamp.now(),
  });
  clearFirestoreReadCache('users:');
  clearFirestoreReadCache('scores:');
  clearFirestoreReadCache('departments:');
  clearFirestoreReadCache('tasks:');
}

export async function adminDeleteUser(uid: string): Promise<void> {
  if (hasCloudflareApi()) {
    await cfApi(`/users?uid=${encodeURIComponent(uid)}`, { method: 'DELETE' });
    clearFirestoreReadCache('users:');
    return;
  }

  // Mark open / pending tasks for this user as Dead
  try {
    const tasksSnap = await adminDb.collection('tasks')
      .where('assignedTo', '==', uid)
      .get();

    if (!tasksSnap.empty) {
      const now = AdminTimestamp.now();
      const batch = adminDb.batch();
      let count = 0;
      for (const doc of tasksSnap.docs) {
        const data = doc.data();
        if (!['Completed', 'Verified', 'Dead'].includes(data.status)) {
          const existingNotes = data.notes ? `${data.notes} | ` : '';
          batch.update(doc.ref, {
            status: 'Dead',
            updatedAt: now,
            notes: `${existingNotes}[User deleted] Task automatically marked dead`,
          });
          count++;
          if (count >= 400) {
            await batch.commit();
            count = 0;
          }
        }
      }
      if (count > 0) {
        await batch.commit();
      }
    }
  } catch (err) {
    console.warn('[adminDeleteUser] Failed to mark open tasks as Dead in Firestore:', err);
  }

  let ref = adminDb.collection(COL).doc(uid);
  const snap = await ref.get();

  if (!snap.exists) {
    const byField = await adminDb
      .collection(COL)
      .where('uid', '==', uid)
      .limit(1)
      .get();
    if (byField.empty) throw new Error('User not found');
    ref = byField.docs[0].ref;
  }

  await ref.delete();
  clearFirestoreReadCache('users:');
  clearFirestoreReadCache('scores:');
  clearFirestoreReadCache('departments:');
  clearFirestoreReadCache('tasks:');
}
