'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { indiaTodayKey } from '@/lib/utils/indiaDate';
import { createTabCache } from '@/lib/utils/tabCache';
import { downloadMonthlySummaryTablePdf } from '@/lib/mis/directPdf';
import { isVinittUser } from '@/lib/utils/names';
import { toast } from 'sonner';

type MonthlyRow = {
  uid: string | null;
  name: string;
  department: string;
  w1?: number | null;
  w2?: number | null;
  w3?: number | null;
  w4?: number | null;
  w5?: number | null;
  w1Label: string;
  w2Label: string;
  w3Label: string;
  w4Label: string;
  w5Label: string;
  ms: number | null;
  msLabel: string;
  monthName?: string;
  year?: number;
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const monthlyReports = createTabCache<MonthlyRow[]>(60_000);

function monthDateRange(year: number, month1To12: number) {
  const monthStr = String(month1To12).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  return {
    start: `${year}-${monthStr}-01`,
    end: `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

export default function MonthlyScoresClient({ currentUid }: { currentUid: string }) {
  const today = indiaTodayKey();
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const [year, setYear] = useState(currentMonth === 1 ? currentYear - 1 : currentYear);
  const [month, setMonth] = useState(currentMonth === 1 ? 12 : currentMonth - 1);
  const defaultRange = useMemo(() => monthDateRange(year, month), [year, month]);
  const [startDate, setStartDate] = useState(defaultRange.start);
  const [endDate, setEndDate] = useState(defaultRange.end);
  const [rows, setRows] = useState<MonthlyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isDownloading, setIsDownloading] = useState(false);
  const forceRefresh = useRef(false);
  const isCustomRange = startDate !== defaultRange.start || endDate !== defaultRange.end;
  const cacheKey = JSON.stringify([currentUid, year, month, startDate, endDate]);

  const monthName = MONTHS[month - 1] || 'Month';

  // Switching month/year resets the range to that month's full span, rather than
  // carrying a stale custom range over (e.g. "5th–20th") into an unrelated month.
  useEffect(() => {
    setStartDate(defaultRange.start);
    setEndDate(defaultRange.end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, month]);

  useEffect(() => {
    const handleTaskScoreUpdate = () => {
      // The mutation updates the affected weekly snapshot; this tab only needs to reload it.
      monthlyReports.clear();
      forceRefresh.current = false;
      setRefreshVersion(value => value + 1);
    };
    const refresh = (event: Event) => {
      const scope = (event as CustomEvent).detail?.scope;
      if (scope && scope !== 'all' && scope !== 'scores') return;
      monthlyReports.clear();
      forceRefresh.current = true;
      setRefreshVersion(value => value + 1);
    };
    window.addEventListener('task-score-updated', handleTaskScoreUpdate);
    window.addEventListener('app-global-refresh', refresh);
    return () => {
      window.removeEventListener('task-score-updated', handleTaskScoreUpdate);
      window.removeEventListener('app-global-refresh', refresh);
    };
  }, []);

  useEffect(() => {
    // Wait for a complete, well-formed range (both ends filled, start not after end)
    // rather than firing a request on every keystroke of a date input.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || startDate > endDate) return;
    const cached = monthlyReports.get(cacheKey);
    if (cached) {
      setRows(cached);
      setLoading(false);
      setError('');
      return;
    }
    const controller = new AbortController();
    setError('');
    setLoading(true);
    setRows([]);
    fetch(`/api/mis?mode=monthly-leaderboard&year=${year}&month=${month}&startDate=${startDate}&endDate=${endDate}${forceRefresh.current ? '&fresh=true' : ''}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const payload = await response.json();
        if (!response.ok || !payload.success) throw new Error(payload.error || 'Could not load monthly scores');
        return payload.data as MonthlyRow[];
      })
      .then(data => {
        if (controller.signal.aborted) return;
        setRows(data);
        monthlyReports.set(cacheKey, data);
        forceRefresh.current = false;
      })
      .catch(err => { if (!controller.signal.aborted) setError(err.message || 'Could not load monthly scores'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [year, month, startDate, endDate, cacheKey, refreshVersion]);

  const ranked = useMemo(() => {
    return rows
      .filter(row => !isVinittUser({ uid: row.uid, name: row.name }))
      .sort((a, b) => {
        if (a.ms === null && b.ms === null) return a.name.localeCompare(b.name);
        if (a.ms === null) return 1;
        if (b.ms === null) return -1;
        return a.ms - b.ms || a.name.localeCompare(b.name);
      });
  }, [rows]);

  async function handleDownloadPdf() {
    if (isDownloading || ranked.length === 0) return;
    setIsDownloading(true);
    const rangeLabel = isCustomRange ? `${startDate} to ${endDate}` : `${monthName} ${year}`;
    // Filename-safe label for custom ranges: downloadMonthlySummaryTablePdf builds the
    // download filename as "Monthly_Scores_<monthName>_<year>.pdf", so avoid spaces/colons.
    const pdfLabel = isCustomRange ? `${startDate}_to_${endDate}` : monthName;
    try {
      await downloadMonthlySummaryTablePdf(ranked, pdfLabel, year);
      toast.success(`Downloaded Monthly Scores PDF for ${rangeLabel}`);
    } catch (err: any) {
      toast.error(`Failed to generate PDF: ${err?.message || 'Error'}`);
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Monthly Scores</h1>
          <p className="mt-1 text-sm text-gray-500">
            {isCustomRange
              ? `Score computed for the custom range ${startDate} to ${endDate}, ranked from lowest to highest score.`
              : `Weekly scores and monthly average for ${monthName} ${year}, ranked from lowest to highest score.`}
          </p>
        </div>

        <div>
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={loading || ranked.length === 0 || isDownloading}
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50 transition-colors"
            title="Download Monthly Scores table as PDF"
          >
            {isDownloading ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            <span>Download PDF</span>
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4 bg-gray-50/50 p-3 rounded-lg border border-gray-200">
        <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
          Month:
          <select
            aria-label="Month"
            className="ml-2 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-normal text-gray-900 shadow-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
            value={month}
            onChange={event => setMonth(Number(event.target.value))}
          >
            {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
          Year:
          <select
            aria-label="Year"
            className="ml-2 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-normal text-gray-900 shadow-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
            value={year}
            onChange={event => setYear(Number(event.target.value))}
          >
            {Array.from({ length: currentYear - 2024 + 1 }, (_, index) => currentYear - index).map(value => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
          From:
          <input
            type="date"
            aria-label="Range start date"
            className="ml-2 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-normal text-gray-900 shadow-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
            value={startDate}
            max={endDate}
            onChange={event => setStartDate(event.target.value)}
          />
        </label>
        <label className="text-xs font-semibold text-gray-700 uppercase tracking-wider">
          To:
          <input
            type="date"
            aria-label="Range end date"
            className="ml-2 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-normal text-gray-900 shadow-sm focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
            value={endDate}
            min={startDate}
            onChange={event => setEndDate(event.target.value)}
          />
        </label>
        {isCustomRange && (
          <button
            type="button"
            onClick={() => { setStartDate(defaultRange.start); setEndDate(defaultRange.end); }}
            className="text-xs font-semibold text-brand-700 underline hover:text-brand-800"
          >
            Reset to full month
          </button>
        )}
        <span className="w-full sm:w-auto text-xs text-gray-500 sm:ml-auto">
          {ranked.length} active staff member{ranked.length === 1 ? '' : 's'} ranked
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs bg-white p-3 rounded-xl border border-gray-300 shadow-2xs">
        <span className="font-bold text-gray-900">Score Rating:</span>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-rose-700 text-white font-bold shadow-2xs">
          <span className="w-2 h-2 rounded-full bg-white"></span>
          Bad Score (&lt; -50% Gap / Under 50%)
        </span>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-amber-600 text-white font-bold shadow-2xs">
          <span className="w-2 h-2 rounded-full bg-white"></span>
          Mid Score (-50% to -20% Gap / 50%–79%)
        </span>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-emerald-700 text-white font-bold shadow-2xs">
          <span className="w-2 h-2 rounded-full bg-white"></span>
          Good Score (≥ -20% Gap / 80%+)
        </span>
      </div>

      {error && <p role="alert" className="text-sm text-red-600 font-semibold">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-gray-300 bg-white shadow-sm">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-100 text-left text-gray-900 border-b-2 border-gray-300 font-bold text-xs uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3.5 text-center w-12 text-gray-900">#</th>
              <th className="px-4 py-3.5 text-gray-900">Person Name</th>
              <th className="px-4 py-3.5 text-gray-900">Department</th>
              {!isCustomRange && [1, 2, 3, 4, 5].map(week => (
                <th key={week} className="px-4 py-3.5 text-right text-gray-900">Week {week}</th>
              ))}
              <th className="px-4 py-3.5 text-right font-black text-gray-950">{isCustomRange ? 'Range Score' : 'Monthly Score'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {ranked.map((row, index) => {
              let rowClass = 'hover:bg-gray-100/80 border-l-4 border-l-transparent';
              if (row.ms !== null && row.ms !== undefined) {
                if (row.ms >= -20) {
                  rowClass = 'bg-emerald-50/50 hover:bg-emerald-100/70 border-l-4 border-l-emerald-600 border-b border-gray-200 text-gray-950';
                } else if (row.ms >= -50) {
                  rowClass = 'bg-amber-50/50 hover:bg-amber-100/70 border-l-4 border-l-amber-500 border-b border-gray-200 text-gray-950';
                } else {
                  rowClass = 'bg-rose-50/50 hover:bg-rose-100/70 border-l-4 border-l-rose-600 border-b border-gray-200 text-gray-950';
                }
              }

              const weekScores = [
                { score: row.w1, label: row.w1Label },
                { score: row.w2, label: row.w2Label },
                { score: row.w3, label: row.w3Label },
                { score: row.w4, label: row.w4Label },
                { score: row.w5, label: row.w5Label },
              ];

              return (
                <tr key={row.uid || `${row.name}:${index}`} className={`${rowClass} transition-colors`}>
                  <td className="px-4 py-3 text-center text-gray-800 text-xs font-bold">{index + 1}</td>
                  <td className="px-4 py-3 font-bold text-gray-950 text-sm">{row.name}</td>
                  <td className="px-4 py-3 text-gray-700 text-xs font-semibold">{row.department || '—'}</td>
                  {!isCustomRange && weekScores.map((item, wIndex) => {
                    const { score, label } = item;
                    if (score === null || score === undefined || !label || label === '—') {
                      return (
                        <td key={wIndex} className="px-4 py-3 text-right text-gray-400 font-medium">
                          —
                        </td>
                      );
                    }
                    const pillClass = score >= -20
                      ? 'bg-emerald-700 text-white font-bold'
                      : score >= -50
                      ? 'bg-amber-600 text-white font-bold'
                      : 'bg-rose-700 text-white font-bold';

                    return (
                      <td key={wIndex} className="px-4 py-3 text-right">
                        <span className={`inline-flex items-center justify-center min-w-[3.75rem] px-2 py-0.5 rounded-md text-xs font-bold ${pillClass} shadow-2xs`}>
                          {label}
                        </span>
                      </td>
                    );
                  })}
                  <td className="px-4 py-3 text-right">
                    {row.ms === null || row.ms === undefined || !row.msLabel || row.msLabel === '—' ? (
                      <span className="text-gray-400 font-semibold">—</span>
                    ) : (
                      <span className={cn(
                        'inline-flex items-center justify-center min-w-[4.75rem] px-3 py-1 rounded-lg text-xs font-black text-white shadow-xs',
                        row.ms >= -20 ? 'bg-emerald-800 ring-2 ring-emerald-600' : row.ms >= -50 ? 'bg-amber-700 ring-2 ring-amber-500' : 'bg-rose-800 ring-2 ring-rose-600'
                      )}>
                        {row.msLabel}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!loading && !error && ranked.length === 0 && (
          <p className="p-8 text-center text-sm text-gray-500">
            {isCustomRange ? `No scores for ${startDate} to ${endDate}.` : `No saved weekly scores for ${monthName} ${year}.`}
          </p>
        )}
        {loading && (
          <div className="p-8 text-center text-sm text-gray-500 flex items-center justify-center gap-2">
            <Loader2 size={16} className="animate-spin text-brand-600" />
            <span>Loading monthly scores…</span>
          </div>
        )}
      </div>
    </div>
  );
}
