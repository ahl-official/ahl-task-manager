'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createTabCache } from '@/lib/utils/tabCache';
import { creditedDone } from '@/lib/mis/sheetFormula';
import { createPortal } from 'react-dom';
import { cn, STATUS_COLORS, normalizeBaseStatus } from '@/lib/utils';
import { addDaysKey, dateKeyInRange, formatWeekLabel, getMisWeekPeriod, getPreviousMisWeekPeriod, listRecentMisWeeks } from '@/lib/mis/week';
import { formatDmy, indiaDateKey, indiaDayOffset, indiaTodayKey } from '@/lib/utils/indiaDate';
import {
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Loader2,
  Search,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import TaskModal from '@/components/shared/TaskModal';
import { Skeleton, MisReportMasterSkeleton } from '@/components/shared/ScoreSkeleton';
import type { TaskSerialized } from '@/types';

type TaskFilter = 'all' | 'In Progress' | 'Completed' | 'Verified' | 'Overdue';

interface MisBucketView {
  planned: number;
  done: number;
  onTime: number;
}

interface MisParameterView {
  id: string;
  label: string;
  section: string;
  group: 'checklist' | 'delegation' | 'fms';
  planned: number;
  done: number;
  onTime: number;
  gapPercent: number | null;
}

interface MisPersonView {
  uid: string | null;
  name: string;
  department: string;
  gapPercent: number | null;
  gapLabel: string;
  onTimeGapPercent: number | null;
  planned: number;
  done: number;
  onTime: number;
  checklist: MisBucketView;
  delegation: MisBucketView;
  fms: MisBucketView;
  parameters: MisParameterView[];
  weekStart: string;
  weekEnd: string;
  weekKey: string;
}

interface Props {
  scores: any[];
  users?: { uid: string; name: string; department: string; role?: string; isActive?: boolean }[];
  tasks?: TaskSerialized[];
  departments?: { id?: string; name: string }[];
  currentUid?: string;
  viewerRole?: 'admin' | 'leader' | 'member' | 'intern';
  showDepartments?: boolean;
}

function emptyBucket(): MisBucketView {
  return { planned: 0, done: 0, onTime: 0 };
}

function safeName(value: unknown) {
  const name = String(value ?? '').trim();
  return name || 'Unknown';
}

function initials(value: unknown) {
  return safeName(value).slice(0, 2).toUpperCase();
}

function formatGapDisplay(gap: number | null | undefined): string {
  if (gap === null || gap === undefined || !Number.isFinite(gap)) return '—';
  if (gap > 0) return `+${gap.toFixed(2)}%`;
  return `${gap.toFixed(2)}%`;
}

function lookupMis(
  map: Record<string, MisPersonView>,
  uid: string,
  name: string,
): MisPersonView | null {
  return map[uid] || map[`name:${String(name ?? '').trim().toLowerCase()}`] || null;
}

function getOrSynthesizeMis(
  map: Record<string, MisPersonView>,
  identity: { uid?: string | null; name: string; department?: string },
  weekMeta?: { weekStart: string; weekEnd: string; weekKey: string },
): MisPersonView {
  const existing = lookupMis(map, identity.uid ?? '', identity.name);
  if (existing) return existing;
  const start = weekMeta?.weekStart ?? '';
  const end = weekMeta?.weekEnd ?? '';
  const key = weekMeta?.weekKey ?? '';
  return {
    uid: identity.uid ?? null,
    name: identity.name || 'Unknown',
    department: identity.department ?? '',
    gapPercent: null,
    gapLabel: '—',
    onTimeGapPercent: null,
    planned: 0,
    done: 0,
    onTime: 0,
    checklist: emptyBucket(),
    delegation: emptyBucket(),
    fms: emptyBucket(),
    parameters: [
      { id: 'daily', label: 'Daily Task', section: 'Checklist', group: 'checklist', planned: 0, done: 0, onTime: 0, gapPercent: null },
      { id: 'weekly', label: 'Weekly & Monthly', section: 'Checklist', group: 'checklist', planned: 0, done: 0, onTime: 0, gapPercent: null },
      { id: 'delegation', label: 'Delegation', section: 'Delegation', group: 'delegation', planned: 0, done: 0, onTime: 0, gapPercent: null },
      { id: 'fms', label: 'FMS Total', section: 'FMS', group: 'fms', planned: 0, done: 0, onTime: 0, gapPercent: null },
    ],
    weekStart: start,
    weekEnd: end,
    weekKey: key,
  };
}

import { downloadMisMonthlyRangePdf, downloadMisWeeklyPdf } from '@/lib/mis/directPdf';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function getMonthRange(year: number, month1To12: number) {
  const monthStr = String(month1To12).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
  return {
    monthKey: `${year}-${monthStr}`,
    monthStart: `${year}-${monthStr}-01`,
    monthEnd: `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`,
    monthName: MONTHS[month1To12 - 1] || 'Month',
    year,
  };
}

async function downloadMisPdf(
  person: MisPersonView,
  portalMis: number,
  monthlyMeta?: { monthStart: string; monthEnd: string; monthName: string; year: number } | null,
) {
  try {
    if (monthlyMeta) {
      await downloadMisMonthlyRangePdf(person as any, monthlyMeta);
    } else {
      await downloadMisWeeklyPdf(person as any, portalMis);
    }
  } catch (err) {
    console.error('Failed to generate PDF:', err);
  }
}

function escapeHtml(value: string) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type WeeklyTaskCount = { uid: string; name: string; department: string; planned: number; active: number; pending: number; completed: number; overdue: number };
// Keep viewed weeks until explicit refresh or a full browser reload.
const weeklyReports = createTabCache<{ map: Record<string, MisPersonView>; weekLabel: string; counts: WeeklyTaskCount[] }>(60_000);

export default function ScoresClient({
  scores,
  users = [],
  tasks = [],
  departments: initialDepartments = [],
  currentUid = '',
  viewerRole = 'member',
  showDepartments = false,
}: Props) {
  const router = useRouter();
  function openChecklistItem(item: any) {
    const base = viewerRole === 'admin' ? '/admin/checklist' : '/portal/checklist';
    const date = (item.dueDate || item.periodKey || '').slice(0, 10);
    const params = new URLSearchParams({
      category: ['Daily', 'Weekly', 'Monthly'].includes(item.category) ? item.category : 'Daily',
      taskId: String(item.templateId || item.taskId || ''),
      date,
    });
    router.push(`${base}?${params.toString()}`);
  }

  const [taskItems, setTaskItems] = useState(tasks);
  const [weeklyTaskCounts, setWeeklyTaskCounts] = useState<WeeklyTaskCount[] | null>(null);
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [selectedTask, setSelectedTask] = useState<TaskSerialized | null>(null);
  const [pdfByKey, setPdfByKey] = useState<Record<string, MisPersonView>>({});
  const [pdfWeekLabel, setPdfWeekLabel] = useState('');
  const [misLoading, setMisLoading] = useState(true);
  const [misRefreshVersion, setMisRefreshVersion] = useState(0);
  const forceMisRefresh = useRef(false);
  const [nameQuery, setNameQuery] = useState('');
  const [nameMenuOpen, setNameMenuOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [isFetchingUserTasks, setIsFetchingUserTasks] = useState(false);
  const [checklistLateItems, setChecklistLateItems] = useState<any[]>([]);
  const [isFetchingChecklistLate, setIsFetchingChecklistLate] = useState(false);
  const [selectedPdfUsers, setSelectedPdfUsers] = useState<string[]>([]);
  const [pdfMemberQuery, setPdfMemberQuery] = useState('');
  const [pdfDownloadProgress, setPdfDownloadProgress] = useState<string | null>(null);
  const [isDownloadingPdfs, setIsDownloadingPdfs] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const todayKey = indiaTodayKey();
  const currentYear = Number(todayKey.slice(0, 4));
  const currentMonth = Number(todayKey.slice(5, 7));
  const [periodMode, setPeriodMode] = useState<'weekly' | 'monthly'>('weekly');
  const [monthYear, setMonthYear] = useState(currentMonth === 1 ? currentYear - 1 : currentYear);
  const [monthNum, setMonthNum] = useState(currentMonth === 1 ? 12 : currentMonth - 1);

  const weekOptions = useMemo(() => listRecentMisWeeks(16), []);
  const defaultWeek = useMemo(() => getPreviousMisWeekPeriod(), []);
  const [weekStart, setWeekStart] = useState(() => defaultWeek.weekStart);
  const [calendarDate, setCalendarDate] = useState(() => defaultWeek.weekEnd);
  const nameBoxRef = useRef<HTMLDivElement>(null);

  const selectedWeekMeta = useMemo(() => getMisWeekPeriod(weekStart || defaultWeek.weekStart), [weekStart, defaultWeek.weekStart]);
  const selectedMonthMeta = useMemo(() => getMonthRange(monthYear, monthNum), [monthYear, monthNum]);
  const [monthRangeStart, setMonthRangeStart] = useState(selectedMonthMeta.monthStart);
  const [monthRangeEnd, setMonthRangeEnd] = useState(selectedMonthMeta.monthEnd);
  const isCustomMonthRange = monthRangeStart !== selectedMonthMeta.monthStart || monthRangeEnd !== selectedMonthMeta.monthEnd;

  // Picking a different month/year resets the range to that month's full span, rather than
  // carrying a stale custom range (e.g. "5th-20th") over into an unrelated month.
  useEffect(() => {
    setMonthRangeStart(selectedMonthMeta.monthStart);
    setMonthRangeEnd(selectedMonthMeta.monthEnd);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMonthMeta.monthKey]);

  const effectiveMonthMeta = useMemo(() => ({
    ...selectedMonthMeta,
    monthStart: monthRangeStart,
    monthEnd: monthRangeEnd,
  }), [selectedMonthMeta, monthRangeStart, monthRangeEnd]);

  const activePeriod = useMemo(
    () => periodMode === 'monthly'
      ? {
          weekStart: monthRangeStart,
          weekEnd: monthRangeEnd,
          weekKey: selectedMonthMeta.monthKey,
          weekNumber: 0,
        }
      : selectedWeekMeta,
    [periodMode, selectedMonthMeta, selectedWeekMeta, monthRangeStart, monthRangeEnd],
  );
  const weekCacheKey = JSON.stringify([viewerRole, currentUid, periodMode, activePeriod.weekStart, activePeriod.weekEnd]);
  const isCurrentWeek = periodMode === 'weekly' && weekOptions[0]?.weekKey === selectedWeekMeta.weekKey;

  const filteredTaskItems = useMemo(() => {
    if (!activePeriod.weekStart) return taskItems;
    const { weekStart: start, weekEnd: end } = activePeriod;
    return taskItems.filter(task => {
      const tWeekStart = task.weekStart ? indiaDateKey(task.weekStart) : null;
      if (tWeekStart && tWeekStart === start) return true;

      const endKey = task.endDate ? indiaDateKey(task.endDate) : null;
      const delayedKey = task.delayedDate ? indiaDateKey(task.delayedDate) : null;
      const completedKey = task.completedAt ? indiaDateKey(task.completedAt) : null;
      const startKey = task.startDate ? indiaDateKey(task.startDate) : null;
      const createdKey = task.createdAt ? indiaDateKey(task.createdAt) : null;

      const primaryDateKey = endKey ?? delayedKey ?? completedKey ?? startKey ?? createdKey;
      if (primaryDateKey && dateKeyInRange(primaryDateKey, start, end)) return true;

      return false;
    });
  }, [taskItems, activePeriod]);

  useEffect(() => {
    setTaskItems(tasks);
  }, [tasks]);

  useEffect(() => {
    if (!selectedUser) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ scope: 'all', filter: 'true', assignedTo: selectedUser, weekStart: activePeriod.weekStart, weekEnd: activePeriod.weekEnd, excludeRecurring: 'true', limit: '100' });
    setIsFetchingUserTasks(true);
    fetch(`/api/tasks?${params}`, { signal: controller.signal })
      .then(response => response.json())
      .then(result => {
        if (!controller.signal.aborted && result.success && Array.isArray(result.data)) {
          setTaskItems(current => {
            const byId = new Map(current.map(t => [t.taskId, t]));
            let changed = false;
            for (const t of result.data) {
              const prev = byId.get(t.taskId);
              if (!prev || prev.updatedAt !== t.updatedAt) {
                byId.set(t.taskId, t);
                changed = true;
              }
            }
            return changed ? Array.from(byId.values()) : current;
          });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsFetchingUserTasks(false);
        }
      });
    return () => controller.abort();
  }, [selectedUser, activePeriod.weekStart, activePeriod.weekEnd]);

  useEffect(() => {
    if (!selectedUser) {
      setChecklistLateItems([]);
      return;
    }
    const identity = users.find(m => m.uid === selectedUser)
      ?? scores.find(s => s.uid === selectedUser);
    const userName = identity?.name || '';
    const controller = new AbortController();
    const params = new URLSearchParams({
      category: 'All',
      startDate: activePeriod.weekStart,
      endDate: activePeriod.weekEnd,
      userName,
      assignedTo: selectedUser,
      limit: '300',
    });
    setIsFetchingChecklistLate(true);
    fetch(`/api/checklist?${params}`, { signal: controller.signal })
      .then(response => response.json())
      .then(result => {
        if (!controller.signal.aborted && result.success && Array.isArray(result.data)) {
          const todayKey = indiaTodayKey();
          const late = result.data.filter((row: any) => {
            const due = (row.dueDate || row.periodKey || '').slice(0, 10);
            if (row.completed) return row.isOnTime === false;
            if (row.dead) return false;
            return Boolean(due) && due < todayKey;
          });
          setChecklistLateItems(late);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setIsFetchingChecklistLate(false);
      });
    return () => controller.abort();
  }, [selectedUser, activePeriod.weekStart, activePeriod.weekEnd, users, scores]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (!nameBoxRef.current?.contains(e.target as Node)) setNameMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    const handleTaskScoreUpdate = () => {
      // Completion updates its saved D1 snapshot; reload that value without recalculating MIS.
      weeklyReports.clear();
      forceMisRefresh.current = false;
      setPdfByKey({});
      setMisRefreshVersion(version => version + 1);
    };
    const handleGlobalRefresh = (e: any) => {
      const scope = e?.detail?.scope;
      if (!scope || scope === 'scores' || scope === 'all') {
        weeklyReports.clear();
        forceMisRefresh.current = true;
        setPdfByKey({});
        setMisRefreshVersion(version => version + 1);
      }
    };
    window.addEventListener('task-score-updated', handleTaskScoreUpdate);
    window.addEventListener('app-global-refresh', handleGlobalRefresh);
    return () => {
      window.removeEventListener('task-score-updated', handleTaskScoreUpdate);
      window.removeEventListener('app-global-refresh', handleGlobalRefresh);
    };
  }, []);

  useEffect(() => {
    if (!activePeriod.weekStart) return;
    // Wait for a complete, well-formed range before fetching, rather than firing a request
    // on every keystroke while a date input is mid-edit.
    if (periodMode === 'monthly' && (!/^\d{4}-\d{2}-\d{2}$/.test(monthRangeStart) || !/^\d{4}-\d{2}-\d{2}$/.test(monthRangeEnd) || monthRangeStart > monthRangeEnd)) return;

    const cached = currentUid ? weeklyReports.get(weekCacheKey) : undefined;
    if (cached) {
      setPdfByKey(cached.map);
      setWeeklyTaskCounts(cached.counts);
      setPdfWeekLabel(cached.weekLabel);
      setMisLoading(false);
      return;
    }

    const controller = new AbortController();
    const { signal } = controller;
    setMisLoading(true);
    setWeeklyTaskCounts(null);
    (async () => {
      try {
        const params = periodMode === 'monthly'
          ? new URLSearchParams({ mode: 'monthly', year: String(monthYear), month: String(monthNum), startDate: monthRangeStart, endDate: monthRangeEnd })
          : new URLSearchParams({ mode: 'live', weekStart });
        if (forceMisRefresh.current) params.set('fresh', 'true');
        const res = await fetch(`/api/mis?${params.toString()}`, { signal });
        const json = await res.json();
        if (!res.ok || !json.success || signal.aborted) return;
        const map: Record<string, MisPersonView> = {};
        for (const row of json.data ?? []) {
          const payload: MisPersonView = {
            uid: row.uid ?? null,
            name: row.name ?? '',
            department: row.department ?? '',
            gapPercent: row.gapPercent ?? null,
            gapLabel: row.gapLabel ?? '—',
            onTimeGapPercent: row.onTimeGapPercent ?? null,
            planned: row.planned ?? 0,
            done: row.done ?? 0,
            onTime: row.onTime ?? 0,
            checklist: row.checklist ?? emptyBucket(),
            delegation: row.delegation ?? emptyBucket(),
            fms: row.fms ?? emptyBucket(),
            parameters: Array.isArray(row.parameters) ? row.parameters : [],
            weekStart: row.weekStart ?? json.meta?.weekStart ?? '',
            weekEnd: row.weekEnd ?? json.meta?.weekEnd ?? '',
            weekKey: row.weekKey ?? json.meta?.weekKey ?? '',
          };
          if (row.uid) map[row.uid] = payload;
          if (row.name) map[`name:${String(row.name).trim().toLowerCase()}`] = payload;
        }
        const label = periodMode === 'monthly'
          ? isCustomMonthRange
            ? `Custom range (${formatDmy(monthRangeStart)} – ${formatDmy(monthRangeEnd)})`
            : `${selectedMonthMeta.monthName} ${selectedMonthMeta.year} (${formatDmy(selectedMonthMeta.monthStart)} – ${formatDmy(selectedMonthMeta.monthEnd)})`
          : json.meta?.weekStart && json.meta?.weekEnd
            ? formatWeekLabel(json.meta.weekStart, json.meta.weekEnd)
            : formatWeekLabel(selectedWeekMeta.weekStart, selectedWeekMeta.weekEnd);
        const counts = Array.isArray(json.meta?.taskCounts) ? json.meta.taskCounts as WeeklyTaskCount[] : null;
        setWeeklyTaskCounts(counts);
        if (currentUid && counts) weeklyReports.set(weekCacheKey, { map, weekLabel: label, counts });
        setPdfByKey(map);
        if (label) setPdfWeekLabel(label);
        forceMisRefresh.current = false;
      } catch {
        // PDF MIS is additive; portal on-time scores still render
      } finally {
        if (!signal.aborted) setMisLoading(false);
      }
    })();
    return () => controller.abort();
  }, [periodMode, monthYear, monthNum, selectedMonthMeta, monthRangeStart, monthRangeEnd, isCustomMonthRange, weekStart, weekCacheKey, currentUid, selectedWeekMeta, activePeriod.weekStart, misRefreshVersion]);

  function updateTask(updated?: TaskSerialized) {
    if (!updated) {
      setSelectedTask(null);
      return;
    }

    setTaskItems(current => current.map(task => task.taskId === updated.taskId ? updated : task));
    setSelectedTask(updated);
  }

  function removeTask(taskId: string) {
    setTaskItems(current => current.filter(task => task.taskId !== taskId));
    setSelectedTask(null);
  }

  const activeUsers = users.filter(user => user.isActive !== false);
  const scoreMap = useMemo(() =>
    Object.fromEntries(scores.map(score => [score.uid, score])),
    [scores],
  );

  function sameDepartment(left?: string, right?: string) {
    return (left ?? '').trim().toLowerCase() === (right ?? '').trim().toLowerCase();
  }

  function scoreForIdentity(identity: { uid: string; name: string; department: string }) {
    const existing = scoreMap[identity.uid];
    // Full MIS total (Checklist + Delegation + FMS), not just Delegation — matches the
    // scope of the monthly WhatsApp PDF's "ms" score, so the two numbers agree.
    const mis = lookupMis(pdfByKey, identity.uid, identity.name);
    const checklist = mis?.checklist ?? emptyBucket();
    const delegation = mis?.delegation ?? emptyBucket();
    const fms = mis?.fms ?? emptyBucket();
    const assigned = mis?.planned ?? (checklist.planned + delegation.planned + fms.planned);
    const done = mis?.done ?? (checklist.done + delegation.done + fms.done);
    const onTime = mis?.onTime ?? (checklist.onTime + delegation.onTime + fms.onTime);
    const monthlyScore = assigned > 0
      ? Math.min(100, Math.max(0, Math.round((creditedDone(done, onTime) / assigned) * 100)))
      : (isCurrentWeek ? Math.min(100, Math.max(0, existing?.monthlyScore ?? 0)) : 0);

    return {
      uid: identity.uid,
      name: identity.name || existing?.name || 'Unknown',
      department: identity.department || existing?.department || '',
      waNumber: existing?.waNumber ?? '',
      tasksAssigned: assigned,
      tasksCompleted: done,
      onTimeCount: onTime,
      lateCount: Math.max(0, done - onTime),
      monthlyScore,
      helpDeskOverdueCount: isCurrentWeek ? (existing?.helpDeskOverdueCount ?? 0) : 0,
      helpDeskPenaltyPoints: isCurrentWeek ? (existing?.helpDeskPenaltyPoints ?? 0) : 0,
      adjustedScore: isCurrentWeek
        ? Math.max(0, monthlyScore - (existing?.helpDeskPenaltyPoints ?? 0))
        : monthlyScore,
      helpDeskPenalties: isCurrentWeek ? (existing?.helpDeskPenalties ?? []) : [],
      lastUpdated: existing?.lastUpdated ?? null,
    };
  }

  const normalizedScores = useMemo(() => {
    const rows = activeUsers.length
      ? activeUsers.map(user => scoreForIdentity(user))
      : scores.map(score => scoreForIdentity({ uid: score.uid, name: score.name, department: score.department }));

    const knownIds = new Set(rows.map(row => row.uid));
    scores.forEach(score => {
      if (!knownIds.has(score.uid)) {
        rows.push(scoreForIdentity({ uid: score.uid, name: score.name, department: score.department }));
      }
    });

    return rows;
  }, [activeUsers, scoreMap, scores, pdfByKey, isCurrentWeek]);

  const departments = useMemo(() => {
    const fromUsers = activeUsers.map(user => user.department).filter(Boolean);
    const fromScores = normalizedScores.map(score => score.department).filter(Boolean);
    const fromSaved = initialDepartments.map(department => department.name).filter(Boolean);
    return Array.from(new Set([...fromSaved, ...fromUsers, ...fromScores])).sort((a, b) => a.localeCompare(b));
  }, [activeUsers, initialDepartments, normalizedScores]);

  function isTaskOverdue(task: TaskSerialized): boolean {
    if (task.status === 'Overdue') return true;
    if (!task.endDate) return false;
    if (task.status !== 'Pending Accept' && task.status !== 'In Progress' && task.status !== 'Delay Requested') return false;
    const dueKey = indiaDateKey(task.endDate);
    const todayKey = indiaTodayKey();
    if (!dueKey || !todayKey) return false;
    return indiaDayOffset(todayKey, dueKey) < 0;
  }

  // Mirrors the Worker's delegation scoring: a completed task is "late" when it finished
  // after its final (delayed, else original) due date — the same cases that pull a
  // delegation bucket's onTime below its done count. isTaskOverdue alone only catches
  // work that's still not done; this also catches work that WAS done, just late.
  function isTaskLateOrOverdue(task: TaskSerialized): boolean {
    if (isTaskOverdue(task)) return true;
    const isDone = ['Completed', 'Verified', 'Shifted (Completed)', 'Shifted (Verified)'].includes(task.status);
    if (!isDone || !task.completedAt) return false;
    const finalDateRaw = task.delayedDate || task.endDate;
    if (!finalDateRaw) return false;
    const finalKey = indiaDateKey(finalDateRaw);
    const completedKey = indiaDateKey(task.completedAt);
    if (!finalKey || !completedKey) return false;
    return completedKey > finalKey;
  }

  function userTasks(uid: string, nextFilter: TaskFilter = filter) {
    const rows = filteredTaskItems.filter(task => task.assignedTo === uid);
    if (nextFilter === 'all') return rows;
    if (nextFilter === 'Completed') return rows.filter(task => ['Completed', 'Verified', 'Shifted (Completed)', 'Shifted (Verified)'].includes(task.status));
    if (nextFilter === 'Verified') return rows.filter(task => ['Verified', 'Shifted (Verified)'].includes(task.status));
    if (nextFilter === 'In Progress') return rows.filter(task => ['In Progress', 'Shifted (In Progress)'].includes(task.status));
    if (nextFilter === 'Overdue') return rows.filter(isTaskOverdue);
    return rows.filter(task => task.status === nextFilter || normalizeBaseStatus(task.status) === nextFilter);
  }

  function countsForUser(uid: string) {
    const rows = filteredTaskItems.filter(task => task.assignedTo === uid);
    const identity = users.find(user => user.uid === uid) ?? scores.find(score => score.uid === uid);
    const delegation = lookupMis(pdfByKey, uid, identity?.name ?? '')?.delegation;
    const counts = weeklyTaskCounts?.filter(row => row.uid === uid);
    if (counts) return {
      total: counts.reduce((sum, row) => sum + Number(row.planned || 0), 0),
      pending: counts.reduce((sum, row) => sum + Number(row.pending || 0), 0),
      active: counts.reduce((sum, row) => sum + Number(row.active || 0), 0),
      completed: counts.reduce((sum, row) => sum + Number(row.completed || 0), 0),
      overdue: counts.reduce((sum, row) => sum + Number(row.overdue || 0), 0),
    };
    return {
      total: delegation?.planned ?? 0,
      pending: rows.filter(task => ['Pending Accept', 'Shifted (Pending Accept)'].includes(task.status)).length,
      active: rows.filter(task => ['In Progress', 'Shifted (In Progress)'].includes(task.status)).length,
      completed: delegation?.done ?? 0,
      overdue: rows.filter(isTaskOverdue).length,
    };
  }

  const departmentBlocks = departments.map(department => {
    const identities = new Map<string, { uid: string; name: string; department: string; role?: string; isActive?: boolean }>();

    activeUsers
      .filter(user => sameDepartment(user.department, department))
      .forEach(user => identities.set(user.uid, user));

    filteredTaskItems
      .filter(task => sameDepartment(task.department, department))
      .forEach(task => {
        if (!identities.has(task.assignedTo)) {
          identities.set(task.assignedTo, {
            uid: task.assignedTo,
            name: task.assignedToName,
            department: task.department,
          });
        }
      });

    normalizedScores
      .filter(score => sameDepartment(score.department, department))
      .forEach(score => {
        if (!identities.has(score.uid)) {
          identities.set(score.uid, {
            uid: score.uid,
            name: score.name,
            department: score.department,
          });
        }
      });

    const departmentUsers = Array.from(identities.values());
    const departmentScores = departmentUsers.map(user => scoreForIdentity(user));
    const userIds = new Set(departmentUsers.map(user => user.uid));
    const departmentTasks = filteredTaskItems.filter(task => userIds.has(task.assignedTo));
    const statusCounts = weeklyTaskCounts?.filter(row => sameDepartment(row.department, department));
    const averageScore = departmentScores.length
      ? Math.round(departmentScores.reduce((sum, score) => sum + (score.monthlyScore ?? 0), 0) / departmentScores.length)
      : 0;

    let deptPlanned = 0;
    let deptDone = 0;
    let deptOnTime = 0;
    let hasMemberMis = false;

    departmentUsers.forEach(user => {
      const pdf = lookupMis(pdfByKey, user.uid, user.name);
      if (pdf && pdf.planned > 0) {
        deptPlanned += pdf.planned;
        deptDone += pdf.done;
        deptOnTime += pdf.onTime ?? pdf.done;
        hasMemberMis = true;
      }
    });

    if (!hasMemberMis && departmentTasks.length > 0) {
      deptPlanned = departmentTasks.length;
      deptDone = departmentTasks.filter(task => ['Completed', 'Verified'].includes(task.status)).length;
      deptOnTime = deptDone;
    }

    const deptGapPercent = deptPlanned > 0
      ? Math.round(((deptOnTime / deptPlanned) * 100 - 100) * 100) / 100
      : null;
    const deptGapLabel = formatGapDisplay(deptGapPercent);

    return {
      name: department,
      deptGapPercent,
      deptGapLabel,
      deptPlanned,
      deptDone,
      averageScore,
      users: departmentUsers,
      scores: departmentScores,
      counts: statusCounts ? {
        total: statusCounts.reduce((sum, row) => sum + Number(row.planned || 0), 0),
        pending: statusCounts.reduce((sum, row) => sum + Number(row.pending || 0), 0),
        active: statusCounts.reduce((sum, row) => sum + Number(row.active || 0), 0),
        completed: statusCounts.reduce((sum, row) => sum + Number(row.completed || 0), 0),
        overdue: statusCounts.reduce((sum, row) => sum + Number(row.overdue || 0), 0),
      } : {
        total: departmentTasks.length,
        pending: departmentTasks.filter(task => task.status === 'Pending Accept').length,
        active: departmentTasks.filter(task => task.status === 'In Progress').length,
        completed: departmentTasks.filter(task => ['Completed', 'Verified'].includes(task.status)).length,
        overdue: departmentTasks.filter(isTaskOverdue).length,
      },
    };
  });

  const selectedBlock = selectedDepartment
    ? departmentBlocks.find(block => block.name === selectedDepartment)
    : null;

  const memberDirectory = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; department: string }>();
    for (const user of activeUsers) {
      if (!user.uid || !user.name) continue;
      map.set(user.uid, { uid: user.uid, name: user.name, department: user.department || '' });
    }
    for (const score of normalizedScores) {
      if (!score.uid || !score.name || map.has(score.uid)) continue;
      map.set(score.uid, { uid: score.uid, name: score.name, department: score.department || '' });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [activeUsers, normalizedScores]);

  const membersWithReports = memberDirectory;
  const selectedReportCount = membersWithReports.filter(member => selectedPdfUsers.includes(member.uid)).length;
  // Search only the loaded directory; existing selections survive changes to the query.
  const pdfSearchTerms = pdfMemberQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchingPdfMembers = memberDirectory.filter(member => {
    const text = `${member.name} ${member.department}`.toLowerCase();
    return pdfSearchTerms.every(term => text.includes(term));
  });
  const matchingReports = matchingPdfMembers;

  async function downloadSelectedPdfs() {
    if (isDownloadingPdfs || misLoading) return;
    const selected = membersWithReports.filter(member => selectedPdfUsers.includes(member.uid));
    if (selected.length === 0) return;

    setIsDownloadingPdfs(true);
    let downloaded = 0;
    try {
      for (const member of selected) {
        const report = getOrSynthesizeMis(pdfByKey, member, activePeriod as any);
        setPdfDownloadProgress(`Preparing ${downloaded + 1} of ${selected.length}: ${member.name}`);
        try {
          if (periodMode === 'monthly') {
            await downloadMisMonthlyRangePdf(report as any, effectiveMonthMeta);
          } else {
            await downloadMisWeeklyPdf(report);
          }
          downloaded += 1;
        } catch (error) {
          console.error(`Failed to download MIS PDF for ${member.name}:`, error);
        }
      }
      setPdfDownloadProgress(`Started ${downloaded} of ${selected.length} PDF downloads${downloaded < selected.length ? '. Check the console for failed reports.' : '.'}`);
    } finally {
      setIsDownloadingPdfs(false);
    }
  }

  const nameMatches = useMemo(() => {
    const q = nameQuery.trim().toLowerCase();
    if (!q) return [];
    return memberDirectory
      .filter(m => m.name.toLowerCase().includes(q) || m.department.toLowerCase().includes(q))
      .slice(0, 8);
  }, [memberDirectory, nameQuery]);

  function openMemberScore(member: { uid: string; name: string; department: string }) {
    const byUid = departmentBlocks.find(block => block.scores.some(s => s.uid === member.uid));
    const byDept = member.department
      ? departmentBlocks.find(block => sameDepartment(block.name, member.department))
      : undefined;
    const dept = byUid?.name || byDept?.name || member.department || '';
    if (!dept) return;
    setSelectedDepartment(dept);
    setSelectedUser(member.uid);
    setFilter('all');
    setNameQuery('');
    setNameMenuOpen(false);
  }

  function onPickCalendarDate(value: string) {
    if (!value) return;
    const week = getMisWeekPeriod(value);
    const maxStart = defaultWeek.weekStart;
    const targetStart = week.weekStart > maxStart ? maxStart : week.weekStart;
    setCalendarDate(value);
    setWeekStart(targetStart);
    setSelectedUser(null);
  }

  function onSelectWeekStart(start: string) {
    if (!start) return;
    const week = getMisWeekPeriod(start);
    setWeekStart(week.weekStart);
    setCalendarDate(week.weekStart);
    setSelectedUser(null);
  }

  function selectPrevWeek() {
    const prevStart = addDaysKey(selectedWeekMeta.weekStart, -7);
    onSelectWeekStart(prevStart);
  }

  const canGoNext = useMemo(() => {
    return selectedWeekMeta.weekStart < defaultWeek.weekStart;
  }, [selectedWeekMeta.weekStart, defaultWeek.weekStart]);

  function selectNextWeek() {
    if (!canGoNext) return;
    const nextStart = addDaysKey(selectedWeekMeta.weekStart, 7);
    onSelectWeekStart(nextStart);
  }

  const sortedScores = [...normalizedScores].sort((a, b) => (b.monthlyScore ?? 0) - (a.monthlyScore ?? 0));

  const scoresWithPdf = sortedScores.map(score => {
    const pdf = getOrSynthesizeMis(pdfByKey, score, activePeriod as any);
    const onTimeScore = pdf && pdf.planned > 0
      ? Math.round(((creditedDone(pdf.done, pdf.onTime) / pdf.planned) * 100 - 100) * 100) / 100
      : (pdf?.onTimeGapPercent ?? pdf?.gapPercent ?? null);
    return {
      ...score,
      pdfGapPercent: onTimeScore,
      pdfGapLabel: formatGapDisplay(onTimeScore),
      mis: pdf,
    };
  });

  const listProps = {
    onSelectUser: (uid: string) => {
      setSelectedUser(selectedUser === uid ? null : uid);
      setFilter('all');
    },
    selectedUser,
    userTasks,
    countsForUser,
    filter,
    setFilter,
    onOpenTask: setSelectedTask,
    pdfWeekLabel,
    misLoading,
    isFetchingTasks: isFetchingUserTasks,
    monthlyMeta: periodMode === 'monthly' ? effectiveMonthMeta : null,
    checklistLateItems,
    isFetchingChecklistLate,
    onOpenChecklistItem: openChecklistItem,
  };

  const dateFilterBar = (
    <div className="flex flex-wrap items-center gap-3">
      <div ref={nameBoxRef} className="relative w-full sm:w-auto sm:min-w-[220px] sm:flex-1 sm:basis-[240px]">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          type="text"
          value={nameQuery}
          onChange={e => {
            setNameQuery(e.target.value);
            setNameMenuOpen(true);
          }}
          onFocus={() => setNameMenuOpen(true)}
          onKeyDown={e => {
            if (e.key === 'Enter' && nameMatches[0]) {
              e.preventDefault();
              openMemberScore(nameMatches[0]);
            }
            if (e.key === 'Escape') setNameMenuOpen(false);
          }}
          placeholder="Search member name…"
          className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
          autoComplete="off"
        />
        {nameMenuOpen && nameQuery.trim() && (
          <div className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
            {nameMatches.length === 0 ? (
              <p className="px-3 py-2 text-sm text-gray-400">No member found</p>
            ) : (
              nameMatches.map(member => (
                <button
                  key={member.uid}
                  type="button"
                  onClick={() => openMemberScore(member)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-gray-50"
                >
                  <span className="font-medium text-gray-900">{member.name}</span>
                  <span className="truncate text-xs text-gray-400">{member.department}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5">
          <button
            type="button"
            onClick={() => setPeriodMode('weekly')}
            className={cn(
              'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
              periodMode === 'weekly' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900',
            )}
          >
            Weekly
          </button>
          <button
            type="button"
            onClick={() => {
              weeklyReports.clear();
              setPeriodMode('monthly');
              setMisRefreshVersion(version => version + 1);
            }}
            className={cn(
              'rounded-md px-3 py-1.5 text-xs font-semibold transition-colors',
              periodMode === 'monthly' ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-600 hover:text-gray-900',
            )}
          >
            Monthly
          </button>
        </div>

        <div className="flex min-h-10 w-full min-w-0 flex-1 flex-wrap items-center gap-2 transition-all duration-200">
        {periodMode === 'weekly' ? (
          <>
            <button
              type="button"
              onClick={selectPrevWeek}
              title="Previous week"
              className="flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <ChevronLeft size={18} />
            </button>

            <select
              value={selectedWeekMeta.weekStart}
              onChange={e => onSelectWeekStart(e.target.value)}
              className="min-w-0 flex-1 sm:min-w-[220px] rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm font-medium text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              aria-label="Select MIS week"
            >
              {weekOptions.map(w => (
                <option key={w.weekKey} value={w.weekStart}>
                  {formatWeekLabel(w.weekStart, w.weekEnd)} {w.weekKey === defaultWeek.weekKey ? '(Current)' : ''}
                </option>
              ))}
            </select>

            <div className="flex w-full sm:w-auto sm:min-w-[190px] sm:flex-1 items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
              <Calendar size={16} className="shrink-0 text-gray-400" />
              <input
                type="date"
                value={calendarDate}
                max={defaultWeek.weekEnd}
                onChange={e => onPickCalendarDate(e.target.value)}
                className="min-w-0 flex-1 border-0 bg-transparent p-0 text-sm text-gray-900 focus:outline-none focus:ring-0"
                aria-label="MIS week date"
              />
            </div>

            <button
              type="button"
              onClick={selectNextWeek}
              disabled={!canGoNext}
              title={canGoNext ? 'Next week' : 'Current week'}
              className="flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 hover:bg-gray-50 disabled:opacity-40 disabled:hover:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <ChevronRight size={18} />
            </button>

            <span className="text-xs font-medium text-gray-500">
              {selectedWeekMeta.weekKey} · {isCurrentWeek ? 'current' : 'completed'}
            </span>
          </>
        ) : (
          <>
            <select
              value={monthNum}
              onChange={e => setMonthNum(Number(e.target.value))}
              className="min-w-[120px] flex-1 rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm font-medium text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              aria-label="Select MIS month"
            >
              {MONTHS.map((name, index) => (
                <option key={name} value={index + 1}>{name}</option>
              ))}
            </select>

            <select
              value={monthYear}
              onChange={e => setMonthYear(Number(e.target.value))}
              className="min-w-[96px] rounded-lg border border-gray-200 bg-white py-2 px-3 text-sm font-medium text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              aria-label="Select MIS year"
            >
              {Array.from({ length: currentYear - 2024 + 1 }, (_, index) => currentYear - index).map(value => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>

            <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2">
              <Calendar size={16} className="shrink-0 text-gray-400" />
              <input
                type="date"
                value={monthRangeStart}
                max={monthRangeEnd}
                onChange={e => setMonthRangeStart(e.target.value)}
                className="min-w-0 border-0 bg-transparent p-0 text-sm text-gray-900 focus:outline-none focus:ring-0"
                aria-label="Monthly range start date"
              />
              <span className="text-gray-400">–</span>
              <input
                type="date"
                value={monthRangeEnd}
                min={monthRangeStart}
                onChange={e => setMonthRangeEnd(e.target.value)}
                className="min-w-0 border-0 bg-transparent p-0 text-sm text-gray-900 focus:outline-none focus:ring-0"
                aria-label="Monthly range end date"
              />
            </div>

            {isCustomMonthRange ? (
              <button
                type="button"
                onClick={() => { setMonthRangeStart(selectedMonthMeta.monthStart); setMonthRangeEnd(selectedMonthMeta.monthEnd); }}
                className="text-xs font-semibold text-brand-700 underline hover:text-brand-800"
              >
                Reset to full month
              </button>
            ) : (
              <span className="w-full sm:w-auto text-xs font-medium text-gray-500">
                {formatDmy(selectedMonthMeta.monthStart)} – {formatDmy(selectedMonthMeta.monthEnd)}
              </span>
            )}
          </>
        )}
        </div>

        {misLoading && (
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 animate-pulse">
            <Loader2 size={13} className="animate-spin text-brand-600" />
            {periodMode === 'monthly' ? 'Loading month…' : 'Loading week…'}
          </span>
        )}
      </div>
    </div>
  );

  if (!showDepartments) {
    return (
      <div className="space-y-4">
        {dateFilterBar}
        {pdfWeekLabel && (
          <p className="text-xs text-gray-500">
            PDF MIS (gap % for week {pdfWeekLabel}): 0% means all planned work done
          </p>
        )}
        {misLoading && scoresWithPdf.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-gray-400">
            <Loader2 size={18} className="animate-spin text-brand-600" />
            Loading scores for {selectedWeekMeta.weekKey}…
          </div>
        ) : (
          <div className={cn('transition-opacity duration-200', misLoading && 'opacity-60 pointer-events-none')}>
            <ScoreList scores={scoresWithPdf} {...listProps} />
          </div>
        )}
        {selectedTask && (
          <TaskModal
            task={selectedTask}
            onClose={() => setSelectedTask(null)}
            role={viewerRole === 'admin' ? 'admin' : 'user'}
            currentUid={currentUid}
            onUpdate={updateTask}
            onDelete={removeTask}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {dateFilterBar}

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3">
        <details className="relative w-full sm:w-auto sm:min-w-[220px]">
          <summary className="cursor-pointer rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Select members for PDF ({selectedReportCount})
          </summary>
          <div className="absolute left-0 top-full z-40 mt-1 w-full sm:min-w-[260px] max-w-[360px] rounded-lg border border-gray-200 bg-white p-2 shadow-lg">
            <input type="search" aria-label="Search PDF members" placeholder="Search name or department…"
              value={pdfMemberQuery} onChange={event => setPdfMemberQuery(event.target.value)}
              className="input mb-2 w-full" />
            <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-2 pb-2 text-xs">
              <button type="button" disabled={misLoading || isDownloadingPdfs || matchingReports.length === 0} className="font-medium text-brand-700 hover:underline disabled:opacity-50" onClick={() => setSelectedPdfUsers(current => Array.from(new Set([...current, ...matchingReports.map(member => member.uid)])))}>
                {pdfSearchTerms.length ? 'Select matching reports' : 'Select all with reports'}
              </button>
              <button type="button" disabled={isDownloadingPdfs} className="text-gray-500 hover:underline disabled:opacity-50" onClick={() => setSelectedPdfUsers([])}>
                Clear
              </button>
            </div>
            <div className="max-h-64 overflow-y-auto py-1">
              {matchingPdfMembers.length === 0 && <p className="px-2 py-3 text-sm text-gray-500">No members match your search.</p>}
              {matchingPdfMembers.map(member => {
                const existingMis = lookupMis(pdfByKey, member.uid, member.name);
                const isZeroTasks = !existingMis || (existingMis.planned === 0 && existingMis.done === 0);
                return (
                  <label key={member.uid} className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-gray-50">
                    <input
                      type="checkbox"
                      checked={selectedPdfUsers.includes(member.uid)}
                      disabled={misLoading || isDownloadingPdfs}
                      onChange={event => setSelectedPdfUsers(current => event.target.checked
                        ? [...current, member.uid]
                        : current.filter(uid => uid !== member.uid))}
                      className="rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                    />
                    <span className="min-w-0 flex-1 truncate text-gray-800">{member.name}</span>
                    {isZeroTasks && <span className="text-xs text-amber-600 font-medium">0 tasks</span>}
                  </label>
                );
              })}
            </div>
          </div>
        </details>
        <button
          type="button"
          onClick={downloadSelectedPdfs}
          disabled={misLoading || isDownloadingPdfs || selectedReportCount === 0}
          className="btn-primary inline-flex items-center gap-2 disabled:opacity-50"
        >
          {isDownloadingPdfs ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          Download selected PDFs
        </button>
        {pdfDownloadProgress && <p role="status" className="text-xs text-gray-500">{pdfDownloadProgress}</p>}
      </div>

      <div className={cn('grid gap-4 md:grid-cols-2 xl:grid-cols-3 transition-opacity duration-200', misLoading && 'opacity-70')}>
        {departmentBlocks.length === 0 && (
          <div className="card p-10 text-center text-sm text-gray-400 md:col-span-2 xl:col-span-3">
            {misLoading ? (
              <div className="flex items-center justify-center gap-2 text-brand-600">
                <Loader2 size={18} className="animate-spin" />
                Loading department scores…
              </div>
            ) : (
              'No department score data yet'
            )}
          </div>
        )}

        {departmentBlocks.map(block => (
          <button
            key={block.name}
            type="button"
            onClick={() => {
              setSelectedDepartment(block.name);
              setSelectedUser(null);
              setFilter('all');
            }}
            className="card p-4 sm:p-5 sm:min-h-[190px] text-left transition-all hover:-translate-y-0.5 hover:shadow-card-hover focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                  <Building2 size={18} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-gray-900">{block.name}</h2>
                  <p className="text-xs text-gray-400">{block.users.length || block.scores.length} scored team members</p>
                </div>
              </div>
              <div className="text-right">
                <p className={cn('text-2xl font-bold', getGapColor(block.deptGapPercent))}>{block.deptGapLabel}</p>
                <p className="text-[10px] text-gray-400">Dept MIS</p>
              </div>
            </div>

            <div className="mt-4 sm:mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { label: 'Total', value: block.counts.total, color: 'text-gray-700' },
                { label: 'Active', value: block.counts.active, color: 'text-blue-700' },
                { label: 'Done', value: block.counts.completed, color: 'text-green-700' },
                { label: 'Late', value: block.counts.overdue, color: 'text-red-700' },
              ].map(item => (
                <div key={item.label} className="rounded-lg bg-gray-50 px-2 py-2 text-center">
                  <p className={cn('text-sm font-bold', item.color)}>{weeklyTaskCounts === null ? '—' : item.value}</p>
                  <p className="text-[10px] text-gray-400">{item.label}</p>
                </div>
              ))}
            </div>
          </button>
        ))}
      </div>

      {selectedBlock && mounted && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4 w-screen h-screen">
          <div className="flex max-h-[96vh] w-full max-w-[96vw] flex-col overflow-hidden rounded-2xl bg-white shadow-xl lg:max-w-7xl">
            <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-gray-100 px-4 py-3.5 sm:px-6 sm:py-5">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                  <Building2 size={20} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold text-gray-900 sm:text-2xl truncate">
                    {selectedUser
                      ? (selectedBlock.scores.find(s => s.uid === selectedUser)?.name || 'Member')
                      : selectedBlock.name}
                  </h2>
                  <p className="text-sm text-gray-400">
                    {selectedUser
                      ? 'MIS Report (same gap formula as sheet MIS Report Master)'
                      : `${selectedBlock.deptGapLabel} Dept MIS · click a member to open MIS report`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {selectedUser && (
                  <button
                    type="button"
                    onClick={() => setSelectedUser(null)}
                    className="rounded-lg px-3 py-2 text-sm font-medium text-gray-600 ring-1 ring-gray-200 hover:bg-gray-50"
                  >
                    Back to members
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDepartment(null);
                    setSelectedUser(null);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 scrollbar-thin">
              {selectedUser ? (
                (() => {
                  const rawScore = selectedBlock.scores.find(s => s.uid === selectedUser);
                  if (!rawScore) return null;
                  const mis = getOrSynthesizeMis(pdfByKey, rawScore, activePeriod as any);
                  if (misLoading && !lookupMis(pdfByKey, rawScore.uid, rawScore.name)) {
                    return <MisReportMasterSkeleton />;
                  }
                  const score = {
                    ...rawScore,
                    mis,
                    pdfGapPercent: mis.gapPercent,
                    pdfGapLabel: mis.gapLabel,
                  };
                  // "Late One Time tasks" in the MIS report should match what pulled the
                  // Delegation on-time count down — late-but-done work, not just not-done work.
                  const lateTasks = userTasks(selectedUser, 'all').filter(isTaskLateOrOverdue);
                  const lateCount = lateTasks.length;
                  return (
                    <div className="space-y-4">
                      <MisDashboard
                        score={score}
                        mis={mis}
                        weekLabel={pdfWeekLabel}
                        loading={misLoading}
                        monthlyMeta={periodMode === 'monthly' ? effectiveMonthMeta : null}
                        onDownload={() => {
                          downloadMisPdf(mis, score.monthlyScore ?? 0, periodMode === 'monthly' ? effectiveMonthMeta : null);
                        }}
                      />

                      <div>
                        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-gray-500">
                          <AlertTriangle size={13} className="text-red-500" />
                          Late checklist tasks ({checklistLateItems.length}) · click to open in Checklist
                        </p>
                        {checklistLateItems.length === 0 ? (
                          <div className="rounded-lg bg-gray-50 px-4 py-6 text-center text-sm text-gray-400">
                            {isFetchingChecklistLate ? (
                              <div className="flex items-center justify-center gap-2">
                                <Loader2 size={14} className="animate-spin text-brand-600" />
                                <span>Loading checklist history...</span>
                              </div>
                            ) : (
                              'No late checklist tasks in this period'
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {checklistLateItems.map(item => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => openChecklistItem(item)}
                                className="flex w-full items-start gap-3 rounded-lg bg-red-50/50 p-3 text-left ring-1 ring-red-100 hover:bg-red-50"
                              >
                                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-500" />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-gray-800">{item.description || item.title}</p>
                                  <div className="mt-1 flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-[10px] text-gray-400">{item.templateId}</span>
                                    <span className="text-[10px] text-gray-400">{formatDmy((item.dueDate || item.periodKey || '').slice(0, 10))}</span>
                                    <span className={cn('badge text-[10px] py-0', STATUS_COLORS[item.status] ?? '')}>{item.completed ? `Late by ${item.category}` : 'Overdue'}</span>
                                  </div>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-gray-500">
                          <AlertTriangle size={13} className="text-red-500" />
                          Late One Time tasks ({lateCount})
                        </p>
                        {lateTasks.length === 0 ? (
                          <div className="rounded-lg bg-gray-50 px-4 py-6 text-center text-sm text-gray-400">
                            {isFetchingUserTasks ? (
                              <div className="flex items-center justify-center gap-2">
                                <Loader2 size={14} className="animate-spin text-brand-600" />
                                <span>Loading tasks from server...</span>
                              </div>
                            ) : (
                              'No late One Time tasks in this period'
                            )}
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {lateTasks.map(task => (
                              <button
                                key={task.taskId}
                                type="button"
                                onClick={() => setSelectedTask(task)}
                                className="flex w-full items-start gap-3 rounded-lg bg-red-50/50 p-3 text-left ring-1 ring-red-100 hover:bg-red-50"
                              >
                                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-500" />
                                <div className="min-w-0 flex-1">
                                  <p className="truncate text-sm font-medium text-gray-800">{task.description}</p>
                                  <div className="mt-1 flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-[10px] text-gray-400">{task.taskId}</span>
                                    <span className={cn('badge text-[10px] py-0', STATUS_COLORS[task.status])}>{task.status}</span>
                                  </div>
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()
              ) : selectedBlock.scores.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-400">No members scored in this department yet.</p>
              ) : (
                <div className="space-y-2">
                  {selectedBlock.scores
                    .map(score => {
                      const pdf = getOrSynthesizeMis(pdfByKey, score, activePeriod as any);
                      const onTimeScore = pdf.planned > 0
                        ? Math.round(((creditedDone(pdf.done, pdf.onTime) / pdf.planned) * 100 - 100) * 100) / 100
                        : (pdf.onTimeGapPercent ?? pdf.gapPercent ?? null);
                      return {
                        ...score,
                        pdfGapPercent: onTimeScore,
                        pdfGapLabel: formatGapDisplay(onTimeScore),
                        mis: pdf,
                      };
                    })
                    .sort((a, b) => (b.pdfGapPercent ?? -999) - (a.pdfGapPercent ?? -999))
                    .map(score => {
                      const initials = (score.name || 'Unknown')
                        .split(' ')
                        .map((part: string) => part[0])
                        .slice(0, 2)
                        .join('')
                        .toUpperCase();

                      return (
                      <button
                        key={score.uid}
                        type="button"
                        onClick={() => setSelectedUser(score.uid)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-gray-100 bg-gray-50/50 p-4 text-left transition hover:border-brand-200 hover:bg-brand-50/30"
                      >
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-100 font-semibold text-brand-700">
                          {initials}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-gray-900">{score.name || 'Unknown'}</p>
                          <p className="text-xs text-gray-500">Open MIS report</p>
                        </div>
                        <div className="text-right">
                          <p className={cn('text-lg font-bold', getGapColor(score.pdfGapPercent))}>{score.pdfGapLabel}</p>
                          <p className="text-[10px] text-gray-400">PDF MIS</p>
                        </div>
                      </button>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {selectedTask && (
        <TaskModal
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
          role={viewerRole === 'admin' ? 'admin' : 'user'}
          currentUid={currentUid}
          onUpdate={updateTask}
          onDelete={removeTask}
        />
      )}
    </div>
  );
}

function ScoreList({
  scores,
  onSelectUser,
  selectedUser,
  userTasks,
  countsForUser,
  filter,
  setFilter,
  onOpenTask,
  pdfWeekLabel,
  misLoading,
  isFetchingTasks,
  monthlyMeta = null,
  checklistLateItems = [],
  isFetchingChecklistLate = false,
  onOpenChecklistItem,
}: {
  scores: any[];
  onSelectUser: (uid: string) => void;
  selectedUser: string | null;
  userTasks: (uid: string, filter?: TaskFilter) => TaskSerialized[];
  countsForUser: (uid: string) => { total: number; pending: number; active: number; completed: number; overdue: number };
  filter: TaskFilter;
  setFilter: (filter: TaskFilter) => void;
  onOpenTask: (task: TaskSerialized) => void;
  pdfWeekLabel?: string;
  misLoading?: boolean;
  isFetchingTasks?: boolean;
  monthlyMeta?: { monthStart: string; monthEnd: string; monthName: string; year: number } | null;
  checklistLateItems?: any[];
  isFetchingChecklistLate?: boolean;
  onOpenChecklistItem?: (item: any) => void;
}) {
  if (scores.length === 0) {
    return <div className="card p-10 text-center text-gray-400">No scores yet</div>;
  }

  return (
    <div className="space-y-3">
      {scores.map((score, index) => {
        const selected = selectedUser === score.uid;
        const counts = countsForUser(score.uid);
        const visibleTasks = userTasks(score.uid);
        const mis = score.mis as MisPersonView | null | undefined;

        return (
          <div key={score.uid} className={cn('card border', getScoreBg(score.monthlyScore))}>
            <button
              type="button"
              onClick={() => onSelectUser(score.uid)}
              className="flex w-full items-center gap-2.5 sm:gap-4 p-3 sm:p-4 text-left"
            >
              <div className="w-6 sm:w-8 text-center shrink-0">
                {index < 3 ? <Trophy size={18} className={cn('mx-auto', index === 0 ? 'text-yellow-500' : index === 1 ? 'text-gray-400' : 'text-orange-400')} /> : <span className="text-xs sm:text-sm font-bold text-gray-400">#{index + 1}</span>}
              </div>

              <div className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-full border border-gray-200 bg-white text-xs sm:text-sm font-semibold text-gray-700">
                {score.name.slice(0, 2).toUpperCase()}
              </div>

              <div className="min-w-0 flex-1">
                <p className="font-semibold text-sm sm:text-base text-gray-900 truncate">{score.name}</p>
                <p className="text-xs text-gray-500 truncate">{score.department}</p>
              </div>

              <div className="hidden items-center gap-5 text-sm md:flex">
                <Stat icon={TrendingUp} label="Assigned" value={score.tasksAssigned} color="text-gray-600" />
                <Stat icon={CheckCircle2} label="Completed" value={score.tasksCompleted} color="text-green-600" />
                <Stat icon={Clock} label="On Time" value={score.onTimeCount} color="text-blue-600" />
                <Stat icon={AlertTriangle} label="Late" value={score.lateCount} color="text-red-500" />
              </div>

              <div className="shrink-0 text-right">
                <p className={cn('text-xl sm:text-2xl font-bold', getScoreColor(score.monthlyScore))}>{score.monthlyScore}%</p>
                <p className="text-[11px] text-gray-400">Portal MIS</p>
                {score.helpDeskPenaltyPoints > 0 && (
                  <p className="mt-1 text-xs font-semibold text-red-600" title="Adjusted score after HR Help Desk SLA penalties">
                    Score: {score.monthlyScore} | HD Penalty: -{score.helpDeskPenaltyPoints} | Adjusted: {score.adjustedScore}
                  </p>
                )}
                <p className={cn('mt-1 text-sm font-semibold', getGapColor(score.pdfGapPercent))}>
                  {score.pdfGapLabel ?? '—'}
                </p>
                <p className="text-[11px] text-gray-400">PDF MIS</p>
              </div>
            </button>

            <div className="mx-4 mb-3 h-1.5 overflow-hidden rounded-full bg-white/60">
              <div
                className={cn('h-full rounded-full transition-all', getScoreColor(score.monthlyScore).replace('text-', 'bg-'))}
                style={{ width: `${score.monthlyScore}%` }}
              />
            </div>

            {selected && (
              <div className="space-y-4 border-t border-white/70 bg-white/70 px-4 py-3">
                {score.helpDeskPenaltyPoints > 0 && (
                  <div className="rounded-lg border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span>Score: {score.monthlyScore} | HD Penalty: -{score.helpDeskPenaltyPoints} | Adjusted: {score.adjustedScore}</span>
                      <span>{score.helpDeskOverdueCount} overdue HD issue{score.helpDeskOverdueCount === 1 ? '' : 's'}</span>
                    </div>
                    {Array.isArray(score.helpDeskPenalties) && score.helpDeskPenalties.length > 0 && (
                      <ul className="mt-2 space-y-1 text-[11px] text-red-800">
                        {score.helpDeskPenalties.map((p: any) => (
                          <li key={p.id || p.issueId} className="flex items-center justify-between gap-2">
                            <span className="truncate">{p.issueTitle || p.issueId}</span>
                            <span className="shrink-0 font-mono">-{p.penaltyPoints} pts</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <MisDashboard
                  score={score}
                  mis={mis ?? null}
                  weekLabel={pdfWeekLabel}
                  loading={misLoading}
                  monthlyMeta={monthlyMeta}
                  onDownload={() => {
                    if (mis) downloadMisPdf(mis, score.monthlyScore ?? 0, monthlyMeta);
                  }}
                />

                <div>
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-gray-500">
                    <AlertTriangle size={13} className="text-red-500" />
                    Late checklist tasks ({checklistLateItems.length}) · click to open in Checklist
                  </p>
                  {checklistLateItems.length === 0 ? (
                    <div className="mb-4 rounded-lg bg-gray-50 px-4 py-6 text-center text-sm text-gray-400">
                      {isFetchingChecklistLate ? (
                        <div className="flex items-center justify-center gap-2">
                          <Loader2 size={14} className="animate-spin text-brand-600" />
                          <span>Loading checklist history...</span>
                        </div>
                      ) : (
                        'No late checklist tasks in this period'
                      )}
                    </div>
                  ) : (
                    <div className="mb-4 space-y-2">
                      {checklistLateItems.map(item => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => onOpenChecklistItem?.(item)}
                          className="flex w-full items-start gap-3 rounded-lg bg-red-50/50 p-3 text-left ring-1 ring-red-100 hover:bg-red-50"
                        >
                          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-500" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-gray-800">{item.description || item.title}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[10px] text-gray-400">{item.templateId}</span>
                              <span className="text-[10px] text-gray-400">{formatDmy((item.dueDate || item.periodKey || '').slice(0, 10))}</span>
                              <span className="badge text-[10px] py-0 bg-red-100 text-red-700">{item.completed ? 'Completed late' : 'Overdue'}</span>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <p className="mb-2 text-xs font-medium text-gray-500">One Time tasks</p>
                  <div className="mb-3 flex flex-wrap gap-2">
                    {[
                      { label: 'All', value: 'all' as TaskFilter, count: counts.total },
                      { label: 'Done', value: 'Completed' as TaskFilter, count: counts.completed },
                      { label: 'Late', value: 'Overdue' as TaskFilter, count: counts.overdue },
                    ].map(item => (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setFilter(item.value)}
                        className={cn(
                          'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                          filter === item.value
                            ? (item.value === 'Overdue' ? 'bg-red-600 text-white' : 'bg-brand-600 text-white')
                            : item.value === 'Overdue' && item.count > 0
                              ? 'bg-red-50 text-red-700 ring-1 ring-red-200 hover:bg-red-100'
                              : 'bg-white text-gray-600 ring-1 ring-gray-200 hover:bg-gray-50',
                        )}
                      >
                        {item.label} {item.count}
                      </button>
                    ))}
                  </div>
                  {counts.total > visibleTasks.length && <p className="mb-2 text-xs text-gray-400">Showing up to 100 matching tasks. Search in Tasks for older items.</p>}

                  {visibleTasks.length === 0 && (
                    <div className="rounded-lg bg-gray-50 px-4 py-6 text-center text-sm text-gray-400">
                      {isFetchingTasks ? (
                        <div className="flex items-center justify-center gap-2">
                          <Loader2 size={14} className="animate-spin text-brand-600" />
                          <span>Loading tasks from server...</span>
                        </div>
                      ) : (
                        'No tasks in this category'
                      )}
                    </div>
                  )}

                  {visibleTasks.length > 0 && (
                    <div className="space-y-2">
                      {visibleTasks.map(task => (
                        <button
                          key={task.taskId}
                          type="button"
                          onClick={() => onOpenTask(task)}
                          className="flex w-full items-start gap-3 rounded-lg bg-white p-3 text-left ring-1 ring-gray-100 hover:bg-gray-50"
                        >
                          <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full',
                            task.priority === 'High' ? 'bg-red-500' : task.priority === 'Medium' ? 'bg-yellow-500' : 'bg-green-500',
                          )} />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-gray-800">{task.description}</p>
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[10px] text-gray-400">{task.taskId}</span>
                              <span className={cn('badge text-[10px] py-0', STATUS_COLORS[task.status])}>{task.status}</span>
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

interface MisDashboardProps {
  score: any;
  mis: MisPersonView | null;
  weekLabel?: string;
  loading?: boolean;
  monthlyMeta?: { monthStart: string; monthEnd: string; monthName: string; year: number } | null;
  onDownload?: () => void;
}

function MisDashboard({
  score,
  mis,
  weekLabel,
  loading = false,
  monthlyMeta = null,
  onDownload,
}: MisDashboardProps) {
  // Build Master layout from already-loaded week MIS (no second fetch → no size flash).
  const report = useMemo(() => {
    if (!mis) return null;
    const week = getMisWeekPeriod(mis.weekStart || undefined);
    const checklist = mis.checklist ?? emptyBucket();
    const delegation = mis.delegation ?? emptyBucket();
    const fms = mis.fms ?? emptyBucket();
    const total = {
      planned: mis.planned ?? (checklist.planned + delegation.planned + fms.planned),
      done: mis.done ?? (checklist.done + delegation.done + fms.done),
      onTime: mis.onTime ?? (checklist.onTime + delegation.onTime + fms.onTime),
    };
    const gapOf = (done: number, planned: number, onTime = done) =>
      planned > 0 ? Math.round(((creditedDone(done, onTime) / planned) * 100 - 100) * 100) / 100 : null;
    const gapPercent = mis.gapPercent;
    const onTimeGapPercent = mis.onTimeGapPercent;
    const rawParams = (mis.parameters?.length
      ? mis.parameters
      : [
        { id: 'daily', label: 'Daily Task', section: 'Checklist', group: 'checklist' as const, planned: checklist.planned, done: checklist.done, onTime: checklist.onTime, gapPercent: gapOf(checklist.done, checklist.planned, checklist.onTime) },
        { id: 'weekly', label: 'Weekly & Monthly', section: 'Checklist', group: 'checklist' as const, planned: 0, done: 0, onTime: 0, gapPercent: null },
        { id: 'delegation', label: 'Delegation', section: 'Delegation', group: 'delegation' as const, ...delegation, gapPercent: gapOf(delegation.done, delegation.planned, delegation.onTime) },
        { id: 'fms', label: 'FMS Total', section: 'FMS', group: 'fms' as const, ...fms, gapPercent: gapOf(fms.done, fms.planned, fms.onTime) },
      ]);

    // Merge Office Daily and Salon Daily into a single Daily Task
    const parameters: MisParameterView[] = [];
    let dailyRow: MisParameterView | null = null;
    for (const p of rawParams) {
      if (p.id === 'office' || p.id === 'salon' || p.id === 'daily') {
        if (!dailyRow) {
          dailyRow = {
            id: 'daily',
            label: 'Daily Task',
            section: 'Checklist',
            group: 'checklist',
            planned: p.planned || 0,
            done: p.done || 0,
            onTime: p.onTime || 0,
            gapPercent: null,
          };
        } else {
          dailyRow.planned += p.planned || 0;
          dailyRow.done += p.done || 0;
          dailyRow.onTime += p.onTime || 0;
        }
      } else {
        parameters.push(p);
      }
    }
    if (dailyRow) {
      dailyRow.gapPercent = gapOf(dailyRow.done, dailyRow.planned, dailyRow.onTime);
      parameters.unshift(dailyRow);
    }

    return {
      name: mis.name || score?.name || '',
      department: mis.department || score?.department || '',
      weekStart: monthlyMeta?.monthStart || mis.weekStart || week.weekStart,
      weekEnd: monthlyMeta?.monthEnd || mis.weekEnd || week.weekEnd,
      weekStartLabel: formatDmy(monthlyMeta?.monthStart || mis.weekStart || week.weekStart),
      weekEndLabel: formatDmy(monthlyMeta?.monthEnd || mis.weekEnd || week.weekEnd),
      weekNumber: monthlyMeta ? monthlyMeta.monthName : week.weekNumber,
      weekLabel: weekLabel || formatWeekLabel(mis.weekStart || week.weekStart, mis.weekEnd || week.weekEnd),
      gapPercent,
      gapLabel: mis.gapLabel || '—',
      onTimeGapPercent,
      lastWeekPlannedPercent: '',
      nextWeekPlannedPercent: '',
      total,
      parameters,
      rollups: [
        {
          label: 'Overall',
          kra: 'All work should be done',
          kpi: '% Work Not Done',
          planned: total.planned,
          done: total.done,
          onTime: total.onTime,
          gapPercent,
          onTimeGapPercent,
        },
        {
          label: 'Overall (On-Time)',
          kra: 'All work should be done On-Time',
          kpi: '% Work Not Done On-Time',
          planned: total.done,
          done: total.onTime,
          onTime: total.onTime,
          gapPercent: onTimeGapPercent,
          onTimeGapPercent,
        },
        {
          label: 'Checklist Total Task',
          kra: 'Checklist',
          kpi: '% Work Not Done',
          planned: checklist.planned,
          done: checklist.done,
          onTime: checklist.onTime,
          gapPercent: gapOf(checklist.done, checklist.planned, checklist.onTime),
          onTimeGapPercent: gapOf(checklist.onTime, checklist.planned),
        },
        {
          label: 'Delegation Total Task',
          kra: 'Delegation',
          kpi: '% Work Not Done',
          planned: delegation.planned,
          done: delegation.done,
          onTime: delegation.onTime,
          gapPercent: gapOf(delegation.done, delegation.planned, delegation.onTime),
          onTimeGapPercent: gapOf(delegation.onTime, delegation.planned),
        },
        {
          label: 'FMS Total Task',
          kra: 'FMS',
          kpi: '% Work Not Done',
          planned: fms.planned,
          done: fms.done,
          onTime: fms.onTime,
          gapPercent: gapOf(fms.done, fms.planned, fms.onTime),
          onTimeGapPercent: gapOf(fms.onTime, fms.planned),
        },
      ],
    };
  }, [mis, score?.name, score?.department, weekLabel]);

  if (loading && !report) {
    return <MisReportMasterSkeleton />;
  }

  const overall = report?.rollups[0];
  const onTimeRow = report?.rollups[1];
  const sectionRollups = report?.rollups.slice(2) ?? [];
  const overallOnTimeScore = overall && overall.planned > 0
    ? Math.round(((creditedDone(overall.done, overall.onTime) / overall.planned) * 100 - 100) * 100) / 100
    : (report?.onTimeGapPercent ?? report?.gapPercent ?? null);
  const misScoreText = overallOnTimeScore !== null ? formatGapDisplay(overallOnTimeScore) : '';
  const parameters = report?.parameters ?? [];

  async function downloadMasterPdf() {
    if (!mis) return;
    try {
      // Individual and bulk downloads use the same loaded MIS data, never a lossy rollup conversion.
      if (monthlyMeta) {
        await downloadMisMonthlyRangePdf(mis as any, monthlyMeta);
      } else {
        await downloadMisWeeklyPdf(mis);
      }
    } catch (err) {
      console.error('Failed to generate master PDF:', err);
    }
  }

  return (
    <div className="min-h-[280px] space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium uppercase tracking-wide text-gray-400">MIS Report</p>
          {weekLabel && (
            <p className="mt-1 text-sm text-gray-500">{weekLabel}</p>
          )}
        </div>
        <button
          type="button"
          onClick={mis ? downloadMasterPdf : onDownload}
          disabled={loading || !mis}
          className="btn-primary inline-flex items-center gap-2 px-5 py-3 text-base disabled:opacity-50"
        >
          <Download size={18} />
          Download PDF
        </button>
      </div>

      {report && overall && onTimeRow ? (
        <div className="space-y-4">
          <div className="overflow-auto rounded-xl border border-gray-200 bg-white">
            <table className="min-w-full border-collapse text-left text-sm sm:text-base">
              <tbody>
                <tr className="bg-gray-50 font-semibold text-gray-800">
                  <td className="border border-gray-200 px-3 py-3 text-base sm:text-lg" colSpan={3}>MIS Report</td>
                  <td className="border border-gray-200 px-3 py-3">{monthlyMeta ? 'Month Start Date' : 'Week Start Date'}</td>
                  <td className="border border-gray-200 px-3 py-3">{monthlyMeta ? 'Month End Date' : 'Week End Date'}</td>
                  <td className="border border-gray-200 px-3 py-3">{monthlyMeta ? 'Month' : 'Week No'}</td>
                  <td className="border border-gray-200 px-3 py-3 text-center" colSpan={2}>MIS Score</td>
                </tr>
                <tr>
                  <td className="border border-gray-200 px-3 py-3" colSpan={3} />
                  <td className="border border-gray-200 px-3 py-3 font-medium text-gray-900">{report.weekStartLabel}</td>
                  <td className="border border-gray-200 px-3 py-3 font-medium text-gray-900">{report.weekEndLabel}</td>
                  <td className="border border-gray-200 px-3 py-3 font-medium text-gray-900">{report.weekNumber || ''}</td>
                  <td
                    className={cn(
                      'border border-gray-200 px-3 py-4 text-center text-2xl font-bold sm:text-3xl',
                      overallOnTimeScore !== null && overallOnTimeScore >= 0 ? 'text-green-600' : 'text-red-600',
                    )}
                    colSpan={2}
                  >
                    {misScoreText || '—'}
                  </td>
                </tr>
                <tr className="bg-gray-50 font-semibold text-gray-700">
                  <td className="border border-gray-200 px-3 py-3">Person Name</td>
                  <td className="border border-gray-200 px-3 py-3">KRA</td>
                  <td className="border border-gray-200 px-3 py-3">KPI</td>
                  <td className="border border-gray-200 px-3 py-3">Last Week Planned Percentage</td>
                  <td className="border border-gray-200 px-3 py-3">Current Week Planned No Of Works</td>
                  <td className="border border-gray-200 px-3 py-3">Current Week Acutal No of Works</td>
                  <td className="border border-gray-200 px-3 py-3">Current Week MIS Score</td>
                  <td className="border border-gray-200 px-3 py-3">Next Week Planned Percentage</td>
                </tr>
                <tr>
                  <td className="border border-gray-200 px-3 py-3 text-base font-semibold text-gray-900">{report.name}</td>
                  <td className="border border-gray-200 px-3 py-3 text-gray-800">{overall.kra}</td>
                  <td className="border border-gray-200 px-3 py-3 text-gray-800">{overall.kpi}</td>
                  <td className="border border-gray-200 px-3 py-3 text-gray-800">{report.lastWeekPlannedPercent || ''}</td>
                  <td className="border border-gray-200 px-3 py-3 text-base font-medium text-gray-900">{overall.planned}</td>
                  <td className="border border-gray-200 px-3 py-3 text-base font-medium text-gray-900">{overall.done}</td>
                  <td className={cn('border border-gray-200 px-3 py-3 text-center text-lg font-bold sm:text-xl', getGapColor(overall.gapPercent))}>
                    {overall.gapPercent == null ? '' : `${overall.gapPercent.toFixed(2)}%`}
                  </td>
                  <td className="border border-gray-200 px-3 py-3 text-gray-800">{report.nextWeekPlannedPercent || ''}</td>
                </tr>
                <tr>
                  <td className="border border-gray-200 px-3 py-3" />
                  <td className="border border-gray-200 px-3 py-3 text-gray-800">{onTimeRow.kra}</td>
                  <td className="border border-gray-200 px-3 py-3 text-gray-800">{onTimeRow.kpi}</td>
                  <td className="border border-gray-200 px-3 py-3" />
                  <td className="border border-gray-200 px-3 py-3 text-base font-medium text-gray-900">{onTimeRow.planned}</td>
                  <td className="border border-gray-200 px-3 py-3 text-base font-medium text-gray-900">{onTimeRow.done}</td>
                  <td className={cn('border border-gray-200 px-3 py-3 text-center text-lg font-bold sm:text-xl', getGapColor(onTimeRow.gapPercent))}>
                    {onTimeRow.gapPercent == null ? '' : `${onTimeRow.gapPercent.toFixed(2)}%`}
                  </td>
                  <td className="border border-gray-200 px-3 py-3" />
                </tr>
                {sectionRollups.map(row => (
                  <tr key={row.label}>
                    <td className="border border-gray-200 px-3 py-3 text-gray-500">{row.label}</td>
                    <td className="border border-gray-200 px-3 py-3 text-gray-800">{row.kra}</td>
                    <td className="border border-gray-200 px-3 py-3 text-gray-800">{row.kpi}</td>
                    <td className="border border-gray-200 px-3 py-3" />
                    <td className="border border-gray-200 px-3 py-3 font-medium text-gray-900">{row.planned}</td>
                    <td className="border border-gray-200 px-3 py-3 font-medium text-gray-900">{row.done}</td>
                    <td className={cn('border border-gray-200 px-3 py-3 text-center font-semibold', getGapColor(row.gapPercent))}>
                      {row.gapPercent == null ? '—' : `${row.gapPercent.toFixed(2)}%`}
                    </td>
                    <td className="border border-gray-200 px-3 py-3" />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="overflow-auto rounded-xl border border-gray-200 bg-white">
            <table className="min-w-full border-collapse text-left text-sm">
              <thead>
                <tr className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <th className="border border-gray-200 px-3 py-2.5 font-semibold">Parameter</th>
                  <th className="border border-gray-200 px-3 py-2.5 font-semibold">Section</th>
                  <th className="border border-gray-200 px-3 py-2.5 font-semibold">Planned</th>
                  <th className="border border-gray-200 px-3 py-2.5 font-semibold">Actual Done</th>
                  <th className="border border-gray-200 px-3 py-2.5 font-semibold">On-Time</th>
                  <th className="border border-gray-200 px-3 py-2.5 font-semibold">Gap %</th>
                </tr>
              </thead>
              <tbody>
                {parameters.map(param => (
                  <tr key={param.id}>
                    <td className="border border-gray-200 px-3 py-2.5 font-medium text-gray-900">{param.label}</td>
                    <td className="border border-gray-200 px-3 py-2.5 text-gray-500">{param.section}</td>
                    <td className="border border-gray-200 px-3 py-2.5 text-gray-800">{param.planned}</td>
                    <td className="border border-gray-200 px-3 py-2.5 text-gray-800">{param.done}</td>
                    <td className="border border-gray-200 px-3 py-2.5 text-gray-800">{param.onTime}</td>
                    <td className={cn('border border-gray-200 px-3 py-2.5 font-semibold', getGapColor(param.gapPercent))}>
                      {param.gapPercent == null ? '—' : `${param.gapPercent.toFixed(2)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <SimplifiedMisBuckets score={score} mis={mis} />
      )}
    </div>
  );
}

function SimplifiedMisBuckets({ score, mis }: { score: any; mis: MisPersonView | null }) {
  const buckets = [
    { label: 'Checklist', hint: 'Timely Master (daily / weekly / monthly)', bucket: mis?.checklist ?? emptyBucket() },
    { label: 'Delegation', hint: 'Cloudflare One Time (Delegation Scoring formula)', bucket: mis?.delegation ?? emptyBucket() },
    { label: 'FMS', hint: 'MIS Report FMS sheet tabs', bucket: mis?.fms ?? emptyBucket() },
  ];

  function gapFor(bucket: MisBucketView) {
    if (!bucket.planned) return null;
    return Math.round(((creditedDone(bucket.done, bucket.onTime) / bucket.planned) * 100 - 100) * 100) / 100;
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200">
      <div className="border-b border-gray-100 bg-gray-50 px-4 py-2">
        <p className="text-xs font-semibold text-gray-700">Simplified buckets (fallback)</p>
      </div>
      <table className="w-full text-left text-sm">
        <thead className="bg-white text-[11px] uppercase tracking-wide text-gray-400">
          <tr>
            <th className="px-4 py-2.5 font-medium">Bucket</th>
            <th className="px-4 py-2.5 font-medium">Planned</th>
            <th className="px-4 py-2.5 font-medium">Actual done</th>
            <th className="px-4 py-2.5 font-medium">On time</th>
            <th className="px-4 py-2.5 font-medium">Gap %</th>
          </tr>
        </thead>
        <tbody>
          {buckets.map(row => {
            const gap = gapFor(row.bucket);
            return (
              <tr key={row.label} className="border-t border-gray-100">
                <td className="px-4 py-3">
                  <p className="font-medium text-gray-900">{row.label}</p>
                  <p className="text-[11px] text-gray-400">{row.hint}</p>
                </td>
                <td className="px-4 py-3 text-gray-800">{row.bucket.planned}</td>
                <td className="px-4 py-3 text-gray-800">{row.bucket.done}</td>
                <td className="px-4 py-3 text-gray-800">{row.bucket.onTime}</td>
                <td className={cn('px-4 py-3 font-semibold', getGapColor(gap))}>
                  {gap == null ? '—' : `${gap.toFixed(2)}%`}
                </td>
              </tr>
            );
          })}
          <tr className="border-t border-gray-200 bg-slate-50 font-semibold">
            <td className="px-4 py-3">Total</td>
            <td className="px-4 py-3">{mis?.planned ?? 0}</td>
            <td className="px-4 py-3">{mis?.done ?? 0}</td>
            <td className="px-4 py-3">{mis?.onTime ?? 0}</td>
            <td className={cn('px-4 py-3', getGapColor(mis?.gapPercent ?? null))}>{mis?.gapLabel ?? '—'}</td>
          </tr>
          <tr className="border-t border-gray-100">
            <td className="px-4 py-3 text-gray-500" colSpan={4}>Portal MIS (on-time / assigned)</td>
            <td className={cn('px-4 py-3 font-semibold', getScoreColor(score.monthlyScore ?? 0))}>{score.monthlyScore ?? 0}%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Stat({ icon: Icon, label, value, color }: {
  icon: any; label: string; value: number; color: string;
}) {
  return (
    <div className="text-center">
      <div className="flex items-center gap-1">
        <Icon size={13} className={color} />
        <span className="font-semibold text-gray-700">{value}</span>
      </div>
      <p className="text-[10px] text-gray-400">{label}</p>
    </div>
  );
}

function getScoreColor(score: number): string {
  if (score >= 90) return 'text-green-600';
  if (score >= 70) return 'text-blue-600';
  if (score >= 50) return 'text-yellow-600';
  return 'text-red-600';
}

function getGapColor(gap: number | null | undefined): string {
  if (gap === null || gap === undefined || Number.isNaN(gap)) return 'text-gray-400';
  if (gap >= -5) return 'text-emerald-700 font-bold';
  if (gap >= -20) return 'text-blue-700 font-bold';
  if (gap >= -50) return 'text-amber-700 font-bold';
  return 'text-rose-700 font-bold';
}

function getScoreBg(score: number): string {
  if (score >= 90) return 'bg-green-50 border-green-200';
  if (score >= 70) return 'bg-blue-50 border-blue-200';
  if (score >= 50) return 'bg-yellow-50 border-yellow-200';
  return 'bg-red-50 border-red-200';
}
