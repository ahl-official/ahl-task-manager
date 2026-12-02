import { Timestamp, type Query } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase/admin';
import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import { computeMisScoresForWeek } from '@/lib/mis/compute';
import type { MisPersonScore } from '@/lib/mis/types';
import { normalizePersonName } from '@/lib/utils/names';
import { clearMisCache } from '@/lib/mis/cache';

const MONTHLY = 'misMonthly';

export interface MisMonthlySnapshot extends MisPersonScore {
  id: string;
  monthKey: string;
  monthStart: string;
  monthEnd: string;
  monthName: string;
  year: number;
  createdAt: string;
  updatedAt: string;
}

export function getMonthDateRange(year: number, month1To12: number) {
  const monthStr = String(month1To12).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  const monthStart = `${year}-${monthStr}-01`;
  const monthEnd = `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  const monthKey = `${year}-${monthStr}`;
  const monthName = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(
    new Date(Date.UTC(year, month1To12 - 1, 1)),
  );
  return { monthKey, monthStart, monthEnd, monthName, year };
}

export function misMonthlySnapshotId(name: string, monthKey: string) {
  return `${monthKey}_${normalizePersonName(name).replace(/\s+/g, '-')}`;
}

function serializeMonthlySnapshot(data: Record<string, any>): MisMonthlySnapshot {
  return {
    id: String(data.id ?? ''),
    uid: data.uid ?? null,
    name: String(data.name ?? ''),
    department: String(data.department ?? ''),
    waNumber: String(data.waNumber ?? ''),
    checklist: data.checklist ?? { planned: 0, done: 0, onTime: 0 },
    delegation: data.delegation ?? { planned: 0, done: 0, onTime: 0 },
    fms: data.fms ?? { planned: 0, done: 0, onTime: 0 },
    parameters: Array.isArray(data.parameters) ? data.parameters : [],
    planned: Number(data.planned ?? 0),
    done: Number(data.done ?? 0),
    onTime: Number(data.onTime ?? 0),
    gapPercent: data.gapPercent == null ? null : Number(data.gapPercent),
    gapDecimal: data.gapDecimal == null ? null : Number(data.gapDecimal),
    onTimeGapPercent: data.onTimeGapPercent == null ? null : Number(data.onTimeGapPercent),
    monthKey: String(data.monthKey ?? ''),
    monthStart: String(data.monthStart ?? ''),
    monthEnd: String(data.monthEnd ?? ''),
    monthName: String(data.monthName ?? ''),
    year: Number(data.year ?? 0),
    weekKey: String(data.weekKey ?? data.monthKey ?? ''),
    weekStart: String(data.weekStart ?? data.monthStart ?? ''),
    weekEnd: String(data.weekEnd ?? data.monthEnd ?? ''),
    createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? String(data.createdAt ?? ''),
    updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? String(data.updatedAt ?? ''),
  };
}

async function writeMonthlyToFirebase(rows: Array<Record<string, unknown>>, monthKey: string) {
  const now = Timestamp.now();
  let written = 0;
  let batch = adminDb.batch();
  let ops = 0;

  for (const row of rows) {
    const ref = adminDb.collection(MONTHLY).doc(String(row.id));
    batch.set(ref, { ...row, updatedAt: now, createdAt: now }, { merge: true });
    ops += 1;
    written += 1;
    if (ops >= 400) {
      await batch.commit();
      batch = adminDb.batch();
      ops = 0;
    }
  }

  if (ops > 0) await batch.commit();
  return { written, monthKey, store: 'firebase' as const };
}

/**
 * Compute (or use provided rows) and upsert one monthly MIS snapshot per person
 * for the full month date range (1st to 28/29/30/31) into Cloudflare D1 `mis_monthly`.
 */
export async function saveMisMonthlySnapshots(input: {
  year: number;
  month: number; // 1-12
  rows?: MisPersonScore[];
}) {
  const meta = getMonthDateRange(input.year, input.month);
  let scores = input.rows;
  if (!scores) {
    clearMisCache();
    scores = await computeMisScoresForWeek(meta.monthStart, meta.monthEnd, { strict: true });
  }

  const nowIso = new Date().toISOString();
  const rows = scores
    .filter(row => !(row.planned <= 0 && row.gapPercent === null))
    .map(row => ({
      ...row,
      id: misMonthlySnapshotId(row.name, meta.monthKey),
      monthKey: meta.monthKey,
      monthStart: meta.monthStart,
      monthEnd: meta.monthEnd,
      monthName: meta.monthName,
      year: meta.year,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));

  if (rows.length === 0) {
    return { written: 0, monthKey: meta.monthKey, store: hasCloudflareApi() ? ('cloudflare' as const) : ('firebase' as const) };
  }

  if (hasCloudflareApi()) {
    try {
      const result = await cfApi<{ written: number }>('/mis/monthly/batch', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      const written = Number(result?.written ?? rows.length);
      return { written, monthKey: meta.monthKey, store: 'cloudflare' as const };
    } catch (err) {
      console.error('[MIS monthly] Cloudflare save failed, falling back to Firebase', err);
    }
  }

  return writeMonthlyToFirebase(rows, meta.monthKey);
}

/**
 * Fetch saved monthly MIS snapshots from Cloudflare D1 `mis_monthly`
 * (falling back to Firestore `misMonthly` on CF error).
 */
export async function adminGetMisMonthlySnapshots(filters?: {
  monthKey?: string;
  monthName?: string;
  year?: number;
  name?: string;
}): Promise<MisMonthlySnapshot[]> {
  if (hasCloudflareApi()) {
    try {
      const params = new URLSearchParams();
      if (filters?.monthKey) params.set('monthKey', filters.monthKey);
      if (filters?.year != null) params.set('year', String(filters.year));
      if (filters?.monthName) params.set('monthName', filters.monthName);
      if (filters?.name) params.set('name', filters.name);
      const qs = params.toString();
      const rows = await cfApi<MisMonthlySnapshot[]>(`/mis/monthly${qs ? `?${qs}` : ''}`);
      return (rows || []).map(row => serializeMonthlySnapshot(row));
    } catch (err) {
      console.error('[MIS monthly] Cloudflare read failed, falling back to Firebase', err);
    }
  }

  let ref: Query = adminDb.collection(MONTHLY);
  if (filters?.monthKey) ref = ref.where('monthKey', '==', filters.monthKey);
  if (filters?.year != null) ref = ref.where('year', '==', filters.year);
  if (filters?.monthName) ref = ref.where('monthName', '==', filters.monthName);

  const snap = await ref.get();
  let rows = snap.docs.map(doc => serializeMonthlySnapshot({ id: doc.id, ...doc.data() }));
  if (filters?.name) {
    const key = normalizePersonName(filters.name);
    rows = rows.filter(row => normalizePersonName(row.name) === key);
  }
  return rows.sort((a, b) => a.monthKey.localeCompare(b.monthKey) || a.name.localeCompare(b.name));
}
