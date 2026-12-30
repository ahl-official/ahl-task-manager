import { addBuckets, averageWeekGaps, emptyBucket, gapPercent as computeGapPercent, gapToDecimal, workDoneOnTimeGap } from '@/lib/mis/sheetFormula';
import type { MisMonthlyPersonReport, MisParameterRow, MisPersonScore } from '@/lib/mis/types';
import { getMisWeekPeriod, getMonthWeekSlots } from '@/lib/mis/week';
import { computeMisScoresForWeek } from '@/lib/mis/compute';
import { adminGetMisWeeklySnapshots } from '@/lib/mis/weeklySnapshot';
import { saveMisMonthlySnapshots } from '@/lib/mis/monthlySnapshot';
import { buildMonthlyMisPdfBuffer } from '@/lib/mis/docTemplatePdf';
import { adminGetAllUsers } from '@/lib/firebase/users';
import { sendWhatsAppFile, automatedWhatsAppDisabled } from '@/lib/waha';
import { indiaDateKey, INDIA_TIMEZONE } from '@/lib/utils/indiaDate';
import { normalizePersonName, isMisDeliveryExcluded } from '@/lib/utils/names';

function shouldRunMonthlyReports(now = new Date()) {
  const day = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: INDIA_TIMEZONE, day: 'numeric' }).format(now),
  );
  const month = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: INDIA_TIMEZONE, month: 'numeric' }).format(now),
  );
  if (month === 2) return day === 28;
  return day === 30;
}

