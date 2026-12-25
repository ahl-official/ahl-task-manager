'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRightLeft, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Circle, Download, MessageSquare, Loader2, MoreVertical, Pencil, RotateCcw, Search, X, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn, formatDate } from '@/lib/utils';
import { namesEqual, normalizePersonName } from '@/lib/utils/names';
import { formatIndiaDateTime, indiaDayOffset, indiaTodayKey } from '@/lib/utils/indiaDate';
import { buildChecklistOccurrencesPdf } from '@/lib/utils/checklistTasklistPdf';

type ChecklistCategory = 'Daily' | 'Weekly' | 'Monthly';


interface ChecklistRow {
  id: string;
  taskId: string;
  userId: string;
  userName: string;
  department: string;
  description: string;
  title?: string;
  category: ChecklistCategory;
  periodKey: string;
  periodStart: string | null;
  periodEnd: string | null;
  dueDate: string | null;
  completed: boolean;
  completedAt: string | null;
  isOnTime?: boolean;
  status: 'Completed' | 'Verified' | 'Pending' | 'Dead';
  dead: boolean;
  deadAt: string | null;
  remark: string;
  remarkBy: string;
  remarkAt?: string | null;
  label: string;
  canComplete: boolean;
  canUncomplete?: boolean;
  canManage: boolean;
  mine?: boolean;
  isPast?: boolean;
}

const CATEGORY_OPTIONS: ChecklistCategory[] = ['Daily', 'Weekly', 'Monthly'];

function getWeekMonday(dateStr: string) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return dateStr.slice(0, 10);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = dt.getUTCDay();
  const diff = (dow === 0 ? -6 : 1) - dow;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function isGraceDay(row: ChecklistRow) {
  const due = (row.dueDate || row.periodKey || '').slice(0, 10);
  return Boolean(due && indiaDayOffset(due, indiaTodayKey()) === 1);
}

interface ChecklistRowItemProps {
  row: ChecklistRow;
  isAdmin: boolean;
  isTargetRow: boolean;
  targetRowRef: Ref<HTMLDivElement>;
  isSelectable: boolean;
  isSelected: boolean;
  onToggleSelect: (rowId: string) => void;
  isTicking: boolean;
  onTick: (row: ChecklistRow) => void;
  onUncomplete: (row: ChecklistRow) => void;
  isRemarkOpen: boolean;
  remarkValue: string;
  onRemarkChange: (value: string) => void;
  onToggleRemark: (rowId: string) => void;
  onSubmitRemark: (row: ChecklistRow) => void;
  isMenuOpen: boolean;
  menuPos: { top: number; right: number } | null;
  onToggleMenu: (row: ChecklistRow, rect: DOMRect) => void;
  onCloseMenu: () => void;
  onEditDescription: (row: ChecklistRow) => void;
  onShiftTask: (row: ChecklistRow) => void;
}