export function buildMonthlyReportsFromSnapshots(
  snapshots: Pick<MisPersonScore, 'uid' | 'name' | 'department' | 'waNumber' | 'weekKey' | 'planned' | 'done' | 'onTime' | 'onTimeGapPercent' | 'gapPercent'>[],
  year: number,
  monthIndex0: number,
): MisMonthlyPersonReport[] {
  const slots = getMonthWeekSlots(year, monthIndex0);
  const monthName = slots[0]?.monthName
    ?? new Intl.DateTimeFormat('en-US', { month: 'long' }).format(new Date(Date.UTC(year, monthIndex0, 1)));
  const monthKey = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}`;

  const byPerson = new Map<string, typeof snapshots>();
  for (const row of snapshots) {
    const key = normalizePersonName(row.name);
    const list = byPerson.get(key) ?? [];
    list.push(row);
    byPerson.set(key, list);
  }

  const reports: MisMonthlyPersonReport[] = [];
  for (const [, rows] of Array.from(byPerson.entries())) {
    const sample = rows[0];
    const weekGaps = slots.map(slot => {
      const match = rows.find(row => row.weekKey === slot.weekKey);
      return match ? workDoneOnTimeGap(match) : null;
    });
    while (weekGaps.length < 5) weekGaps.push(null);

    reports.push({
      uid: sample.uid,
      name: sample.name,
      department: sample.department,
      waNumber: sample.waNumber,
      w1: weekGaps[0] ?? null,
      w2: weekGaps[1] ?? null,
      w3: weekGaps[2] ?? null,
      w4: weekGaps[3] ?? null,
      w5: weekGaps[4] ?? null,
      ms: averageWeekGaps(weekGaps),
      monthKey,
      monthName,
    });
  }

  return reports.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Full Checklist+Delegation+FMS breakdown for a month, for the Admin Scores tab and
 * Download-PDF modal — kept in step with the WhatsApp monthly PDF, which averages the
 * same weeks' gap percentages (ms) rather than computing one gap over the whole month's
 * summed totals. Bucket/parameter counts are still the real summed totals (useful for the
 * table), but the headline gapPercent is that same weekly average, so the two numbers agree.
 */
export function buildMonthlyDetailScoresFromSnapshots(
  snapshots: MisPersonScore[],
  year: number,
  monthIndex0: number,
): MisPersonScore[] {
  const slots = getMonthWeekSlots(year, monthIndex0);

  const byPerson = new Map<string, MisPersonScore[]>();
  for (const row of snapshots) {
    const key = normalizePersonName(row.name);
    const list = byPerson.get(key) ?? [];
    list.push(row);
    byPerson.set(key, list);
  }

  const results: MisPersonScore[] = [];
  for (const [, rows] of Array.from(byPerson.entries())) {
    const sample = rows[0];
    const weekGaps = slots.map(slot => {
      const match = rows.find(row => row.weekKey === slot.weekKey);
      return match ? workDoneOnTimeGap(match) : null;
    });
    const ms = averageWeekGaps(weekGaps);

    const checklist = addBuckets(...rows.map(row => row.checklist ?? emptyBucket()));
    const delegation = addBuckets(...rows.map(row => row.delegation ?? emptyBucket()));
    const fms = addBuckets(...rows.map(row => row.fms ?? emptyBucket()));
    const total = addBuckets(checklist, delegation, fms);

    const paramsById = new Map<string, MisParameterRow>();
    for (const row of rows) {
      for (const param of row.parameters ?? []) {
        const existing = paramsById.get(param.id) ?? { ...param, planned: 0, done: 0, onTime: 0 };
        paramsById.set(param.id, {
          ...existing,
          planned: existing.planned + (param.planned || 0),
          done: existing.done + (param.done || 0),
          onTime: existing.onTime + (param.onTime || 0),
        });
      }
    }
    const parameters = Array.from(paramsById.values()).map(param => ({
      ...param,
      gapPercent: param.planned > 0 ? computeGapPercent(param.done, param.planned) : null,
    }));

    results.push({
      uid: sample.uid,
      name: sample.name,
      department: sample.department,
      waNumber: sample.waNumber,
      checklist,
      delegation,
      fms,
      parameters,
      planned: total.planned,
      done: total.done,
      onTime: total.onTime,
      gapPercent: ms,
      gapDecimal: gapToDecimal(ms),
      onTimeGapPercent: total.done > 0 ? computeGapPercent(total.onTime, total.done) : null,
      weekKey: sample.weekKey,
      weekStart: sample.weekStart,
      weekEnd: sample.weekEnd,
    });
  }

  return results;
}

export async function buildMonthlyMisReports(input?: { year?: number; monthIndex0?: number }) {
  const nowKey = indiaDateKey(new Date());
  const year = input?.year ?? Number(nowKey.slice(0, 4));
  const monthIndex0 = input?.monthIndex0 ?? Number(nowKey.slice(5, 7)) - 1;
  const monthName = new Intl.DateTimeFormat('en-US', { month: 'long' }).format(
    new Date(Date.UTC(year, monthIndex0, 1)),
  );

  // Past weeks are already final — read their frozen snapshot. The week still in progress
  // (true on the 30th, when this normally sends) is recomputed live here, the same way the
  // Admin monthly view already does, so the PDF never sends an older, pre-correction number
  // for whichever week is still open when it goes out.
  const current = getMisWeekPeriod();
  const slots = getMonthWeekSlots(year, monthIndex0).filter(slot => slot.weekStart <= current.weekStart);
  const storedSnapshots = await adminGetMisWeeklySnapshots({ year, monthName, fresh: true });

  const rows: MisPersonScore[] = [];
  for (const slot of slots) {
    if (slot.weekStart < current.weekStart) {
      const stored = storedSnapshots.filter(row => row.weekKey === slot.weekKey);
      if (stored.length) {
        rows.push(...stored);
        continue;
      }
    }
    // Current week, or a past week missing its snapshot — compute it live.
    rows.push(...await computeMisScoresForWeek(slot.weekStart, slot.weekEnd, { strict: true }));
  }

  return buildMonthlyReportsFromSnapshots(rows, year, monthIndex0);
}

function formatReportCaption(report: MisMonthlyPersonReport) {
  return `Hello ${report.name}, please find your ${report.monthName} performance report attached.`;
}

/**
 * Monthly WhatsApp PDFs from misWeekly / D1 mis_weekly (not sheet Week/Month Report).
 * Same Google Doc template + placeholders as Apps Script when available.
 */
export async function generateAndSendMonthlyMisReports(input?: {
  year?: number;
  monthIndex0?: number;
  force?: boolean;
  dryRun?: boolean;
  onlyName?: string;
}) {
  if (automatedWhatsAppDisabled()) {
    console.log('[MIS monthly] WhatsApp is disabled — skipping automated monthly reports');
    return { skipped: true, reason: 'Automated WhatsApp is disabled', sent: 0, reportCount: 0, reports: [] as MisMonthlyPersonReport[], errors: [] };
  }

  if (!input?.force && !shouldRunMonthlyReports()) {
    console.warn('[MIS monthly] skipped — not scheduled day (30th, or Feb 28)');
    return { skipped: true, reason: 'Not scheduled day (30th, or Feb 28)', sent: 0, reports: [] as MisMonthlyPersonReport[] };
  }

  const reports = await buildMonthlyMisReports(input);
  console.log(`[MIS monthly] built ${reports.length} report(s) from misWeekly/mis_weekly`);
  {
    const nowKey = indiaDateKey(new Date());
    const snapYear = input?.year ?? Number(nowKey.slice(0, 4));
    const snapMonthIndex0 = input?.monthIndex0 ?? Number(nowKey.slice(5, 7)) - 1;
    await saveMisMonthlySnapshots({ year: snapYear, month: snapMonthIndex0 + 1 }).catch(err => {
      console.error('[MIS monthly] failed to save mis_monthly snapshots:', err);
    });
  }
  if (reports.length === 0) {
    console.warn('[MIS monthly] no weekly rows for this month — weekly cron may have failed or store is empty');
  }

  const { getAllNotificationPreferences, isNotificationEnabled } = await import('@/lib/reminders/preferences');
  const [users, allPrefs] = await Promise.all([
    adminGetAllUsers().catch(err => {
      console.error('[MIS monthly] adminGetAllUsers failed', err);
      return [];
    }),
    getAllNotificationPreferences().catch(() => ({})),
  ]);
  const byUid = new Map(users.map(u => [u.uid, u]));
  const byName = new Map(users.map(u => [normalizePersonName(u.name), u]));

  let sent = 0;
  const errors: string[] = [];

  for (const report of reports) {
    const user = (report.uid ? byUid.get(report.uid) : undefined) ?? byName.get(normalizePersonName(report.name));
    if (!user || user.isActive === false || !isNotificationEnabled(user, 'misReports', allPrefs)) {
      console.log(`[MIS monthly] Skipped deactivated/disabled recipient (${report.name})`);
      continue;
    }
    if (isMisDeliveryExcluded(user) || isMisDeliveryExcluded(report)) {
      console.log(`[MIS monthly] Skipped excluded recipient (${report.name})`);
      continue;
    }
    if (input?.onlyName && !normalizePersonName(report.name).includes(normalizePersonName(input.onlyName))) {
      continue;
    }

    const phone = report.waNumber || user.waNumber || '';
    if (!phone) {
      const msg = `${report.name}: no WhatsApp number`;
      errors.push(msg);
      console.error('[MIS monthly]', msg);
      continue;
    }
    if (input?.dryRun) continue;

    try {
      const { pdf, filename } = await buildMonthlyMisPdfBuffer(report);
      const result = await sendWhatsAppFile({
        waNumber: phone,
        filename,
        mimetype: 'application/pdf',
        data: pdf,
        caption: formatReportCaption(report),
      });
      if (result.ok) sent += 1;
      else {
        const msg = `${report.name}: ${result.error || result.body || 'send failed'}`;
        errors.push(msg);
        console.error('[MIS monthly]', msg);
      }
    } catch (err) {
      const msg = `${report.name}: ${String(err)}`;
      errors.push(msg);
      console.error('[MIS monthly]', msg, err);
    }
  }

  if (errors.length > 0) {
    console.error(`[MIS monthly] finished with ${errors.length} error(s); sent=${sent}/${reports.length}`, errors);
  } else {
    console.log(`[MIS monthly] finished ok; sent=${sent}/${reports.length}`);
  }

  return {
    skipped: false,
    sent,
    reportCount: reports.length,
    reports: reports.map(report => ({
      ...report,
      msDecimal: gapToDecimal(report.ms),
    })),
    errors,
  };
}

export { shouldRunMonthlyReports };