// Memoized so a state change affecting one row (ticking, remark, menu) only
// re-renders that row instead of the whole visible list.
const ChecklistRowItem = memo(function ChecklistRowItem({
  row, isAdmin, isTargetRow, targetRowRef, isSelectable, isSelected, onToggleSelect,
  isTicking, onTick, onUncomplete, isRemarkOpen, remarkValue, onRemarkChange, onToggleRemark, onSubmitRemark,
  isMenuOpen, menuPos, onToggleMenu, onCloseMenu, onEditDescription, onShiftTask,
}: ChecklistRowItemProps) {
  return (
    <div
      ref={isTargetRow ? targetRowRef : undefined}
      tabIndex={isTargetRow ? -1 : undefined}
      className={cn('flex flex-col gap-3 px-5 py-4', row.dead && 'bg-red-50',
        isTargetRow && 'bg-brand-50 ring-2 ring-inset ring-brand-400')}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {isSelectable && (
            <div className="pt-0.5 shrink-0" onClick={e => e.stopPropagation()}>
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => onToggleSelect(row.id)}
                className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                title="Select task"
              />
            </div>
          )}
          <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-brand-600">{row.taskId}</span>
            {isTargetRow &&
              <span className="rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-semibold text-white">Selected task</span>}
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600">{row.label}</span>
            <span className={cn(
              'badge text-[10px]',
              (row.completed || row.status === 'Verified') ? 'bg-green-100 text-green-700' :
                row.dead ? 'bg-red-600 text-white' :
                  'bg-amber-100 text-amber-700'
            )}>
              {row.status === 'Verified' ? 'Completed' : row.status}
            </span>
            {row.mine && <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-medium text-brand-700">Mine</span>}
            {row.isPast && !row.completed && !row.dead && (
              <span className="rounded-full bg-gray-200 px-2 py-0.5 text-[10px] font-medium text-gray-600">Past</span>
            )}
            {(row as any).isFuture && (
              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-600">Upcoming</span>
            )}
          </div>
          <p className="text-sm font-semibold text-gray-900">{row.description}</p>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-gray-400">
            <span>Period: {row.periodKey}</span>
            <span>Due: {formatDate(row.dueDate)}</span>
            <span>{row.userName}{row.department ? ` · ${row.department}` : ''}</span>
            {(row.completed || row.status === 'Verified') && row.completedAt && (
              <span>Done: {formatIndiaDateTime(row.completedAt)}</span>
            )}
          </div>
          {row.remark && (
            <div className="mt-2 rounded-md border border-gray-200 bg-white px-3 py-2">
              <p className="mb-1 text-[10px] font-semibold uppercase text-gray-400">
                Remarks {row.remarkBy ? `• ${row.remarkBy}` : ''}{row.remarkAt ? ` • ${formatIndiaDateTime(row.remarkAt)}` : ''}
              </p>
              <p className="whitespace-pre-line text-xs text-gray-700">{row.remark}</p>
            </div>
          )}
        </div>
      </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Standalone completion indicator always visible */}
          <span
            title={row.completed ? 'Completed' : 'Not yet completed'}
            className={cn(
              'flex items-center justify-center rounded-full',
              row.completed ? 'text-green-500' : 'text-gray-300'
            )}
          >
            {isTicking
              ? <Loader2 size={22} className="animate-spin text-brand-400" />
              : row.completed
              ? <CheckCircle2 size={22} />
              : <Circle size={22} />}
          </span>
          {!row.dead && !row.completed && (row.canComplete || isAdmin) && (
            <button
              type="button"
              onClick={() => onTick(row)}
              disabled={isTicking}
              className={cn(
                'inline-flex items-center justify-center gap-2 rounded-md px-4 py-2 text-sm font-medium text-white cursor-pointer transition-colors disabled:opacity-50',
                !isAdmin && row.isPast && !isGraceDay(row) ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-600 hover:bg-brand-700'
              )}
              title={!isAdmin && row.isPast && !isGraceDay(row) ? 'Complete past task (recorded as late)' : 'Mark task complete on time'}
            >
              {row.isPast ? ((isAdmin || isGraceDay(row)) ? 'Mark Complete (On Time)' : 'Mark Complete (Late)') : 'Mark Complete'}
            </button>
          )}
          {!row.dead && row.completed && (
            <span className={cn(
              'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium',
              (row as any).isOnTime === false || ((row as any).isPast && (row as any).isOnTime !== true && row.completedAt && (row as any).dueDate && row.completedAt.slice(0, 10) > (row as any).dueDate.slice(0, 10))
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-green-200 bg-green-50 text-green-700'
            )}>
              <CheckCircle2 size={14} />
              {(row as any).isOnTime === false ? 'Completed (Late)' : 'Completed'}
            </span>
          )}
          {!row.dead && !row.completed && !row.canComplete && (
            <span
              className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm text-gray-500"
            >
              {(row as any).isFuture ? 'Upcoming' : row.userName}
            </span>
          )}
          {row.completed && !row.dead && row.canUncomplete && (
            <button
              type="button"
              onClick={() => onUncomplete(row)}
              disabled={isTicking}
              title="Undo accidental complete"
              className="inline-flex items-center justify-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
            >
              {isTicking ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={() => onToggleRemark(row.id)}
            className="btn-secondary px-3 py-2"
            title="Add remark"
          >
            <MessageSquare size={15} />
            Remark
          </button>
          {isAdmin && (
            <div className="relative">
              <button
                type="button"
                onClick={event => {
                  if (isMenuOpen) {
                    onCloseMenu();
                    return;
                  }
                  onToggleMenu(row, event.currentTarget.getBoundingClientRect());
                }}
                disabled={isTicking}
                className="btn-secondary px-2.5 py-2 text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition"
                title="More options"
              >
                <MoreVertical size={15} />
              </button>
              {isMenuOpen && menuPos && createPortal(
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={onCloseMenu}
                  />
                  <div
                    className="fixed z-30 w-44 rounded-md border border-gray-200 bg-white py-1 shadow-lg"
                    style={{ top: menuPos.top, right: menuPos.right }}
                  >
                    <button
                      type="button"
                      onClick={() => onEditDescription(row)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 hover:text-brand-600 transition"
                    >
                      <Pencil size={14} className="text-gray-400" />
                      Edit description
                    </button>
                    <button
                      type="button"
                      onClick={() => onShiftTask(row)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 hover:text-brand-600 transition"
                    >
                      <ArrowRightLeft size={14} className="text-gray-400" />
                      Shift task
                    </button>
                  </div>
                </>,
                document.body
              )}
            </div>
          )}
        </div>
      </div>

      {isRemarkOpen && (
        <div className="rounded-md border border-gray-200 bg-white p-3">
          <label className="label">New remark</label>
          <textarea
            value={remarkValue}
            onChange={event => onRemarkChange(event.target.value)}
            placeholder="Explain what is blocked or add an update..."
            className="input h-20 resize-none"
            maxLength={1000}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => onSubmitRemark(row)} disabled={isTicking} className="btn-secondary py-2">
              <MessageSquare size={14} /> Add remark
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

type ChecklistCacheEntry = {
  rows: ChecklistRow[];
  pageRows?: ChecklistRow[];
  elevated: boolean;
  isAdmin: boolean;
  currentUserName: string;
  currentUserId?: string;
  nextCursor: string | null;
  totalPages?: number | null;
};

const moduleChecklistCache: Record<string, ChecklistCacheEntry> = {};

export default function ChecklistClient({
  initialCategory = 'Daily',
  initialTaskId = '',
  initialDate = '',
}: {
  initialCategory?: ChecklistCategory;
  initialTaskId?: string;
  initialDate?: string;
}) {
  const [category, setCategory] = useState<ChecklistCategory>(initialCategory);
  const [rows, setRows] = useState<ChecklistRow[]>([]);
  const [pageRows, setPageRows] = useState<ChecklistRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCursors, setPageCursors] = useState<string[]>(['']);
  const [hasMoreAfterCurrentPage, setHasMoreAfterCurrentPage] = useState(false);
  const [totalPages, setTotalPages] = useState<number | null>(null);
  const [jumpingToLast, setJumpingToLast] = useState(false);
  const [searching, setSearching] = useState(false);
  const [fetchingUserRows, setFetchingUserRows] = useState(false);
  const [ticking, setTicking] = useState<string | null>(null);
  const [search, setSearch] = useState(initialTaskId);
  const targetTaskId = search.trim().toLowerCase() === initialTaskId.toLowerCase() ? initialTaskId : '';
  const [department, setDepartment] = useState('');
  const [selectedIndividuals, setSelectedIndividuals] = useState<string[]>([]);
  const [individualDropdownOpen, setIndividualDropdownOpen] = useState(false);
  const [individualSearch, setIndividualSearch] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [elevated, setElevated] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [currentUserName, setCurrentUserName] = useState('');
  const [currentUserId, setCurrentUserId] = useState('');
  const [startDate, setStartDate] = useState(initialDate || indiaTodayKey());
  const [endDate, setEndDate] = useState(initialDate || indiaTodayKey());
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());
  const [batchDeleteModalOpen, setBatchDeleteModalOpen] = useState(false);
  const [batchDeleteMode, setBatchDeleteMode] = useState<'day' | 'whole' | null>(null);
  const [batchDeleteRemark, setBatchDeleteRemark] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [activeRemarkRow, setActiveRemarkRow] = useState<string | null>(null);
  const [remark, setRemark] = useState('');
  const [openMenuRowId, setOpenMenuRowId] = useState<string | null>(null);
  const [openMenuPos, setOpenMenuPos] = useState<{ top: number; right: number } | null>(null);
  const [shiftTarget, setShiftTarget] = useState<ChecklistRow | null>(null);
  const [shiftTargetUid, setShiftTargetUid] = useState<string>('');
  const [isShifting, setIsShifting] = useState(false);
  const [editDescTarget, setEditDescTarget] = useState<ChecklistRow | null>(null);
  const [editDescValue, setEditDescValue] = useState('');
  const [isSavingDesc, setIsSavingDesc] = useState(false);
  const [allUsers, setAllUsers] = useState<{ uid: string; name: string; department: string }[]>([]);
  const fetchedChecklistKeys = useRef<Set<string>>(new Set());

  function addIndividualFilters(query: URLSearchParams, names: string[]) {
    if (names.length === 1) {
      query.set('userName', names[0]);
      const user = allUsers.find(candidate => namesEqual(candidate.name, names[0]));
      if (user?.uid) query.set('assignedTo', user.uid);
    } else if (names.length > 1) {
      query.set('users', JSON.stringify(names.map(name => {
        const user = allUsers.find(candidate => namesEqual(candidate.name, name));
        return { uid: user?.uid || '', name };
      })));
    }
  }

  useEffect(() => {
    if (sessionStorage.getItem('ahl-checklist-restored-at')) {
      sessionStorage.removeItem('ahl-checklist-restored-at');
      for (const key of Object.keys(moduleChecklistCache)) delete moduleChecklistCache[key];
      fetchedChecklistKeys.current.clear();
      searchedKeys.current.clear();
    }
    fetch('/api/users?fresh=true')
      .then(r => r.json())
      .then(json => {
        if (json.success && Array.isArray(json.data)) {
          setAllUsers(json.data.filter((u: any) => u.isActive !== false));
        }
      })
      .catch(() => { });

    const handleGlobalRefresh = () => {
      for (const k of Object.keys(moduleChecklistCache)) {
        delete moduleChecklistCache[k];
      }
      fetchedChecklistKeys.current.clear();
      searchedKeys.current.clear();
    };
    window.addEventListener('app-global-refresh', handleGlobalRefresh);
    return () => window.removeEventListener('app-global-refresh', handleGlobalRefresh);
  }, []);

  const categoryCache = useRef<Record<string, ChecklistCacheEntry>>(moduleChecklistCache);

  const updateCacheRows = (updater: (list: ChecklistRow[]) => ChecklistRow[], targetCategory?: string) => {
    for (const [key, entry] of Object.entries(categoryCache.current)) {
      if (!targetCategory || key.startsWith(`${targetCategory}:`)) {
        entry.rows = updater(entry.rows);
        if (entry.pageRows) entry.pageRows = updater(entry.pageRows);
      }
    }
  };
  const selectedTaskRow = useRef<HTMLDivElement | null>(null);
  const selectedTaskFocused = useRef(false);
  const requestKey = useRef('');
  const searchedKeys = useRef(new Set<string>());

  const departments = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of rows) {
      const key = normalizePersonName(row.department);
      if (!key || seen.has(key)) continue;
      seen.set(key, row.department);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [rows]);
  const individuals = useMemo(() => {
    const seen = new Map<string, string>();
    for (const u of allUsers) {
      if (department && !namesEqual(u.department, department)) continue;
      const key = normalizePersonName(u.name);
      if (!key || seen.has(key)) continue;
      seen.set(key, u.name);
    }
    for (const row of rows) {
      if (department && !namesEqual(row.department, department)) continue;
      const key = normalizePersonName(row.userName);
      if (!key || seen.has(key)) continue;
      seen.set(key, row.userName);
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [allUsers, rows, department]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const isTargetTask = (taskId: string) => Boolean(targetTaskId && taskId.toLowerCase() === targetTaskId.toLowerCase());

    const filtered = rows.filter(row => {
      let matchesDate = true;
      const rowDate = (row.dueDate || row.periodKey || '').slice(0, 10);
      if (startDate && endDate) {
        matchesDate = Boolean(rowDate && rowDate >= startDate && rowDate <= endDate);
      } else if (startDate) {
        matchesDate = Boolean(rowDate && rowDate >= startDate);
      } else if (endDate) {
        matchesDate = Boolean(rowDate && rowDate <= endDate);
      }

      // If this row is the targeted recurring task passed via initialTaskId, always match date
      if (isTargetTask(row.taskId)) {
        matchesDate = true;
      }

      const matchesMine = !mineOnly ||
        Boolean(row.mine) ||
        (Boolean(currentUserId) && Boolean(row.userId) && row.userId === currentUserId) ||
        namesEqual(row.userName, currentUserName);
      const matchesDept = !department || namesEqual(row.department, department);
      const matchesIndiv = selectedIndividuals.length === 0 ||
        selectedIndividuals.some(indiv => namesEqual(row.userName, indiv));
      const matchesSearch = !q ||
        (row.taskId && row.taskId.toLowerCase().includes(q)) ||
        (row.description && row.description.toLowerCase().includes(q)) ||
        (row.title && row.title.toLowerCase().includes(q)) ||
        (row.userName && row.userName.toLowerCase().includes(q)) ||
        (row.department && row.department.toLowerCase().includes(q)) ||
        (row.label && row.label.toLowerCase().includes(q)) ||
        (row.periodKey && row.periodKey.toLowerCase().includes(q)) ||
        (row.status && row.status.toLowerCase().includes(q)) ||
        (row.remark && row.remark.toLowerCase().includes(q));

      return matchesMine && matchesDept && matchesIndiv && Boolean(matchesDate) && matchesSearch;
    });

    // Sort by periodKey descending (newest first) so past completions appear in order
    if (mineOnly || selectedIndividuals.length > 0 || (startDate && endDate && startDate !== endDate)) {
      return [...filtered].sort((a, b) => (b.periodKey || '').localeCompare(a.periodKey || ''));
    }
    return filtered;
  }, [rows, department, selectedIndividuals, startDate, endDate, mineOnly, currentUserName, currentUserId, search, targetTaskId]);
  const currentPageIds = useMemo(() => new Set(pageRows.map(row => row.id)), [pageRows]);
  const visiblePageRows = useMemo(() => visibleRows.filter(row => currentPageIds.has(row.id)), [visibleRows, currentPageIds]);
  const today = indiaTodayKey();
  const canBatchComplete = (row: ChecklistRow) => !row.completed && !row.dead &&
    (!row.dueDate || row.dueDate.slice(0, 10) <= today) && (isAdmin || row.canComplete);
  // Broader than canBatchComplete: selection also feeds bulk-delete (handleBatchDelete),
  // which has no completed/dead/due-date restriction, so admin can select upcoming,
  // completed, and dead rows too, even though those aren't eligible for batch-complete.
  const canSelectRow = (row: ChecklistRow) => isAdmin ||
    (row.canComplete && !row.dead && (!row.dueDate || row.dueDate.slice(0, 10) <= today));
  const selectablePageRows = useMemo(() => visiblePageRows.filter(canSelectRow), [visiblePageRows, isAdmin, today]);
  const selectedVisibleCount = useMemo(() => visibleRows.filter(row => selectedRowIds.has(row.id)).length, [visibleRows, selectedRowIds]);
  const completedCount = useMemo(() => visibleRows.filter(row => row.completed).length, [visibleRows]);

  // Stable callback identities for ChecklistRowItem (see definition above) so React.memo
  // can skip re-rendering rows unaffected by a given state change. tick/uncomplete/submitAction
  // close over a lot of component state, so route through a ref that always holds the latest
  // versions instead of re-deriving dependency arrays by hand.
  const latestRowHandlers = useRef({ tick, uncomplete, submitAction });
  latestRowHandlers.current = { tick, uncomplete, submitAction };
  const stableTick = useCallback((row: ChecklistRow) => { void latestRowHandlers.current.tick(row); }, []);
  const stableUncomplete = useCallback((row: ChecklistRow) => { void latestRowHandlers.current.uncomplete(row); }, []);
  const stableSubmitRemark = useCallback((row: ChecklistRow) => { void latestRowHandlers.current.submitAction(row, 'remark'); }, []);

  const openMenuRowIdRef = useRef(openMenuRowId);
  openMenuRowIdRef.current = openMenuRowId;
  const stableToggleRowMenu = useCallback((row: ChecklistRow, rect: DOMRect) => {
    if (openMenuRowIdRef.current === row.id) {
      setOpenMenuRowId(null);
      setOpenMenuPos(null);
      return;
    }
    setOpenMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
    setOpenMenuRowId(row.id);
  }, []);
  const closeRowMenu = useCallback(() => { setOpenMenuRowId(null); setOpenMenuPos(null); }, []);
  const toggleRowSelection = useCallback((rowId: string) => {
    setSelectedRowIds(prev => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId); else next.add(rowId);
      return next;
    });
  }, []);
  const toggleRemarkRow = useCallback((rowId: string) => {
    setActiveRemarkRow(prev => (prev === rowId ? null : rowId));
    setRemark('');
  }, []);
  const openEditDescription = useCallback((row: ChecklistRow) => {
    setOpenMenuRowId(null);
    setOpenMenuPos(null);
    setEditDescTarget(row);
    setEditDescValue(row.description || row.title || '');
  }, []);
  const openShiftTask = useCallback((row: ChecklistRow) => {
    setOpenMenuRowId(null);
    setOpenMenuPos(null);
    setShiftTarget(row);
    setShiftTargetUid('');
  }, []);

  useEffect(() => {
    if (loading || selectedTaskFocused.current || !targetTaskId ||
      !visibleRows.some(row => row.taskId.toLowerCase() === targetTaskId.toLowerCase())) return;
    selectedTaskFocused.current = true;
    selectedTaskRow.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    selectedTaskRow.current?.focus({ preventScroll: true });
  }, [loading, visibleRows, targetTaskId]);

  useEffect(() => {
    if (!targetTaskId || loading) return;
    const found = rows.some(r => r.taskId.toLowerCase() === targetTaskId.toLowerCase());
    if (found) return;

    let active = true;
    const fetchTarget = async () => {
      try {
        const qs = new URLSearchParams({ category, search: targetTaskId });
        if (startDate) qs.set('date', startDate);
        const res = await fetch(`/api/checklist?${qs.toString()}`);
        const data = await res.json();
        if (active && data.success && Array.isArray(data.data) && data.data.length > 0) {
          setRows(current => {
            const byId = new Map(current.map(r => [r.id, r]));
            let changed = false;
            for (const r of data.data) {
              if (!byId.has(r.id)) {
                byId.set(r.id, r);
                changed = true;
              }
            }
            if (changed) {
              const merged = Array.from(byId.values());
              const activeCacheKey = `${category}:${startDate}_${endDate}`;
              if (categoryCache.current[activeCacheKey]) {
                categoryCache.current[activeCacheKey].rows = merged;
              } else {
                categoryCache.current[activeCacheKey] = {
                  rows: merged,
                  elevated,
                  isAdmin,
                  currentUserName,
                  currentUserId,
                  nextCursor: null,
                };
              }
              return merged;
            }
            return current;
          });
        }
      } catch (e) {
        console.error('Failed to load initial targeted task:', e);
      }
    };
    void fetchTarget();
    return () => { active = false; };
  }, [targetTaskId, loading, category, startDate, endDate, rows]);

  async function loadRows(
    nextCategory = category,
    nextStartDate = startDate,
    nextEndDate = endDate,
    forceRefresh = false,
    nextIndividuals = selectedIndividuals,
    nextMineOnly = mineOnly,
    nextDepartment = department,
    targetPage = 1,
    cursor = '',
    resetPages = true,
  ) {
    const indivKey = nextIndividuals.length === 0 ? 'all' : nextIndividuals.slice().sort().join(',');
    const baseKey = `${nextCategory}:${nextStartDate}_${nextEndDate}:${nextMineOnly ? 'mine' : indivKey}:${nextDepartment || 'all'}`;
    const cacheKey = cursor ? `${baseKey}:page:${cursor}` : baseKey;
    requestKey.current = cacheKey;
    setSelectedRowIds(new Set());
    if (resetPages) {
      setPageNumber(1);
      setPageCursors(['']);
    }
    // Keep numbered navigation backed by server cursors, without counting or prefetching the range.
    const showPage = (entry: ChecklistCacheEntry) => {
      setRows(entry.rows);
      setPageRows(entry.rows);
      setPageNumber(targetPage);
      setHasMoreAfterCurrentPage(Boolean(entry.nextCursor));
      if (resetPages) setTotalPages(entry.totalPages ?? null);
      setPageCursors(previous => {
        const known = resetPages ? [''] : previous;
        if (entry.nextCursor && known[targetPage] === entry.nextCursor) return known;
        return [...known.slice(0, targetPage), ...(entry.nextCursor ? [entry.nextCursor] : [])];
      });
    };
    if (forceRefresh) searchedKeys.current.clear();
    const cached = categoryCache.current[cacheKey];
    if (cached && !forceRefresh) {
      showPage(cached);
      setElevated(cached.elevated);
      setIsAdmin(cached.isAdmin);
      setCurrentUserName(cached.currentUserName);
      if (cached.currentUserId) setCurrentUserId(cached.currentUserId);
      setLoading(false);
      return;
    }
    setLoading(true);
    if (resetPages) {
      setRows([]);
      setPageRows([]);
    }

    try {
      const qs = new URLSearchParams({ category: nextCategory });
      if (cursor) qs.set('cursor', cursor);
      if (resetPages) qs.set('includeTotal', 'true');
      if (nextStartDate && nextEndDate) {
        if (nextStartDate === nextEndDate) {
          qs.set('date', nextStartDate);
          qs.set('exactDate', 'true');
          qs.set('startDate', nextStartDate);
          qs.set('endDate', nextEndDate);
        } else {
          qs.set('startDate', nextStartDate);
          qs.set('endDate', nextEndDate);
        }
      } else if (nextStartDate) {
        qs.set('date', nextStartDate);
        qs.set('exactDate', 'true');
      }
      if (nextMineOnly) {
        qs.set('mine', 'true');
      } else addIndividualFilters(qs, nextIndividuals);
      if (nextDepartment) {
        qs.set('department', nextDepartment);
      }
      const res = await fetch(`/api/checklist?${qs.toString()}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      const elevatedVal = Boolean(data.meta?.elevated);
      const isAdminVal = Boolean(data.meta?.isAdmin);
      const userNameVal = String(data.meta?.currentUserName ?? '');
      const userIdVal = String(data.meta?.currentUserId ?? '');
      if (requestKey.current !== cacheKey) return;
      const deduped = Array.from(new Map((data.data as ChecklistRow[]).map(row => [row.id, row])).values());
      categoryCache.current[cacheKey] = {
        rows: deduped,
        pageRows: deduped,
        elevated: elevatedVal,
        isAdmin: isAdminVal,
        currentUserName: userNameVal,
        currentUserId: userIdVal,
        nextCursor: data.meta?.nextCursor || null,
        // Only the reset (page 1) load asks the server for a total - other pages don't need
        // it since showPage() only applies totalPages to state on a reset load anyway.
        totalPages: typeof data.meta?.totalPages === 'number' ? data.meta.totalPages : null,
      };
      showPage(categoryCache.current[cacheKey]);
      setElevated(elevatedVal);
      setIsAdmin(isAdminVal);
      setCurrentUserName(userNameVal);
      setCurrentUserId(userIdVal);
    } catch (err: any) {
      if (requestKey.current === cacheKey) toast.error(err.message ?? 'Failed to load checklist');
    } finally {
      if (requestKey.current === cacheKey) setLoading(false);
    }
  }

  // Jump straight to an already-known page (its cursor was revealed by an earlier load).
  function goToPage(targetPage: number) {
    if (targetPage === pageNumber || loading || jumpingToLast) return;
    const cursor = pageCursors[targetPage - 1];
    if (cursor === undefined) return;
    void loadRows(category, startDate, endDate, false, selectedIndividuals, mineOnly, department, targetPage, cursor, false);
  }

  // Walks the server's cursor forward from the furthest known page to the last one. The
  // total page count (from one cheap COUNT(*) done on the first load of this filter) tells
  // us exactly how many steps that is, so this never has to guess or scan past the end -
  // it still has to fetch each page in between since cursor pagination only moves forward
  // one step at a time, but it stops exactly at the real last page instead of an arbitrary cap.
  async function goToLastPage() {
    if (loading || jumpingToLast) return;
    if (pageNumber === pageCursors.length && !hasMoreAfterCurrentPage) return; // already at the end
    setJumpingToLast(true);
    try {
      const knownCursors = pageCursors.slice();
      let cursor = knownCursors[knownCursors.length - 1] ?? '';
      let guard = 0;
      let capped = false;
      const stepsNeeded = totalPages !== null ? Math.max(0, totalPages - knownCursors.length) : 500;
      const maxSteps = Math.min(500, stepsNeeded || 500);
      while (guard++ < maxSteps) {
        const qs = new URLSearchParams({ category });
        if (cursor) qs.set('cursor', cursor);
        if (startDate && endDate) {
          if (startDate === endDate) {
            qs.set('date', startDate);
            qs.set('exactDate', 'true');
            qs.set('startDate', startDate);
            qs.set('endDate', endDate);
          } else {
            qs.set('startDate', startDate);
            qs.set('endDate', endDate);
          }
        } else if (startDate) {
          qs.set('date', startDate);
          qs.set('exactDate', 'true');
        }
        if (mineOnly) qs.set('mine', 'true');
        else addIndividualFilters(qs, selectedIndividuals);
        if (department) qs.set('department', department);

        const res = await fetch(`/api/checklist?${qs.toString()}`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || 'Failed to load checklist');
        const nextCursor = String(data.meta?.nextCursor || '');
        if (!nextCursor) break;
        knownCursors.push(nextCursor);
        cursor = nextCursor;
        if (guard >= 500) capped = true;
      }
      setPageCursors(knownCursors);
      await loadRows(category, startDate, endDate, false, selectedIndividuals, mineOnly, department, knownCursors.length, knownCursors[knownCursors.length - 1], false);
      if (capped) toast.error('There are more pages than could be scanned - showing the furthest one found');
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to jump to the last page');
    } finally {
      setJumpingToLast(false);
    }
  }

  function buildPdfScopeLabel() {
    const dateLabel = startDate && endDate && startDate !== endDate
      ? `${formatDate(startDate)} - ${formatDate(endDate)}`
      : formatDate(startDate || endDate || indiaTodayKey());
    const whoLabel = mineOnly
      ? 'My Tasks'
      : selectedIndividuals.length > 0
        ? selectedIndividuals.join(', ')
        : 'All';
    return `${category} - ${whoLabel} - ${dateLabel}`;
  }

  // Downloads every matching occurrence for the current filters, not just the
  // page currently on screen - loops the server's cursor until it runs out.
  async function handleDownloadPdf() {
    setDownloadingPdf(true);
    try {
      const allRows: ChecklistRow[] = [];
      let cursor = '';
      let guard = 0;
      while (guard++ < 50) {
        const qs = new URLSearchParams({ category, limit: '300' });
        if (cursor) qs.set('cursor', cursor);
        if (startDate && endDate) {
          if (startDate === endDate) {
            qs.set('date', startDate);
            qs.set('exactDate', 'true');
            qs.set('startDate', startDate);
            qs.set('endDate', endDate);
          } else {
            qs.set('startDate', startDate);
            qs.set('endDate', endDate);
          }
        } else if (startDate) {
          qs.set('date', startDate);
          qs.set('exactDate', 'true');
        }
        if (mineOnly) qs.set('mine', 'true');
        else addIndividualFilters(qs, selectedIndividuals);
        if (department) qs.set('department', department);

        const res = await fetch(`/api/checklist?${qs.toString()}`);
        const data = await res.json();
        if (!data.success) throw new Error(data.error || 'Failed to load checklist for export');
        const pageRows = Array.isArray(data.data) ? (data.data as ChecklistRow[]) : [];
        allRows.push(...pageRows);
        const nextCursor = String(data.meta?.nextCursor || '');
        if (!nextCursor || pageRows.length === 0) break;
        cursor = nextCursor;
      }

      const deduped = Array.from(new Map(allRows.map(row => [row.id, row])).values());
      if (deduped.length === 0) {
        toast.error('No checklist tasks found for the selected filters');
        return;
      }

      const scopeLabel = buildPdfScopeLabel();
      const pdfBytes = await buildChecklistOccurrencesPdf({
        scopeLabel,
        department: department || undefined,
        rows: deduped,
      });

      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeScope = scopeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      a.href = url;
      a.download = `checklist-${safeScope}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded PDF with ${deduped.length} checklist task${deduped.length === 1 ? '' : 's'}`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to generate PDF');
    } finally {
      setDownloadingPdf(false);
    }
  }

  async function tick(row: ChecklistRow) {
    if (row.dead) return;
    const rowDate = (row.dueDate || row.periodKey || '').slice(0, 10);
    const today = indiaTodayKey();
    if (rowDate && rowDate > today) {
      toast.error('Cannot complete future checklist tasks before their scheduled date');
      return;
    }
    const action = 'complete';
    const nextStatus = 'Completed' as const;
    const isOnTime = isAdmin || Boolean(rowDate && indiaDayOffset(rowDate, today) <= 1);

    // Optimistic UI update for 0ms instant feedback
    const prevRows = rows;
    const updatedRows = (list: ChecklistRow[]) => list.map(item => item.id === row.id
      ? { ...item, completed: true, completedAt: item.completedAt || new Date().toISOString(), isOnTime, status: nextStatus, canComplete: false, canUncomplete: true }
      : item);

    setRows(updatedRows);
    updateCacheRows(updatedRows, row.category);
    setTicking(row.id);

    try {
      const res = await fetch('/api/checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: row.taskId,
          title: row.description,
          description: row.description,
          department: row.department,
          assignedTo: row.userId,
          assignedToName: row.userName,
          category: row.category,
          periodKey: row.periodKey,
          action,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      const serverStatus = (data.data.status === 'Verified' ? 'Completed' : data.data.status) || nextStatus;
      const serverUpdated = (list: ChecklistRow[]) => list.map(item => item.id === row.id
        ? { ...item, completed: true, completedAt: data.data.completedAt, isOnTime: data.data.isOnTime === true, status: serverStatus, canComplete: false, canUncomplete: true }
        : item);
      setRows(serverUpdated);
      updateCacheRows(serverUpdated, row.category);
      window.dispatchEvent(new CustomEvent('task-status-updated', { detail: { taskId: row.taskId, status: serverStatus, category: row.category } }));
      window.dispatchEvent(new CustomEvent('task-score-updated', { detail: { taskId: row.taskId, status: serverStatus, category: row.category } }));
      toast.success('Checklist task marked complete');
    } catch (err: any) {
      setRows(prevRows); // Rollback on failure
      updateCacheRows(() => prevRows, row.category);
      toast.error(err.message ?? 'Failed to complete checklist task');
    } finally {
      setTicking(null);
    }
  }

  // Complete selected, eligible occurrences through one server request and refresh the loaded-page cache.
  async function handleBatchComplete() {
    const selectedRows = visibleRows.filter(row => selectedRowIds.has(row.id));
    const today = indiaTodayKey();
    const eligibleRows = selectedRows.filter(canBatchComplete);
    if (!eligibleRows.length) {
      toast.error('No selected checklist tasks can be completed');
      return;
    }
    setIsCompleting(true);
    const completedByKey = new Map<string, any>();
    const updateCompleted = (list: ChecklistRow[]) => list.map(row => {
      const result = completedByKey.get(`${row.taskId}:${row.periodKey}`);
      return result ? { ...row, completed: true, status: 'Completed' as const, completedAt: result.completedAt,
        isOnTime: result.isOnTime, canComplete: false, canUncomplete: true } : row;
    });
    try {
      for (let offset = 0; offset < eligibleRows.length; offset += 25) {
        const chunk = eligibleRows.slice(offset, offset + 25);
        const res = await fetch('/api/checklist/batch-complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: chunk.map(row => ({ templateId: row.taskId, periodKey: row.periodKey })) }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to complete selected checklist tasks');
        for (const item of data.data?.completed || []) completedByKey.set(`${item.templateId}:${item.periodKey}`, item);
      }
      setRows(updateCompleted);
      setPageRows(updateCompleted);
      updateCacheRows(updateCompleted, category);
      setSelectedRowIds(new Set());
      window.dispatchEvent(new CustomEvent('task-status-updated', { detail: { category, status: 'Completed', count: completedByKey.size } }));
      if (completedByKey.size > 0) window.dispatchEvent(new CustomEvent('task-score-updated', { detail: { category, status: 'Completed', count: completedByKey.size } }));
      toast.success(`${completedByKey.size} checklist task(s) marked complete`);
    } catch (err: any) {
      if (completedByKey.size > 0) {
        setRows(updateCompleted);
        setPageRows(updateCompleted);
        updateCacheRows(updateCompleted, category);
        setSelectedRowIds(previous => new Set(Array.from(previous).filter(id => !eligibleRows.some(row => row.id === id && completedByKey.has(`${row.taskId}:${row.periodKey}`)))));
        window.dispatchEvent(new CustomEvent('task-score-updated', { detail: { category, status: 'Completed', count: completedByKey.size } }));
      }
      toast.error(err.message ?? 'Failed to complete selected checklist tasks');
    } finally {
      setIsCompleting(false);
    }
  }

  async function uncomplete(row: ChecklistRow) {
    const prevRows = rows;
    const updatedRows = (list: ChecklistRow[]) => list.map(item => item.id === row.id
      ? {
        ...item,
        completed: false,
        completedAt: null,
        status: 'Pending' as const,
        canComplete: true,
        canUncomplete: false,
      }
      : item);

    setRows(updatedRows);
    updateCacheRows(updatedRows, row.category);
    setTicking(row.id);

    try {
      const res = await fetch('/api/checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: row.taskId,
          title: row.description,
          description: row.description,
          department: row.department,
          assignedTo: row.userId,
          assignedToName: row.userName,
          category: row.category,
          periodKey: row.periodKey,
          action: 'uncomplete',
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      window.dispatchEvent(new CustomEvent('task-status-updated', { detail: { taskId: row.taskId, status: 'Pending', category: row.category } }));
      window.dispatchEvent(new CustomEvent('task-score-updated', { detail: { taskId: row.taskId, status: 'Pending', category: row.category } }));
      toast.success('Marked as not completed');
    } catch (err: any) {
      setRows(prevRows);
      updateCacheRows(() => prevRows, row.category);
      toast.error(err.message ?? 'Failed to undo completion');
    } finally {
      setTicking(null);
    }
  }

  async function submitAction(row: ChecklistRow, action: 'remark' = 'remark') {
    if (!remark.trim()) {
      toast.error('Add a remark first');
      return;
    }
    setTicking(row.id);
    try {
      const res = await fetch('/api/checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: row.taskId,
          title: row.description,
          description: row.description,
          department: row.department,
          assignedTo: row.userId,
          assignedToName: row.userName,
          category: row.category,
          periodKey: row.periodKey,
          action,
          remark,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      const updated = (list: ChecklistRow[]) => list.map(item => item.id === row.id ? {
        ...item,
        remark: data.data.remark,
        remarkBy: data.data.remarkBy,
        remarkAt: data.data.remarkAt,
        status: item.completed ? ('Completed' as const) : ('Pending' as const),
      } : item);
      setRows(updated);
      updateCacheRows(updated, row.category);
      setRemark('');
      setActiveRemarkRow(null);
      toast.success('Remark added');
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to update checklist task');
    } finally {
      setTicking(null);
    }
  }

  async function handleBatchDelete(mode: 'day' | 'whole') {
    const selectedRows = visibleRows.filter(r => selectedRowIds.has(r.id));
    if (selectedRows.length === 0) return;
    // Checkboxes stay selectable on completed/verified rows (so admin can bulk-delete a mix
    // of pending and done rows in one pass), but "delete day" must never destroy a completed
    // occurrence's record - only the still-pending rows in the selection are actually deleted.
    const deletableRows = mode === 'day'
      ? selectedRows.filter(r => !r.completed && r.status !== 'Verified')
      : selectedRows;
    const skippedCompleted = selectedRows.length - deletableRows.length;
    if (deletableRows.length === 0) {
      toast.error('All selected tasks are already completed - nothing to delete.');
      return;
    }
    const ids = deletableRows.map(r => r.id);
    const templateIds = Array.from(new Set(deletableRows.map(r => r.taskId)));
    const earliestSelectedDate = deletableRows
      .map(row => (row.dueDate || row.periodKey).slice(0, 10))
      .filter(Boolean)
      .sort()[0];
    const deleteFrom = [startDate, earliestSelectedDate].filter(Boolean).sort()[0];

    setIsDeleting(true);
    try {
      const res = await fetch('/api/checklist/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          ids,
          templateIds,
          startDate: mode === 'whole' ? deleteFrom : undefined,
          remark: batchDeleteRemark.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      if (data.data?.mode !== mode || (mode === 'whole' &&
        (data.data?.deleted !== templateIds.length || !Number.isInteger(data.data?.deletedPeriods)))) {
        throw new Error('The server did not delete every selected recurring task. Refresh and try again.');
      }

      if (mode === 'day') {
        const idSet = new Set(ids);
        setRows(prev => prev.filter(r => !idSet.has(r.id)));
        for (const key of Object.keys(categoryCache.current)) {
          categoryCache.current[key].rows = categoryCache.current[key].rows.filter(r => !idSet.has(r.id));
        }
        toast.success(`Deleted ${data.data.deleted} occurrence(s)${skippedCompleted ? ` - skipped ${skippedCompleted} already completed` : ''}. Restore them from Deleted Tasks.`);
      } else {
        const templateSet = new Set(templateIds);
        const keepRow = (r: ChecklistRow) => !templateSet.has(r.taskId) ||
          r.completed || r.status === 'Verified' || (r.dueDate || r.periodKey).slice(0, 10) < deleteFrom;
        setRows(prev => prev.filter(keepRow));
        for (const key of Object.keys(categoryCache.current)) {
          categoryCache.current[key].rows = categoryCache.current[key].rows.filter(keepRow);
        }
        toast.success(`Deleted ${templateIds.length} recurring task(s) and ${data.data.deletedPeriods} occurrence(s)`);
      }

      for (const key of Object.keys(moduleChecklistCache)) delete moduleChecklistCache[key];
      categoryCache.current = moduleChecklistCache;
      fetchedChecklistKeys.current.clear();
      searchedKeys.current.clear();
      requestKey.current = '';
      setSelectedRowIds(new Set());
      setBatchDeleteModalOpen(false);
      setBatchDeleteMode(null);
      setBatchDeleteRemark('');
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to delete task(s)');
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleShiftTask() {
    if (!shiftTarget || !shiftTargetUid) return;
    setIsShifting(true);
    try {
      const templateId = shiftTarget.taskId;
      const targetUser = allUsers.find(u => u.uid === shiftTargetUid);
      const res = await fetch(`/api/recurring/templates/${encodeURIComponent(templateId)}/shift`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUid: shiftTargetUid }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);

      const newName = targetUser?.name || shiftTargetUid;
      const newDept = targetUser?.department || shiftTarget.department;

      const today = indiaTodayKey();
      setRows(prev => prev.map(r => {
        if (r.taskId === templateId && !r.completed && r.periodKey >= today) {
          return { ...r, userId: shiftTargetUid, userName: newName, department: newDept };
        }
        return r;
      }));

      for (const key of Object.keys(categoryCache.current)) {
        categoryCache.current[key].rows = categoryCache.current[key].rows.map(r => {
          if (r.taskId === templateId && !r.completed && r.periodKey >= today) {
            return { ...r, userId: shiftTargetUid, userName: newName, department: newDept };
          }
          return r;
        });
      }

      toast.success(`Task shifted to ${newName}`);
      setShiftTarget(null);
      setShiftTargetUid('');
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to shift recurring task');
    } finally {
      setIsShifting(false);
    }
  }

  useEffect(() => {
    void loadRows(category, startDate, endDate, false, selectedIndividuals, mineOnly, department);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, startDate, endDate, selectedIndividuals, mineOnly, department]);

  useEffect(() => {
    const handleGlobalRefresh = (e: any) => {
      const scope = e?.detail?.scope;
      if (!scope || scope === 'checklist' || scope === 'all') {
        categoryCache.current = {};
        searchedKeys.current.clear();
        void loadRows(category, startDate, endDate, true, selectedIndividuals, mineOnly, department);
      }
    };
    window.addEventListener('app-global-refresh', handleGlobalRefresh);
    return () => window.removeEventListener('app-global-refresh', handleGlobalRefresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, startDate, endDate, selectedIndividuals, mineOnly, department]);


  useEffect(() => {
    const query = search.trim();
    const exactSelectedTaskLoaded = targetTaskId
      ? visibleRows.some(row => row.taskId.toLowerCase() === targetTaskId.toLowerCase())
      : false;
    if (loading || query.length < 2 || (targetTaskId
      ? exactSelectedTaskLoaded : visibleRows.length > 0)) {
      setSearching(false);
      return;
    }
    const activeRequestKey = requestKey.current;
    const lookupKey = `${activeRequestKey}:${query.toLowerCase()}`;
    if (searchedKeys.current.has(lookupKey)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      searchedKeys.current.add(lookupKey);
      setSearching(true);
      try {
        const qs = new URLSearchParams({ category, search: query });
        if (startDate && endDate) {
          if (startDate === endDate) {
            qs.set('date', startDate);
            qs.set('exactDate', 'true');
            qs.set('startDate', startDate);
            qs.set('endDate', endDate);
          } else {
            qs.set('startDate', startDate);
            qs.set('endDate', endDate);
          }
        } else if (startDate) {
          qs.set('date', startDate);
          qs.set('exactDate', 'true');
        }
        if (mineOnly) {
          qs.set('mine', 'true');
        } else addIndividualFilters(qs, selectedIndividuals);
        if (department) qs.set('department', department);
        const res = await fetch(`/api/checklist?${qs}`, { signal: controller.signal });
        const data = await res.json();
        if (!data.success) throw new Error(data.error);
        if (controller.signal.aborted) return;
        if (requestKey.current !== activeRequestKey) return;
        setRows(current => {
          const byId = new Map(current.map(row => [row.id, row]));
          let changed = false;
          for (const row of (data.data || [])) {
            if (!byId.has(row.id)) {
              byId.set(row.id, row);
              changed = true;
            }
          }
          if (changed) {
            const merged = Array.from(byId.values());
            if (categoryCache.current[activeRequestKey]) {
              categoryCache.current[activeRequestKey].rows = merged;
            } else {
              categoryCache.current[activeRequestKey] = {
                rows: merged,
                elevated,
                isAdmin,
                currentUserName,
                currentUserId,
                nextCursor: null,
              };
            }
            return merged;
          }
          return current;
        });
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          searchedKeys.current.delete(lookupKey);
          toast.error(err.message ?? 'Checklist search failed');
        } else searchedKeys.current.delete(lookupKey);
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, category, startDate, endDate, loading, visibleRows, targetTaskId, mineOnly, selectedIndividuals, department, allUsers]);

  const selectedRowsForDelete = useMemo(() => {
    return rows.filter(r => selectedRowIds.has(r.id));
  }, [rows, selectedRowIds]);

  const uniqueTemplatesForDelete = useMemo(() => {
    return Array.from(new Set(selectedRowsForDelete.map(r => r.taskId)));
  }, [selectedRowsForDelete]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Checklist</h1>
          <p className="mt-0.5 text-sm text-gray-500">
            {elevated
              ? 'Team view of recurring tasks. Use Show my tasks to filter and complete your own.'
              : 'Tick recurring tasks for the current period'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {elevated && (
            <button
              type="button"
              onClick={() => {
                const next = !mineOnly;
                setMineOnly(next);
                if (next) setSelectedIndividuals([]);
                setSelectedRowIds(new Set());
                void loadRows(category, startDate, endDate, false, [], next, department);
              }}
              className={cn('btn-secondary py-2 flex items-center gap-1.5', mineOnly && 'bg-brand-50 text-brand-700 border-brand-200')}
            >
              <span>{mineOnly ? 'Showing my tasks' : 'Show my tasks'}</span>
            </button>
          )}
          <select
            value={category}
            onChange={e => {
              const nextCat = e.target.value as ChecklistCategory;
              setCategory(nextCat);
              setSelectedRowIds(new Set());
              void loadRows(nextCat, startDate, endDate, false, selectedIndividuals, mineOnly, department);
            }}
            className="input w-auto py-2 text-sm"
          >
            {CATEGORY_OPTIONS.map(option => (
              <option key={option} value={option}>{option} Tasks</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void loadRows(category, startDate, endDate, true, selectedIndividuals, mineOnly, department)}
            className="btn-secondary py-2 px-3 text-sm flex items-center gap-1"
            title="Refresh from server"
          >
            <RotateCcw size={14} className={cn(loading && 'animate-spin')} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => void handleDownloadPdf()}
            className="btn-secondary py-2 px-3 text-sm flex items-center gap-1 disabled:opacity-60"
            title="Download a PDF of every matching task for the selected dates, not just the current page"
          >
            {downloadingPdf ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
            <span className="hidden sm:inline">{downloadingPdf ? 'Preparing...' : 'Download PDF'}</span>
          </button>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="space-y-3">
        <div className="relative">
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Search checklist (task ID, description, name, department, remarks)..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="input w-full py-2 pl-9 pr-9 text-sm"
          />
          {search && (
            <button
              type="button"
              onClick={() => { setSearch(''); setSelectedRowIds(new Set()); selectedTaskFocused.current = false; }}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-gray-400 hover:text-gray-600 focus:outline-none"
              title="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className={cn('grid gap-3', elevated ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2')}>
          {elevated && (
            <label className="space-y-1">
              <div className="flex h-4 items-center">
                <span className="text-xs font-medium text-gray-500">Department</span>
              </div>
              <select
                value={department}
                onChange={event => {
                  const nextDept = event.target.value;
                  setDepartment(nextDept);
                  setSelectedRowIds(new Set());
                  void loadRows(category, startDate, endDate, false, selectedIndividuals, mineOnly, nextDept);
                }}
                className="input w-full py-2 text-sm"
                disabled={loading || departments.length === 0}
              >
                <option value="">All departments</option>
                {departments.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
          )}

          <label className="space-y-1">
            <div className="flex h-4 items-center">
              <span className="text-xs font-medium text-gray-500">From Date</span>
            </div>
            <input
              type="date"
              value={startDate}
              onChange={event => {
                const nextDate = event.target.value;
                setStartDate(nextDate);
                setEndDate(nextDate); // Apply to second date as well
                setSelectedRowIds(new Set());
                void loadRows(category, nextDate, nextDate, false, selectedIndividuals, mineOnly, department);
              }}
              className="input w-full py-2 text-sm"
            />
          </label>

          <label className="space-y-1">
            <div className="flex h-4 items-center justify-between">
              <span className="text-xs font-medium text-gray-500">To Date</span>
              {(startDate !== indiaTodayKey() || endDate !== indiaTodayKey()) && (
                <button
                  type="button"
                  onClick={() => {
                    const today = indiaTodayKey();
                    setStartDate(today);
                    setEndDate(today);
                    setSelectedRowIds(new Set());
                    void loadRows(category, today, today, false, selectedIndividuals, mineOnly, department);
                  }}
                  className="text-[11px] leading-none text-brand-600 hover:text-brand-700 font-medium"
                >
                  Reset Today
                </button>
              )}
            </div>
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={event => {
                const nextDate = event.target.value;
                setEndDate(nextDate);
                setSelectedRowIds(new Set());
                void loadRows(category, startDate, nextDate, false, selectedIndividuals, mineOnly, department);
              }}
              className="input w-full py-2 text-sm"
            />
          </label>

          {elevated && (
            <div className="relative space-y-1">
              <div className="flex h-4 items-center">
                <span className="text-xs font-medium text-gray-500">Individuals</span>
              </div>
              <button
                type="button"
                onClick={() => setIndividualDropdownOpen(prev => !prev)}
                className="input flex w-full items-center justify-between py-2 text-sm text-left bg-white"
                disabled={loading || individuals.length === 0}
              >
                <span className="truncate">
                  {selectedIndividuals.length === 0
                    ? 'All individuals'
                    : selectedIndividuals.length === 1
                      ? selectedIndividuals[0]
                      : `${selectedIndividuals.length} individuals selected`}
                </span>
                <ChevronDown size={14} className="text-gray-400 shrink-0 ml-1" />
              </button>

              {individualDropdownOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setIndividualDropdownOpen(false)}
                  />
                  <div className="absolute left-0 right-0 top-full mt-1 z-40 rounded-md border border-gray-200 bg-white p-2 shadow-lg">
                    <div className="flex items-center justify-between border-b border-gray-100 pb-2 mb-2 px-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedIndividuals([...individuals]);
                          setMineOnly(false);
                          setSelectedRowIds(new Set());
                          void loadRows(category, startDate, endDate, false, [...individuals], false, department);
                        }}
                        className="text-xs font-semibold text-brand-600 hover:text-brand-700"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedIndividuals([]);
                          setSelectedRowIds(new Set());
                          void loadRows(category, startDate, endDate, false, [], false, department);
                        }}
                        className="text-xs font-medium text-gray-500 hover:text-gray-700"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="mb-2">
                      <input
                        type="text"
                        value={individualSearch}
                        onChange={e => setIndividualSearch(e.target.value)}
                        placeholder="Search individual..."
                        className="input w-full py-1 text-xs"
                        autoFocus
                      />
                    </div>

                    <div className="max-h-48 overflow-y-auto space-y-1">
                      {individuals
                        .filter(name => !individualSearch.trim() || name.toLowerCase().includes(individualSearch.toLowerCase()))
                        .map(name => {
                          const isChecked = selectedIndividuals.includes(name);
                          return (
                            <label
                              key={name}
                              className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-gray-50 text-xs text-gray-700 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {
                                  let next: string[];
                                  if (isChecked) {
                                    next = selectedIndividuals.filter(n => n !== name);
                                  } else {
                                    next = [...selectedIndividuals, name];
                                  }
                                  setSelectedIndividuals(next);
                                  setMineOnly(false);
                                  setSelectedRowIds(new Set());
                                  void loadRows(category, startDate, endDate, false, next, false, department);
                                }}
                                className="h-3.5 w-3.5 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                              />
                              <span className="truncate">{name}</span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <div className="card border-0 bg-brand-50 p-4">
          <p className="text-2xl font-bold text-brand-700">{completedCount}</p>
          <p className="text-xs font-medium text-brand-700">Completed in loaded tasks</p>
        </div>
        <div className="card border-0 bg-gray-50 p-4">
          <p className="text-2xl font-bold text-gray-800">{visibleRows.length}</p>
          <p className="text-xs font-medium text-gray-500">Loaded recurring tasks</p>
        </div>
        <div className="card border-0 bg-white p-4">
          <p className="text-2xl font-bold text-gray-800">{visibleRows.length ? Math.round((completedCount / visibleRows.length) * 100) : 0}%</p>
          <p className="text-xs font-medium text-gray-500">Loaded task progress</p>
        </div>
      </div>

      <div className="card overflow-hidden">
        {loading && (
          <div className="flex items-center justify-center gap-2 px-4 py-12 text-sm text-gray-400">
            <Loader2 size={16} className="animate-spin" />
            Loading checklist...
          </div>
        )}

        {!loading && visibleRows.length === 0 && (
          <div className="px-4 py-12 text-center text-sm text-gray-400">
            {searching ? (
              <div className="flex items-center justify-center gap-2">
                <Loader2 size={16} className="animate-spin text-brand-600" />
                <span>Searching checklist on server...</span>
              </div>
            ) : fetchingUserRows ? (
              <div className="flex items-center justify-center gap-2">
                <Loader2 size={16} className="animate-spin text-brand-600" />
                <span>{mineOnly ? 'Loading your checklist tasks...' : selectedIndividuals.length ? `Loading checklist tasks for ${selectedIndividuals.join(', ')}...` : 'Loading checklist tasks...'}</span>
              </div>
            ) : targetTaskId
              ? 'This recurring task is not scheduled for the selected date.'
              : mineOnly
                ? `You have no ${category.toLowerCase()} checklist tasks scheduled${startDate ? ' for this date' : ''}.`
                : selectedIndividuals.length
                  ? `No ${category.toLowerCase()} checklist tasks found for ${selectedIndividuals.join(', ')}${startDate ? ' on this date' : ''}.`
                  : `No ${category.toLowerCase()} checklist tasks match these filters.`}
          </div>
        )}

        {!loading && visibleRows.length > 0 && (
          <div>
            {(pageCursors.length > 1 || hasMoreAfterCurrentPage) && !search.trim() && (() => {
              // Cursor pagination only has cursors for pages visited so far, so buttons can
              // only jump directly to those. totalPages comes from one cheap COUNT(*) done on
              // this filter's first load, and is used just for the accurate "Page X of Y" label
              // and to know exactly when Next/Last have reached the real end.
              const total = pageCursors.length;
              const displayTotal = totalPages ?? total;
              const navDisabled = loading || isCompleting || isDeleting || Boolean(ticking) || jumpingToLast;
              const atLastKnownPage = totalPages !== null ? pageNumber === totalPages : (pageNumber === total && !hasMoreAfterCurrentPage);
              const pageWindow: (number | 'ellipsis')[] = (() => {
                if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
                const keep = Array.from(new Set<number>([1, total, pageNumber, pageNumber - 1, pageNumber + 1]));
                const sorted = keep.filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
                const out: (number | 'ellipsis')[] = [];
                let prev = 0;
                for (const p of sorted) {
                  if (prev && p - prev > 1) out.push('ellipsis');
                  out.push(p);
                  prev = p;
                }
                return out;
              })();
              return (
                <nav aria-label="Checklist pages" className="flex flex-wrap items-center justify-center gap-2 border-b border-gray-100 px-4 py-3">
                  <button type="button" aria-label="First page" title="First page"
                    disabled={navDisabled || pageNumber === 1}
                    onClick={() => goToPage(1)}
                    className="btn-secondary min-w-9 py-2 px-2 disabled:opacity-40">
                    <ChevronsLeft size={15} />
                  </button>
                  <button type="button" aria-label="Previous page" title="Previous page"
                    disabled={navDisabled || pageNumber === 1}
                    onClick={() => goToPage(pageNumber - 1)}
                    className="btn-secondary min-w-9 py-2 px-2 disabled:opacity-40">
                    <ChevronLeft size={15} />
                  </button>
                  {pageWindow.map((entry, i) => entry === 'ellipsis' ? (
                    <span key={`e-${i}`} className="px-1 text-xs text-gray-400">…</span>
                  ) : (
                    <button key={entry} type="button" aria-label={`Page ${entry}`}
                      aria-current={pageNumber === entry ? 'page' : undefined}
                      disabled={navDisabled || pageNumber === entry}
                      onClick={() => goToPage(entry)}
                      className={cn('btn-secondary min-w-9 py-2', pageNumber === entry && 'border-brand-600 font-bold text-brand-700')}>
                      {entry}
                    </button>
                  ))}
                  <button type="button" aria-label="Next page" title="Next page"
                    disabled={navDisabled || atLastKnownPage}
                    onClick={() => goToPage(pageNumber + 1)}
                    className="btn-secondary min-w-9 py-2 px-2 disabled:opacity-40">
                    <ChevronRight size={15} />
                  </button>
                  <button type="button" aria-label="Last page" title="Last page"
                    disabled={navDisabled || atLastKnownPage}
                    onClick={() => void goToLastPage()}
                    className="btn-secondary min-w-9 py-2 px-2 disabled:opacity-40">
                    {jumpingToLast ? <Loader2 size={15} className="animate-spin" /> : <ChevronsRight size={15} />}
                  </button>
                  <span className="ml-2 text-xs text-gray-500">
                    Page {pageNumber} of {displayTotal}{totalPages === null && hasMoreAfterCurrentPage && pageNumber === total ? '+' : ''}
                  </span>
                </nav>
              );
            })()}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-gray-50/90 px-5 py-2.5 text-xs text-gray-600">
                <label className="flex items-center gap-2 font-medium cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={selectablePageRows.length > 0 && selectablePageRows.every(row => selectedRowIds.has(row.id))}
                    ref={el => {
                      if (el) {
                        const selectedOnPage = selectablePageRows.filter(row => selectedRowIds.has(row.id)).length;
                        el.indeterminate = selectedOnPage > 0 && selectedOnPage < selectablePageRows.length;
                      }
                    }}
                    onChange={() => {
                      const allPageSelected = selectablePageRows.length > 0 && selectablePageRows.every(row => selectedRowIds.has(row.id));
                      setSelectedRowIds(prev => {
                        const next = new Set(prev);
                        for (const row of selectablePageRows) {
                          if (allPageSelected) next.delete(row.id);
                          else next.add(row.id);
                        }
                        return next;
                      });
                    }}
                    className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                  />
                  <span>Select page ({selectablePageRows.length})</span>
                </label>

                {selectedVisibleCount > 0 && (
                  <div className="flex items-center gap-3">
                    <span className="font-semibold text-gray-800">
                      {selectedVisibleCount} selected
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleBatchComplete()}
                      disabled={isCompleting}
                      className="inline-flex items-center gap-1.5 rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-green-700 disabled:opacity-60 transition cursor-pointer"
                    >
                      {isCompleting ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                      {isCompleting ? 'Completing…' : 'Mark Complete'}
                    </button>
                    {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setBatchDeleteMode(null);
                        setBatchDeleteModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-red-700 transition cursor-pointer"
                    >
                      <Trash2 size={13} />
                      Delete selected ({selectedVisibleCount})
                    </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedRowIds(new Set())}
                      className="text-xs text-gray-500 hover:text-gray-700 underline cursor-pointer"
                    >
                      Clear selection
                    </button>
                  </div>
                )}
            </div>
            <div className="divide-y divide-gray-50">
            {visibleRows.map(row => (
              <ChecklistRowItem
                key={row.id}
                row={row}
                isAdmin={isAdmin}
                isTargetRow={Boolean(targetTaskId && row.taskId.toLowerCase() === targetTaskId.toLowerCase())}
                targetRowRef={selectedTaskRow}
                isSelectable={canSelectRow(row)}
                isSelected={selectedRowIds.has(row.id)}
                onToggleSelect={toggleRowSelection}
                isTicking={ticking === row.id}
                onTick={stableTick}
                onUncomplete={stableUncomplete}
                isRemarkOpen={activeRemarkRow === row.id}
                remarkValue={activeRemarkRow === row.id ? remark : ''}
                onRemarkChange={setRemark}
                onToggleRemark={toggleRemarkRow}
                onSubmitRemark={stableSubmitRemark}
                isMenuOpen={openMenuRowId === row.id}
                menuPos={openMenuRowId === row.id ? openMenuPos : null}
                onToggleMenu={stableToggleRowMenu}
                onCloseMenu={closeRowMenu}
                onEditDescription={openEditDescription}
                onShiftTask={openShiftTask}
              />
            ))}
          </div>
          </div>
        )}
      </div>

      {isAdmin && editDescTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-900">Edit Checklist Task Description</h2>
                <p className="mt-1 text-xs text-gray-500">
                  {editDescTarget.taskId} · {editDescTarget.category} · {editDescTarget.userName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditDescTarget(null)}
                disabled={isSavingDesc}
                className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <label className="label">Task Description</label>
            <textarea
              value={editDescValue}
              onChange={e => setEditDescValue(e.target.value)}
              rows={4}
              maxLength={2000}
              placeholder="Enter task description..."
              className="input resize-y"
              disabled={isSavingDesc}
            />
            <p className="mt-1.5 text-[11px] text-gray-400">
              Updates the recurring task template and all pending/upcoming occurrences. Completed history stays unchanged.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditDescTarget(null)}
                disabled={isSavingDesc}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingDesc || !editDescValue.trim()}
                onClick={async () => {
                  const trimmed = editDescValue.trim();
                  if (!trimmed) return;
                  setIsSavingDesc(true);
                  try {
                    const firstLine = trimmed.split('\n')[0].trim().slice(0, 180) || trimmed.slice(0, 180);
                    const res = await fetch(`/api/recurring/templates/${encodeURIComponent(editDescTarget.taskId)}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ title: firstLine, description: trimmed }),
                    });
                    const data = await res.json();
                    if (!res.ok || !data.success) throw new Error(data.error || 'Failed to update task description');
                    for (const key of Object.keys(moduleChecklistCache)) delete moduleChecklistCache[key];
                    setRows(prev => prev.map(r => (
                      r.taskId === editDescTarget.taskId && !r.completed && r.status !== 'Verified' && !r.dead
                        ? { ...r, title: firstLine, description: trimmed }
                        : r
                    )));
                    toast.success('Checklist task description updated');
                    setEditDescTarget(null);
                  } catch (err: any) {
                    toast.error(err.message || 'Failed to update task description');
                  } finally {
                    setIsSavingDesc(false);
                  }
                }}
                className="btn-primary"
              >
                {isSavingDesc ? <Loader2 size={14} className="animate-spin" /> : null}
                Save Description
              </button>
            </div>
          </div>
        </div>
      )}

      {isAdmin && shiftTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-900">Shift Recurring Task</h2>
                <p className="mt-1 text-sm text-gray-500 line-clamp-2">{shiftTarget.description}</p>
                <p className="mt-1 text-xs text-gray-400">
                  {shiftTarget.category} · Current assignee: <span className="font-medium text-gray-700">{shiftTarget.userName}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShiftTarget(null);
                  setShiftTargetUid('');
                }}
                className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Choose user to shift to:
                </label>
                <select
                  value={shiftTargetUid}
                  onChange={e => setShiftTargetUid(e.target.value)}
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                >
                  <option value="">Select a user...</option>
                  {allUsers
                    .filter(u => u.uid !== shiftTarget.userId)
                    .map(u => (
                      <option key={u.uid} value={u.uid}>
                        {u.name} {u.department ? `(${u.department})` : ''}
                      </option>
                    ))}
                </select>
              </div>

              <div className="rounded-md border border-blue-100 bg-blue-50/70 p-3 text-xs text-blue-800 space-y-1">
                <p className="font-medium">What will change:</p>
                <p>• Today&apos;s uncompleted task and upcoming dates will be assigned to the new user.</p>
                <p>• Next month&apos;s recurring rows will be appended for the new user automatically.</p>
                <p>• Past completed history stays credited to {shiftTarget.userName}.</p>
              </div>

              <div className="flex gap-2 justify-end pt-2">
                <button
                  type="button"
                  disabled={isShifting}
                  onClick={() => {
                    setShiftTarget(null);
                    setShiftTargetUid('');
                  }}
                  className="btn-secondary px-4 py-2"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!shiftTargetUid || isShifting}
                  onClick={handleShiftTask}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                >
                  {isShifting ? <Loader2 size={15} className="animate-spin" /> : null}
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {isAdmin && batchDeleteModalOpen && selectedRowsForDelete.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-900">
                  {batchDeleteMode ? 'Confirm deletion' : `Delete ${selectedRowsForDelete.length === 1 ? 'checklist task' : `${selectedRowsForDelete.length} checklist tasks`}`}
                </h2>
                {selectedRowsForDelete.length === 1 ? (
                  <>
                    <p className="mt-1 text-sm text-gray-500 line-clamp-2">{selectedRowsForDelete[0].description}</p>
                    <p className="mt-1 text-xs text-gray-400">
                      {selectedRowsForDelete[0].userName} · {selectedRowsForDelete[0].periodKey}
                    </p>
                  </>
                ) : (
                  <p className="mt-1 text-xs text-gray-500">
                    {selectedRowsForDelete.length} occurrences selected across {uniqueTemplatesForDelete.length} recurring template(s)
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setBatchDeleteModalOpen(false);
                  setBatchDeleteMode(null);
                  setBatchDeleteRemark('');
                }}
                className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X size={16} />
              </button>
            </div>

            {!batchDeleteMode ? (
              <div className="space-y-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setBatchDeleteMode('day')}
                  className="flex w-full flex-col items-start gap-0.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-3 text-left hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                >
                  <span className="text-sm font-semibold text-amber-900">
                    {selectedRowsForDelete.length === 1
                      ? (selectedRowsForDelete[0].category === 'Daily' && selectedRowsForDelete[0].periodKey === indiaTodayKey() ? "Delete today's task" : "Delete this occurrence")
                      : `Delete selected day occurrences (${selectedRowsForDelete.length})`}
                  </span>
                  <span className="text-xs text-amber-800">
                    Hides only these selected occurrence(s). Other dates stay. You can undo this later.
                  </span>
                </button>
                {elevated && (
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setBatchDeleteMode('whole')}
                    className="flex w-full flex-col items-start gap-0.5 rounded-md border border-red-200 bg-red-50 px-3 py-3 text-left hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                  >
                    <span className="text-sm font-semibold text-red-800">
                      {uniqueTemplatesForDelete.length === 1 ? 'Delete whole recurring task' : `Delete whole recurring tasks (${uniqueTemplatesForDelete.length})`}
                    </span>
                    <span className="text-xs text-red-700">
                      Removes unfinished occurrences from {startDate || 'the earliest selected date'} onward and stops future recurrence. Completed history and earlier dates stay.
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setBatchDeleteModalOpen(false);
                    setBatchDeleteMode(null);
                    setBatchDeleteRemark('');
                  }}
                  className="btn-secondary w-full py-2 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
                  {batchDeleteMode === 'day'
                    ? `Delete ${selectedRowsForDelete.length} selected occurrence(s)? You can restore them from Deleted Tasks.`
                    : `Stop ${uniqueTemplatesForDelete.length} recurring task(s) and delete unfinished occurrences from ${startDate || selectedRowsForDelete.map(row => (row.dueDate || row.periodKey).slice(0, 10)).sort()[0]} onward? Completed/Verified occurrences and earlier history stay. You can undo this from Deleted Tasks.`}
                </p>
                <div>
                  <label className="label text-gray-700">Reason / Remark (optional)</label>
                  <input
                    type="text"
                    value={batchDeleteRemark}
                    onChange={e => setBatchDeleteRemark(e.target.value)}
                    placeholder="e.g. Staff on leave / absent, Salon weekly off..."
                    className="input text-xs"
                    autoFocus
                  />
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setBatchDeleteMode(null)}
                    className="btn-secondary flex-1 py-2 cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={() => void handleBatchDelete(batchDeleteMode)}
                    className={cn(
                      'flex-1 inline-flex items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-white disabled:opacity-50 cursor-pointer',
                      batchDeleteMode === 'day' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-red-600 hover:bg-red-700'
                    )}
                  >
                    {isDeleting ? <Loader2 size={15} className="animate-spin" /> : null}
                    {batchDeleteMode === 'day'
                      ? `Delete ${selectedRowsForDelete.length} occurrence(s)`
                      : `Delete ${uniqueTemplatesForDelete.length} whole task(s)`}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}


