'use client';

import { useEffect, useState, useMemo, useRef } from 'react';
import { AlertTriangle, ArrowRight, Calendar, Check, Clock3, Loader2, RotateCcw, Search } from 'lucide-react';
import { cn, formatDate, STATUS_COLORS, PRIORITY_DOT, getDueBadge, normalizeBaseStatus } from '@/lib/utils';
import { indiaDateKey, indiaDayOffset, indiaTodayKey } from '@/lib/utils/indiaDate';
import { scheduleByTaskId } from '@/lib/utils/scheduling';
import { namesEqual } from '@/lib/utils/names';
import { toast } from 'sonner';
import TaskModal from './TaskModal';
import { matchesTaskSearch } from '@/lib/utils/taskSearch';
import {
  mergeTasksWithPending,
  takePendingCreatedTask,
} from '@/lib/utils/pendingCreatedTask';
import type { TaskSerialized } from '@/types';
import ServerLimitBanner from './ServerLimitBanner';
import { deduplicateDepartments, matchDepartment } from '@/lib/utils/departments';

interface Props {
  headerTitle?: string;
  headerSubtitle?: string;
  tasks: TaskSerialized[];
  role: 'admin' | 'user';
  currentUid: string;
  currentUserName?: string;
  users?: { uid: string; name: string; department: string; role?: string; isActive?: boolean }[];
  initialCounts?: {
    total: number;
    pending: number;
    inProgress: number;
    delayRequested: number;
    overdue: number;
    completed: number;
    verified: number;
    dead: number;
    active?: number;
  };
  totalCount?: number;
  readLimitReached?: boolean;
}

const STATUS_OPTIONS = ['all', 'In Progress', 'Delay Requested', 'Dead Requested', 'Overdue', 'Dead', 'Completed', 'Verified'];
const CATEGORY_OPTIONS = ['all', 'Daily', 'Weekly', 'Monthly', 'One Time'];
const CATEGORY_LABELS: Record<string, string> = {
  Daily: 'Daily Task',
  Weekly: 'Weekly Task',
  Monthly: 'Monthly Task',
  'One Time': 'One Time Task',
  Delegation: 'One Time Task',
  'one-time': 'One Time Task',
  daily: 'Daily Task',
  weekly: 'Weekly Task',
  monthly: 'Monthly Task',
};
export function normalizeCategory(cat?: string | null): string {
  if (!cat) return 'One Time';
  const c = cat.trim().toLowerCase();
  if (c === 'daily' || c === 'daily task') return 'Daily';
  if (c === 'weekly' || c === 'weekly task') return 'Weekly';
  if (c === 'monthly' || c === 'monthly task') return 'Monthly';
  return 'One Time';
}
const RECURRING_CATEGORIES = new Set(['Daily', 'Weekly', 'Monthly']);
const ACTIVE_STATUSES = new Set(['Pending Accept', 'In Progress', 'Delay Requested', 'Dead Requested', 'Overdue', 'Dead']);
const NEW_ASSIGNMENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const RISK_STYLES = {
  blocked: 'bg-red-600 text-white',
  overdue: 'bg-red-100 text-red-700',
  'at-risk': 'bg-orange-100 text-orange-700',
  tight: 'bg-yellow-100 text-yellow-700',
  'on-track': 'bg-green-100 text-green-700',
  unscheduled: 'bg-gray-100 text-gray-600',
} as const;
const RISK_LABELS = {
  blocked: 'Dead',
  overdue: 'Overdue',
  'at-risk': 'At risk',
  tight: 'Tight',
  'on-track': 'On track',
  unscheduled: 'No dates',
} as const;

function emitTaskUpdated(taskData: any, scoreChanged = false) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('task-status-updated', { detail: taskData }));
    if (scoreChanged) window.dispatchEvent(new CustomEvent('task-score-updated', { detail: taskData }));
    try {
      const bc = new BroadcastChannel('ahl-task-updates');
      bc.postMessage({ type: 'task-updated', task: taskData });
      bc.close();
    } catch {}
  }
}

function parseTime(value: string | null | undefined): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

function getTimeAgo(iso: string) {
  const diffMs = Math.max(0, Date.now() - parseTime(iso));
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export default function TaskListClient({
  headerTitle,
  headerSubtitle,
  tasks,
  role,
  currentUid,
  currentUserName,
  users = [],
  initialCounts,
  totalCount,
  readLimitReached,
}: Props) {
  const [taskItems, setTaskItems] = useState(tasks);
  const [limitHit, setLimitHit] = useState(Boolean(readLimitReached));

  useEffect(() => {
    const handler = (e: any) => {
      if (e?.detail?.readLimitReached) setLimitHit(true);
    };
    window.addEventListener('app-global-refresh', handler);
    return () => window.removeEventListener('app-global-refresh', handler);
  }, []);
  const [mineOnly, setMineOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatus] = useState('all');
  const [priorityFilter, setPriority] = useState('all');
  const [departmentFilter, setDepartment] = useState('all');
  const [userFilter, setUserFilter] = useState('all');
  const [categoryFilter, setCategory] = useState('all');
  const [sortMode, setSortMode] = useState<'recommended' | 'newest'>(role === 'user' ? 'newest' : 'recommended');
  const [selectedTask, setSelected] = useState<TaskSerialized | null>(null);
  // Bulk-complete selection — intentionally NOT reset by filter/search/sort changes,
  // so a selection made before filtering survives switching filters and coming back.
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCompleting, setBulkCompleting] = useState(false);
  const [weekOnly, setWeekOnly] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [randomSeed, setRandomSeed] = useState(0);
  const [isSearchingServer, setIsSearchingServer] = useState(false);
  const [isFetchingFilter, setIsFetchingFilter] = useState(false);
  const [memberPageLoaded, setMemberPageLoaded] = useState(role !== 'user');
  const [memberPageFirstLoaded, setMemberPageFirstLoaded] = useState(role !== 'user');
  const [memberPageLoading, setMemberPageLoading] = useState(false);
  const [memberPageError, setMemberPageError] = useState(false);
  const [memberPageRefresh, setMemberPageRefresh] = useState(0);
  const memberLoadedScope = useRef('');
  const recurringDefinitionView = headerTitle === 'All Tasks';
  // Reset only local filter state; reuse loaded tasks rather than making a fresh database request.
  function resetAllTaskFilters() {
    setSearch('');
    setStatus('all');
    setPriority('all');
    setDepartment('all');
    setUserFilter('all');
    setCategory('all');
    setMineOnly(false);
    setSortMode('recommended');
    setIsFetchingFilter(false);
    setIsSearchingServer(false);
  }
  const fetchedFilterKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    setMounted(true);
    setRandomSeed(Math.floor(Math.random() * 1_000_000_000) + 1);
  }, []);

  // Load every page for the current member or selected admin user without a total-row cap.
  useEffect(() => {
    const targetUid = role === 'user' ? currentUid : role === 'admin' ? userFilter : '';
    const shouldLoad = role === 'user' || (role === 'admin' && userFilter !== 'all');
    if (role === 'admin' && userFilter === 'all') {
      setTaskItems(tasks);
      setMemberPageLoaded(true);
      setMemberPageFirstLoaded(true);
      setMemberPageLoading(false);
      return;
    }
    if (!shouldLoad || !targetUid) return;
    const controller = new AbortController();
    setMemberPageLoaded(false);
    setMemberPageFirstLoaded(false);
    setMemberPageLoading(true);
    setMemberPageError(false);
    setTaskItems([]);

    (async () => {
      try {
        let taskCursor: string | null = null;
        let recurringCursor: string | null = null;
        let taskHasMore = true;
        let recurringHasMore = true;
        let loaded: TaskSerialized[] = [];

        while (taskHasMore || recurringHasMore) {
          const params = new URLSearchParams({ memberAllTasks: 'true' });
          if (role === 'admin') params.set('userUid', targetUid);
          if (taskCursor) params.set('taskCursor', taskCursor);
          if (recurringCursor) params.set('recurringCursor', recurringCursor);
          const response = await fetch('/api/tasks?' + params.toString(), { cache: 'no-store', signal: controller.signal });
          const json = await response.json();
          if (!response.ok || !json.success || !Array.isArray(json.data)) throw new Error(json.error || 'Task page could not be loaded');

          const byId = new Map(loaded.map(task => [task.taskId, task]));
          for (const task of json.data as TaskSerialized[]) byId.set(task.taskId, task);
          loaded = Array.from(byId.values());
          setTaskItems(loaded);
          setMemberPageFirstLoaded(true);

          const nextTaskCursor = json.pagination?.taskCursor || null;
          const nextRecurringCursor = json.pagination?.recurringCursor || null;
          taskHasMore = Boolean(json.pagination?.taskHasMore);
          recurringHasMore = Boolean(json.pagination?.recurringHasMore);
          if ((taskHasMore && nextTaskCursor === taskCursor) || (recurringHasMore && nextRecurringCursor === recurringCursor)) {
            throw new Error('Task pagination did not advance');
          }
          taskCursor = nextTaskCursor;
          recurringCursor = nextRecurringCursor;
        }
        if (!controller.signal.aborted) {
          memberLoadedScope.current = targetUid;
          setMemberPageLoaded(true);
          setMemberPageFirstLoaded(true);
        }
      } catch (error: any) {
        if (error.name !== 'AbortError') {
          console.error('Could not load the full task list', error);
          setMemberPageError(true);
        }
      } finally {
        if (!controller.signal.aborted) setMemberPageLoading(false);
      }
    })();
    return () => controller.abort();
  }, [role, userFilter, currentUid, tasks, memberPageRefresh]);

  useEffect(() => {
    const pending = takePendingCreatedTask(currentUid);
    setTaskItems(mergeTasksWithPending(tasks, pending));
  }, [tasks, currentUid]);

  useEffect(() => {
    const handleGlobalRefresh = (e: any) => {
      const scope = e?.detail?.scope;
      if (!scope || scope === 'tasks' || scope === 'all') {
        countsCache.current = {};
        fetchedFilterKeys.current.clear();
        if (role === 'user' || (role === 'admin' && userFilter !== 'all')) {
          memberLoadedScope.current = '';
          setMemberPageLoaded(false);
          setMemberPageFirstLoaded(false);
          setMemberPageRefresh(value => value + 1);
        }
      }
    };
    window.addEventListener('app-global-refresh', handleGlobalRefresh);
    return () => window.removeEventListener('app-global-refresh', handleGlobalRefresh);
  }, [role, userFilter]);

  // Search locally first; query the server only when the user types a search query >= 3 characters.
  useEffect(() => {
    const q = search.trim().toLowerCase();
    if (!q || q.length < 3) return;
    if (role === 'user' || (role === 'admin' && userFilter !== 'all')) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingServer(true);
      try {
        const params = new URLSearchParams({ search: q, limit: '100', filter: 'true', scope: mineOnly ? 'mine' : 'all' });
        if (recurringDefinitionView) params.set('recurringSummary', 'true');
        for (const [key, value] of [['department', departmentFilter], ['status', statusFilter], ['assignedTo', userFilter], ['category', categoryFilter], ['priority', priorityFilter]]) if (value !== 'all') params.set(key, value);
        const response = await fetch('/api/tasks?' + params, { signal: controller.signal });
        const json = await response.json();
        if (!controller.signal.aborted && json.success && Array.isArray(json.data)) setTaskItems(current => {
          const byId = new Map(current.map(task => [task.taskId, task]));
          let changed = false;
          for (const task of json.data) {
            const previous = byId.get(task.taskId);
            if (!previous || previous.updatedAt !== task.updatedAt || previous.recurringDueDate !== task.recurringDueDate || previous.recurringOpenDate !== task.recurringOpenDate || previous.recurringStatus !== task.recurringStatus) { byId.set(task.taskId, task); changed = true; }
          }
          return changed ? Array.from(byId.values()) : current;
        });
      } catch (error: any) { if (error.name !== 'AbortError') console.error('Task search failed', error); }
      finally { if (!controller.signal.aborted) setIsSearchingServer(false); }
    }, 500);
    return () => { clearTimeout(timer); controller.abort(); setIsSearchingServer(false); };
  }, [search, departmentFilter, statusFilter, userFilter, categoryFilter, priorityFilter, mineOnly, currentUid, recurringDefinitionView, role]);

  const countsCache = useRef<Record<string, Props['initialCounts']>>({});

  function updateTask(updated?: TaskSerialized) {
    if (!updated) {
      setSelected(null);
      return;
    }

    setTaskItems(current => {
      const existing = current.find(task => task.taskId === updated.taskId);
      if (existing) {
        // Adjust aggregate counters in-place when a task status changes!
        if (existing.status !== updated.status) {
          setAggregateCards(prev => {
            if (!prev) return prev;
            const next = { ...prev };
            const statusMap: Record<string, string> = {
              'Pending Accept': 'pending',
              'In Progress': 'inProgress',
              'Delay Requested': 'delayRequested',
              'Overdue': 'overdue',
              'Completed': 'completed',
              'Verified': 'verified',
              'Dead': 'dead',
            };
            const oldKey = statusMap[existing.status];
            const newKey = statusMap[updated.status];
            if (oldKey && typeof (next as any)[oldKey] === 'number') {
              (next as any)[oldKey] = Math.max(0, (next as any)[oldKey] - 1);
            }
            if (newKey && typeof (next as any)[newKey] === 'number') {
              (next as any)[newKey] = (next as any)[newKey] + 1;
            }
            return next;
          });
        }
        return current.map(task => task.taskId === updated.taskId ? updated : task);
      }
      setAggregateCards(prev => {
        if (!prev) return prev;
        const next = { ...prev, total: (prev.total || 0) + 1 };
        const statusMap: Record<string, string> = {
          'Pending Accept': 'pending',
          'In Progress': 'inProgress',
          'Delay Requested': 'delayRequested',
          'Overdue': 'overdue',
          'Completed': 'completed',
          'Verified': 'verified',
          'Dead': 'dead',
        };
        const key = statusMap[updated.status] || 'pending';
        if (typeof (next as any)[key] === 'number') (next as any)[key] += 1;
        return next;
      });
      return [updated, ...current];
    });
    setSelected(updated);
  }

  function removeTask(taskId: string) {
    setTaskItems(current => {
      const existing = current.find(t => t.taskId === taskId);
      if (existing) {
        setAggregateCards(prev => {
          if (!prev) return prev;
          const next = { ...prev, total: Math.max(0, (prev.total || 0) - 1) };
          const statusMap: Record<string, string> = {
            'Pending Accept': 'pending',
            'In Progress': 'inProgress',
            'Delay Requested': 'delayRequested',
            'Overdue': 'overdue',
            'Completed': 'completed',
            'Verified': 'verified',
            'Dead': 'dead',
          };
          const key = statusMap[existing.status] || 'pending';
          if (typeof (next as any)[key] === 'number') (next as any)[key] = Math.max(0, (next as any)[key] - 1);
          return next;
        });
      }
      return current.filter(task => task.taskId !== taskId);
    });
    setSelected(null);
  }

  // On-demand fetch 100 tasks for any active filter (individual user, my tasks, status, etc.)
  // and cache along with the initial tasks fetched so no matching tasks are missed.
  useEffect(() => {
    // If text search is active, the dedicated search debouncer handles it
    if (search.trim()) return;
    // Member and selected-individual views already loaded every cursor page; status/category filters stay local.
    if (role === 'user' || (role === 'admin' && userFilter !== 'all')) return;

    const isFiltered = mineOnly || userFilter !== 'all' || statusFilter !== 'all' || departmentFilter !== 'all' || categoryFilter !== 'all' || priorityFilter !== 'all';
    if (!isFiltered) return;
    const memberRecurring = false;

    const filterKey = [
      mineOnly ? `mine:${currentUid}` : 'all',
      `user:${userFilter}`,
      `status:${memberRecurring ? 'all' : statusFilter}`,
      `dept:${departmentFilter}`,
      `cat:${categoryFilter}`,
      `pri:${memberRecurring ? 'all' : priorityFilter}`,
    ].join('|');

    if (fetchedFilterKeys.current.has(filterKey)) return;
    fetchedFilterKeys.current.add(filterKey);

    const controller = new AbortController();
    setIsFetchingFilter(true);

    (async () => {
      try {
        const params = new URLSearchParams({
          filter: 'true',
          limit: '100',
          scope: mineOnly ? 'mine' : 'all',
        });
        if (userFilter !== 'all') params.set('assignedTo', userFilter);
        if (statusFilter !== 'all' && !memberRecurring) params.set('status', statusFilter);
        if (departmentFilter !== 'all') params.set('department', departmentFilter);
        if (categoryFilter !== 'all') params.set('category', categoryFilter);
        if (priorityFilter !== 'all' && !memberRecurring) params.set('priority', priorityFilter);
        if (recurringDefinitionView) params.set('recurringSummary', 'true');

        const response = await fetch('/api/tasks?' + params.toString(), { signal: controller.signal });
        const json = await response.json();
        if (!controller.signal.aborted && json.success && Array.isArray(json.data)) {
          setTaskItems(current => {
            const byId = new Map(current.map(task => [task.taskId, task]));
            let changed = false;
            for (const task of json.data) {
              const prev = byId.get(task.taskId);
              if (!prev || prev.updatedAt !== task.updatedAt || prev.recurringDueDate !== task.recurringDueDate || prev.recurringOpenDate !== task.recurringOpenDate || prev.recurringStatus !== task.recurringStatus) {
                byId.set(task.taskId, task);
                changed = true;
              }
            }
            return changed ? Array.from(byId.values()) : current;
          });
        }
      } catch (err: any) {
        if (err.name !== 'AbortError') {
          console.error('Failed to load tasks for filter', err);
          fetchedFilterKeys.current.delete(filterKey);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsFetchingFilter(false);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [statusFilter, mineOnly, departmentFilter, userFilter, categoryFilter, priorityFilter, search, currentUid, recurringDefinitionView, role]);

  const departments = useMemo(() =>
    deduplicateDepartments([
      ...users.map(user => user.department),
      ...taskItems.map(task => task.department),
    ]),
    [taskItems, users]
  );

  const visibleUsers = useMemo(() =>
    users
      .filter(user => user.isActive !== false && (departmentFilter === 'all' || matchDepartment(user.department, departmentFilter)))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [departmentFilter, users]
  );

  const scheduleMap = useMemo(() => scheduleByTaskId(recurringDefinitionView
    ? taskItems.filter(task => !RECURRING_CATEGORIES.has(normalizeCategory(task.category)))
    : taskItems), [taskItems, recurringDefinitionView]);

  const filtered = useMemo(() => {
    const today = indiaTodayKey();
    const todayDate = new Date(`${today}T12:00:00`);
    const weekStartDate = new Date(todayDate);
    weekStartDate.setDate(todayDate.getDate() - ((todayDate.getDay() + 6) % 7));
    const weekStart = indiaDateKey(weekStartDate);
    const rows = taskItems.filter(t => {
      const isOverdueTask = t.status === 'Overdue' || (Boolean(t.endDate) && indiaDayOffset(today, indiaDateKey(t.endDate!)) < 0 && ['Pending Accept', 'In Progress', 'Delay Requested'].includes(t.status));
      const matchMine = !mineOnly || t.assignedTo === currentUid || (Boolean(currentUserName) && namesEqual(t.assignedToName, currentUserName));
      const matchSearch = matchesTaskSearch(t, search);
      const recurringDefinition = (recurringDefinitionView || role === 'user' || RECURRING_CATEGORIES.has(categoryFilter)) && RECURRING_CATEGORIES.has(normalizeCategory(t.category));
      const isAllPending = ['Pending Accept', 'In Progress', 'Delay Requested', 'Overdue', 'Shifted (Pending)', 'Shifted (Pending Accept)', 'Shifted (In Progress)'].includes(t.status);
      const normalStatusMatch = statusFilter === 'all' || (statusFilter === 'All Pending' ? isAllPending : statusFilter === 'Overdue'
          ? isOverdueTask
          : statusFilter === 'Completed'
            ? ['Completed', 'Verified', 'Shifted (Completed)', 'Shifted (Verified)'].includes(t.status)
            : (!isOverdueTask && (t.status === statusFilter || normalizeBaseStatus(t.status) === statusFilter)));
      const matchStatus = recurringDefinition
        ? statusFilter === 'all' || (statusFilter === 'Upcoming' ? Boolean(t.recurringDueDate && t.recurringDueDate >= today) && ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(t.recurringStatus || t.status || '')
          : statusFilter === 'Overdue' ? Boolean(t.recurringDueDate && t.recurringDueDate < today) && ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(t.recurringStatus || t.status || '')
          : statusFilter === 'Completed' ? ['Completed', 'Verified', 'Shifted (Completed)', 'Shifted (Verified)'].includes(t.recurringStatus || t.status || '')
          : statusFilter === 'In Progress' ? (!Boolean(t.recurringDueDate && t.recurringDueDate < today) && ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(t.recurringStatus || t.status || ''))
            : (t.recurringStatus === statusFilter || t.status === statusFilter || (statusFilter === 'All Pending' && ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(t.recurringStatus || t.status || ''))))
        : normalStatusMatch;
      const matchPriority = priorityFilter === 'all' || t.priority === priorityFilter;
      const matchDepartmentFilter = departmentFilter === 'all' || matchDepartment(t.department, departmentFilter);
      const matchUser = userFilter === 'all' || t.assignedTo === userFilter;
      const matchCategory = categoryFilter === 'all'
        ? true
        : normalizeCategory(t.category) === normalizeCategory(categoryFilter);
      const createdDate = indiaDateKey(t.createdAt);
      const matchWeek = !weekOnly || (createdDate >= weekStart && createdDate <= today);
      return matchMine && matchSearch && matchStatus && matchPriority && matchDepartmentFilter && matchUser && matchCategory && matchWeek;
    });

    const attentionRank = (task: TaskSerialized) => {
      const recurring = RECURRING_CATEGORIES.has(normalizeCategory(task.category));
      const dueKey = recurring ? task.recurringDueDate : task.endDate ? indiaDateKey(task.endDate) : null;
      const status = recurring ? (task.recurringStatus || task.status) : task.status;
      const open = ['Pending', 'Pending Accept', 'In Progress', 'Delay Requested', 'Overdue', 'Shifted (Pending)', 'Shifted (Pending Accept)', 'Shifted (In Progress)'].includes(status);
      if (!open) return 3;
      const isDueToday = dueKey === today;
      const isOverdue = status === 'Overdue' || Boolean(dueKey && dueKey < today);
      if ((isDueToday || isOverdue) && task.priority === 'High') return 0;
      if (isDueToday) return 1;
      if (isOverdue) return 2;
      return 3;
    };
    const priorityScore = (task: TaskSerialized) => (task.priority === 'High' ? 0 : task.priority === 'Medium' ? 1 : 2);
    const randomTie = (taskId: string) => {
      let h = randomSeed || 17;
      for (let i = 0; i < taskId.length; i += 1) {
        h = (Math.imul(h, 31) + taskId.charCodeAt(i)) >>> 0;
      }
      return h;
    };
    const compareMemberAttention = (left: TaskSerialized, right: TaskSerialized) => {
      if (role !== 'user') return 0;
      const leftRank = attentionRank(left);
      const rightRank = attentionRank(right);
      if (leftRank !== rightRank) return leftRank - rightRank;
      if (leftRank === 0) {
        return randomTie(left.taskId) - randomTie(right.taskId);
      }
      if (leftRank === 1 || leftRank === 2) {
        const prioDiff = priorityScore(left) - priorityScore(right);
        if (prioDiff !== 0) return prioDiff;
      }
      return 0;
    };

    if (sortMode === 'recommended') {
      return [...rows].sort((left, right) => {
        const attentionDiff = compareMemberAttention(left, right);
        if (attentionDiff !== 0) return attentionDiff;
        const leftSchedule = scheduleMap.get(left.taskId);
        const rightSchedule = scheduleMap.get(right.taskId);
        if (leftSchedule && rightSchedule) {
          if (leftSchedule.rank !== rightSchedule.rank) return leftSchedule.rank - rightSchedule.rank;
          return left.taskId.localeCompare(right.taskId);
        }
        if (leftSchedule) return -1;
        if (rightSchedule) return 1;
        const diff = parseTime(right.createdAt) - parseTime(left.createdAt);
        if (diff !== 0) return diff;
        return left.taskId.localeCompare(right.taskId);
      });
    }

    return [...rows].sort((left, right) => {
      const attentionDiff = compareMemberAttention(left, right);
      if (attentionDiff !== 0) return attentionDiff;
      const diff = parseTime(right.createdAt) - parseTime(left.createdAt);
      if (diff !== 0) return diff;
      return left.taskId.localeCompare(right.taskId);
    });
  }, [taskItems, mineOnly, currentUid, currentUserName, search, statusFilter, priorityFilter, departmentFilter, userFilter, categoryFilter, sortMode, scheduleMap, recurringDefinitionView, weekOnly, role, randomSeed]);

  const fullScopedView = role === 'user' || (role === 'admin' && userFilter !== 'all');
  const scopedDataReady = !fullScopedView || (memberPageLoaded && !memberPageLoading);
  const visibleTasks = !fullScopedView || memberPageFirstLoaded ? filtered : [];

  const loadedCardCounts = useMemo(() => {
    const today = indiaTodayKey();
    const rows = taskItems.filter(t => {
      const matchMine = !mineOnly || t.assignedTo === currentUid || (Boolean(currentUserName) && namesEqual(t.assignedToName, currentUserName));
      const matchDepartmentFilter = departmentFilter === 'all' || matchDepartment(t.department, departmentFilter);
      const matchUser = userFilter === 'all' || t.assignedTo === userFilter;
      const matchCategory = categoryFilter === 'all' || normalizeCategory(t.category) === normalizeCategory(categoryFilter);
      const matchSearch = matchesTaskSearch(t, search);
      const matchPriority = priorityFilter === 'all' || t.priority === priorityFilter;
      return matchMine && matchDepartmentFilter && matchUser && matchCategory && matchSearch && matchPriority;
    });

    const isOverdue = (t: TaskSerialized) => t.status === 'Overdue' || (Boolean(t.endDate) && indiaDayOffset(today, indiaDateKey(t.endDate!)) < 0 && ['Pending Accept', 'In Progress', 'Delay Requested'].includes(t.status));
    const isRec = (t: TaskSerialized) => RECURRING_CATEGORIES.has(normalizeCategory(t.category));
    const getRecStatus = (t: TaskSerialized) => t.recurringStatus || t.status;

    const recurringOverdue = (t: TaskSerialized) => isRec(t) && Boolean(t.recurringDueDate && t.recurringDueDate < today) && ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(getRecStatus(t));
    const pending = rows.filter(t => isRec(t)
      ? 0
      : (['Pending Accept', 'Pending', 'Shifted (Pending)', 'Shifted (Pending Accept)'].includes(t.status) && !isOverdue(t))
    ).length;
    const inProgress = rows.filter(t => isRec(t)
      ? ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(getRecStatus(t)) && !recurringOverdue(t)
      : ((t.status === 'In Progress' || t.status === 'Delay Requested' || t.status === 'Shifted (In Progress)') && !isOverdue(t))
    ).length;
    const overdue = rows.filter(t => isRec(t) ? recurringOverdue(t) : isOverdue(t)).length;
    const completed = rows.filter(t => ['Completed', 'Verified', 'Shifted (Completed)', 'Shifted (Verified)'].includes(isRec(t) ? getRecStatus(t) : t.status)).length;

    return { pending, inProgress, overdue, completed, total: rows.length };
  }, [taskItems, mineOnly, currentUid, currentUserName, departmentFilter, userFilter, categoryFilter, search, priorityFilter]);

  const [aggregateCards, setAggregateCards] = useState<Props['initialCounts']>(initialCounts);

  // Prime cache with initialCounts on mount
  useEffect(() => {
    if (initialCounts) {
      const defaultKey = [mineOnly ? 'mine' : 'all', 'all', 'all', 'all', 'all'].join('|');
      countsCache.current[defaultKey] = initialCounts;
    }
  }, [initialCounts, mineOnly]);

  useEffect(() => {
    if (search.trim()) return;
    if (role === 'user' || (role === 'admin' && userFilter !== 'all')) return;

    const filterKey = [
      mineOnly ? 'mine' : 'all',
      departmentFilter,
      userFilter,
      categoryFilter,
      priorityFilter,
    ].join('|');

    // Return cached counts immediately without hitting server
    if (countsCache.current[filterKey]) {
      setAggregateCards(countsCache.current[filterKey]);
      return;
    }

    const isDefaultFilter = departmentFilter === 'all' && userFilter === 'all' && categoryFilter === 'all' && priorityFilter === 'all';
    if (isDefaultFilter && initialCounts) {
      countsCache.current[filterKey] = initialCounts;
      setAggregateCards(initialCounts);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ counts: 'true', scope: mineOnly ? 'mine' : 'all' });
        for (const [key, value] of [['department', departmentFilter], ['assignedTo', userFilter], ['category', categoryFilter], ['priority', priorityFilter]]) if (value !== 'all') params.set(key, value);
        const response = await fetch('/api/tasks?' + params, { signal: controller.signal });
        const json = await response.json();
        if (!controller.signal.aborted && json.success) {
          countsCache.current[filterKey] = json.data;
          setAggregateCards(json.data);
        }
      } catch (error: any) { if (error.name !== 'AbortError') console.error('Task counts unavailable', error); }
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [mineOnly, departmentFilter, userFilter, categoryFilter, priorityFilter, search, initialCounts, role]);

  const isRecurringFilter = RECURRING_CATEGORIES.has(categoryFilter);
  const cardCounts = (role === 'user' || Boolean(search.trim()) || isRecurringFilter || userFilter !== 'all') ? loadedCardCounts : {
    pending: aggregateCards?.pending ?? loadedCardCounts.pending,
    inProgress: aggregateCards ? aggregateCards.inProgress + (aggregateCards.delayRequested || 0) : loadedCardCounts.inProgress,
    overdue: aggregateCards?.overdue ?? loadedCardCounts.overdue,
    completed: aggregateCards ? aggregateCards.completed + (aggregateCards.verified || 0) : loadedCardCounts.completed,
    total: aggregateCards?.total ?? loadedCardCounts.total,
  };

  const newestWeekTasks = useMemo(() => {
    if (role !== 'user') return [];
    const today = indiaTodayKey();
    const todayDate = new Date(`${today}T12:00:00`);
    const weekStartDate = new Date(todayDate);
    weekStartDate.setDate(todayDate.getDate() - ((todayDate.getDay() + 6) % 7));
    const weekStart = indiaDateKey(weekStartDate);
    return [...taskItems].filter(task => {
      if (RECURRING_CATEGORIES.has(normalizeCategory(task.category))) return false;
      const created = indiaDateKey(task.createdAt);
      return created >= weekStart && created <= today;
    }).sort((a, b) => parseTime(b.createdAt) - parseTime(a.createdAt));
  }, [taskItems, role]);

  const justAssignedTasks = useMemo(() => {
    const newest = [...taskItems]
      .filter(task => ACTIVE_STATUSES.has(task.status) && (role !== 'user' || !RECURRING_CATEGORIES.has(normalizeCategory(task.category))))
      .sort((a, b) => (parseTime(b.createdAt) - parseTime(a.createdAt)) || a.taskId.localeCompare(b.taskId))
      .slice(0, 3);
    return role === 'user' ? newest : [...newest, ...taskItems.filter(task => !newest.some(item => item.taskId === task.taskId))
      .sort((a,b) => parseTime(b.createdAt)-parseTime(a.createdAt)).slice(0,1)];
  }, [taskItems, role]);

  const selectedUser = users.find(user => user.uid === userFilter);
  const scopeLabel = mineOnly
    ? 'My Tasks'
    : (selectedUser?.name ?? (departmentFilter === 'all' ? 'All tasks' : departmentFilter));

  const isDefaultView = !mineOnly && statusFilter === 'all' && priorityFilter === 'all' && departmentFilter === 'all' && userFilter === 'all' && categoryFilter === 'all' && !search.trim();

  const stats = useMemo(() => {
    if (isDefaultView && initialCounts) {
      return {
        total: totalCount ?? initialCounts.total,
        pending: initialCounts.pending,
        active: initialCounts.active ?? (initialCounts.inProgress + initialCounts.delayRequested + initialCounts.overdue),
        done: initialCounts.completed + initialCounts.verified,
      };
    }
    return {
      total: filtered.length,
      pending: filtered.filter(task => task.status === 'Pending Accept').length,
      active: filtered.filter(task => ['In Progress', 'Delay Requested', 'Overdue'].includes(task.status)).length,
      done: filtered.filter(task => ['Completed', 'Verified'].includes(task.status)).length,
    };
  }, [isDefaultView, initialCounts, totalCount, filtered]);

  const openTask = (task: TaskSerialized) => {
    if (RECURRING_CATEGORIES.has(normalizeCategory(task.category))) {
      const params = new URLSearchParams({ category: normalizeCategory(task.category), taskId: task.taskId });
      if (!task.recurringOpenDate) {
        toast.error('No scheduled checklist occurrence exists for this recurring task');
        return;
      }
      params.set('date', task.recurringOpenDate);
      window.location.href = `/${role === 'admin' ? 'admin' : 'portal'}/checklist?${params}`;
      return;
    }

    setSelected(task);
  };

  // Mirrors TaskModal's "Mark Complete" eligibility (one-time/delegation tasks the
  // current user owns, not shifted away, not mid-revision, not HelpDesk-managed, and
  // already has a due date so bulk completion never needs to prompt for one).
  const isBulkCompletable = (task: TaskSerialized) => {
    if (role !== 'user' || task.assignedTo !== currentUid) return false;
    if (RECURRING_CATEGORIES.has(normalizeCategory(task.category))) return false;
    if (task.createdBy === 'timely-sheet' || /^(office|salon|weekly)-/i.test(task.taskId)) return false;
    if (String(task.notes || '').includes('[VOICEUP_ISSUE:')) return false;
    if (!task.endDate) return false;
    if (task.childTaskId) return false;
    if (task.revisionStatus === 'requested') return false;
    return ['Pending Accept', 'In Progress', 'Overdue'].includes(task.status);
  };

  const toggleBulkSelected = (taskId: string) => {
    setBulkSelectedIds(current => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId); else next.add(taskId);
      return next;
    });
  };

  const bulkSelectableVisible = visibleTasks.filter(isBulkCompletable);
  const allVisibleSelected = bulkSelectableVisible.length > 0 && bulkSelectableVisible.every(t => bulkSelectedIds.has(t.taskId));

  const toggleSelectAllVisible = () => {
    setBulkSelectedIds(current => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const t of bulkSelectableVisible) next.delete(t.taskId);
      } else {
        for (const t of bulkSelectableVisible) next.add(t.taskId);
      }
      return next;
    });
  };

  async function handleBulkComplete() {
    const ids = Array.from(bulkSelectedIds).filter(id => taskItems.some(t => t.taskId === id && isBulkCompletable(t)));
    if (ids.length === 0) return;
    setBulkCompleting(true);
    let succeeded = 0;
    let failed = 0;
    try {
      for (const taskId of ids) {
        try {
          const res = await fetch(`/api/tasks/${taskId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'complete' }),
          });
          const data = await res.json();
          if (!data.success) throw new Error(data.error);
          updateTask(data.data);
          emitTaskUpdated(data.data, true);
          setBulkSelectedIds(current => {
            const next = new Set(current);
            next.delete(taskId);
            return next;
          });
          succeeded += 1;
        } catch {
          failed += 1;
        }
      }
    } finally {
      setBulkCompleting(false);
    }
    if (succeeded > 0) toast.success(`Marked ${succeeded} task${succeeded === 1 ? '' : 's'} complete`);
    if (failed > 0) toast.error(`${failed} task${failed === 1 ? '' : 's'} could not be completed`);
  }

  return (
    <>
      {limitHit && (
        <ServerLimitBanner
          role={role}
          message="Server read limit reached: Tasks could not be refreshed from the database. Task creation is active — new tasks write directly to the database without reading."
        />
      )}
      {/* Top Header Row */}
      {(headerTitle || role === 'admin') && (
        <div className="surface-enter mb-5 sm:mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {headerTitle ? (
              <h1 className="text-xl font-semibold text-gray-900">{headerTitle}</h1>
            ) : role === 'admin' ? (
              <h1 className="text-xl font-semibold text-gray-900">All Tasks</h1>
            ) : null}
            {headerSubtitle && <p className="mt-0.5 text-sm text-gray-500">{headerSubtitle}</p>}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {role === 'admin' && (
              <button
                type="button"
                onClick={() => {
                  setMineOnly(current => {
                    const next = !current;
                    if (next) {
                      setUserFilter('all');
                      setDepartment('all');
                    }
                    return next;
                  });
                }}
                className={cn(
                  'btn-secondary py-1.5 px-3.5 text-xs sm:text-sm font-medium whitespace-nowrap shadow-xs bg-white hover:bg-gray-50 border-gray-200 rounded-lg transition-colors',
                  mineOnly && 'bg-brand-50 text-brand-700 border-brand-200 ring-1 ring-brand-200'
                )}
              >
                {mineOnly ? 'Showing my tasks' : 'Show my tasks'}
              </button>
            )}
          </div>
        </div>
      )}

      {role === 'user' && justAssignedTasks.length > 0 && (
        <section suppressHydrationWarning className="surface-enter mb-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Just assigned</p>
              <h2 className="text-base font-semibold text-gray-900">
                {role === 'user' ? 'Newest tasks for you' : 'Newest active assignments'}
              </h2>
            </div>
            <span className="hidden rounded-full bg-white px-3 py-1 text-xs font-medium text-gray-500 shadow-card sm:inline-flex">
              {justAssignedTasks.length} latest
            </span>
          </div>

          <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-2 sm:grid sm:grid-cols-2 xl:grid-cols-4 sm:overflow-visible sm:pb-0 scrollbar-thin">
            {justAssignedTasks.map(task => {
              const recurringDefinition = (recurringDefinitionView || role === 'user' || RECURRING_CATEGORIES.has(categoryFilter)) && RECURRING_CATEGORIES.has(normalizeCategory(task.category));
              const createdAtMs = new Date(task.createdAt).getTime();
              const isFresh = Date.now() - createdAtMs <= NEW_ASSIGNMENT_WINDOW_MS;
              return (
                <button
                  key={task.taskId}
                  type="button"
                  onClick={() => openTask(task)}
                  className="card group flex min-h-[140px] sm:min-h-[150px] min-w-[250px] max-w-[270px] shrink-0 snap-start sm:min-w-0 sm:max-w-none flex-col justify-between p-4 text-left hover:-translate-y-0.5 hover:shadow-card-hover focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-medium text-brand-600">{task.taskId}</span>
                      <span suppressHydrationWarning className={cn('badge text-[10px]', isFresh ? 'bg-brand-100 text-brand-700' : 'bg-gray-100 text-gray-500')}>
                        {isFresh ? 'New' : getTimeAgo(task.createdAt)}
                      </span>
                    </div>
                    {task.createdByName && (
                      <p suppressHydrationWarning className="mb-2 truncate text-[11px] text-gray-400">
                        Created by: <span className="font-medium text-gray-600">{task.createdByName}</span>
                      </p>
                    )}
                    <p suppressHydrationWarning className="line-clamp-2 text-sm font-semibold leading-5 text-gray-900">{task.description}</p>
                    <p suppressHydrationWarning className="mt-2 truncate text-xs text-gray-400">{task.assignedToName} - {task.department || 'No department'}</p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 text-xs text-gray-500">
                      <Clock3 size={13} />
                      <span suppressHydrationWarning>{recurringDefinition
                        ? `${normalizeCategory(task.category)} · ${task.recurringDueDate ? formatDate(task.recurringDueDate) : '—'}`
                        : formatDate(task.endDate)}</span>
                    </div>
                    <ArrowRight size={15} className="text-gray-300 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-600" />
                  </div>
                </button>
              );
            })}
            {role === 'user' && (
              <button type="button" onClick={() => setWeekOnly(value => !value)}
                className={cn('card flex min-h-[140px] sm:min-h-[150px] min-w-[230px] max-w-[250px] shrink-0 snap-start sm:min-w-0 sm:max-w-none flex-col items-center justify-center gap-2 border border-dashed p-4 text-center', weekOnly ? 'border-brand-500 bg-brand-50 text-brand-800 ring-2 ring-brand-300' : 'border-brand-300 text-brand-700 hover:bg-brand-50')}>
                <span className="text-sm font-semibold">This Week’s Newest Tasks</span>
                <span className="text-xs text-gray-500">{newestWeekTasks.length} task{newestWeekTasks.length === 1 ? '' : 's'} · {weekOnly ? 'Showing this week · Clear' : 'Show in task list'}</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Interactive Stat Filter Cards */}
      <div className={cn('surface-enter mb-3.5 grid grid-cols-2 gap-2.5 sm:gap-3', role === 'user' && !isRecurringFilter ? 'xl:grid-cols-4' : 'sm:grid-cols-3')}>
        {[
          ...(role === 'user' && !isRecurringFilter ? [{
            id: 'All Pending', label: 'All Pending',
            value: isRecurringFilter
              ? loadedCardCounts.pending + loadedCardCounts.inProgress + loadedCardCounts.overdue
              : role === 'user'
                ? loadedCardCounts.pending + loadedCardCounts.inProgress + loadedCardCounts.overdue
                : (aggregateCards?.pending ?? 0) + (aggregateCards?.inProgress ?? 0) + (aggregateCards?.overdue ?? 0),
            activeBg: 'bg-amber-100/90 border-amber-400 ring-2 ring-amber-400/40 shadow-xs',
            defaultBg: 'bg-amber-50/80 border-amber-200/80 hover:bg-amber-100/50',
            textVal: 'text-amber-950', textLabel: 'text-amber-700',
          }] : []),
          ...(role === 'user' && isRecurringFilter ? [{
            id: 'Upcoming', label: 'Upcoming', value: loadedCardCounts.pending + loadedCardCounts.inProgress,
            activeBg: 'bg-blue-100/90 border-blue-400 ring-2 ring-blue-400/40 shadow-xs',
            defaultBg: 'bg-blue-50/80 border-blue-200/80 hover:bg-blue-100/50',
            textVal: 'text-blue-950', textLabel: 'text-blue-700',
          }] : []),
          ...(role !== 'user' || !isRecurringFilter ? [{
            id: 'In Progress',
            label: 'In Progress',
            value: cardCounts.inProgress,
            activeBg: 'bg-blue-100/90 border-blue-400 ring-2 ring-blue-400/40 shadow-xs',
            defaultBg: 'bg-blue-50/80 border-blue-200/80 hover:bg-blue-100/50',
            textVal: 'text-blue-950',
            textLabel: 'text-blue-700',
          }] : []),
          {
            id: 'Overdue',
            label: 'Overdue',
            value: cardCounts.overdue,
            activeBg: 'bg-red-100/90 border-red-400 ring-2 ring-red-400/40 shadow-xs',
            defaultBg: 'bg-red-50/80 border-red-200/80 hover:bg-red-100/50',
            textVal: 'text-red-950',
            textLabel: 'text-red-700',
          },
          {
            id: 'Completed',
            label: 'Completed',
            value: cardCounts.completed,
            activeBg: 'bg-green-100/90 border-green-400 ring-2 ring-green-400/40 shadow-xs',
            defaultBg: 'bg-green-50/80 border-green-200/80 hover:bg-green-100/50',
            textVal: 'text-green-950',
            textLabel: 'text-green-700',
          },
        ].map((item, idx, arr) => {
          const isSelected = statusFilter === item.id;
          const isOddLastCard = arr.length === 3 && idx === 2;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                setStatus(current => (current === item.id ? 'all' : item.id));
              }}
              className={cn(
                'card p-3 sm:p-3.5 border text-left cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md shadow-xs focus:outline-none',
                isOddLastCard && 'col-span-2 sm:col-span-1',
                isSelected ? item.activeBg : item.defaultBg
              )}
              title={`Filter tasks by ${item.label}`}
            >
              <p className={cn('text-xl sm:text-2xl font-bold tracking-tight', item.textVal)}>{fullScopedView && !scopedDataReady ? '…' : item.value}</p>
              <p className={cn('text-xs font-semibold mt-0.5', item.textLabel)}>{item.label}</p>
            </button>
          );
        })}
      </div>

      {/* Filters Bar */}
      <div className="surface-enter mb-3.5 flex flex-wrap items-center gap-2 sm:gap-2.5">
        {recurringDefinitionView && (
          <button type="button" onClick={resetAllTaskFilters}
            disabled={!search && statusFilter === 'all' && priorityFilter === 'all' && departmentFilter === 'all' && userFilter === 'all' && categoryFilter === 'all' && !mineOnly && sortMode === 'recommended'}
            className="btn-secondary inline-flex h-9 items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-40 sm:h-10 sm:text-sm"
            title="Clear search and reset all filters" aria-label="Reset search and all filters">
            <RotateCcw size={14} /> Reset
          </button>
        )}
        {role === 'user' && (
          <button type="button" onClick={() => setSearch('')} disabled={!search}
            className="btn-secondary inline-flex h-9 items-center gap-1.5 px-3 py-1.5 text-xs disabled:opacity-40 sm:h-10 sm:text-sm"
            title="Clear task search" aria-label="Reset task search">
            <RotateCcw size={14} /> Reset
          </button>
        )}
        <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Search ID or description (3+ characters)…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="input pl-8 pr-8 py-1.5 sm:py-2 text-xs sm:text-sm h-9 sm:h-10"
          />
          {(isSearchingServer || isFetchingFilter) && (
            <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-brand-600" />
          )}
        </div>

        {role !== 'user' && <select
          value={departmentFilter}
          onChange={e => { setDepartment(e.target.value); setUserFilter('all'); setMineOnly(false); }}
          className="input py-1.5 sm:py-2 text-xs sm:text-sm !w-[calc(50%-0.25rem)] sm:!w-auto sm:flex-none h-9 sm:h-10"
        >
          <option value="all">All Departments</option>
          {departments.map(department => <option key={department} value={department}>{department}</option>)}
        </select>}

        {role !== 'user' && <select
          value={userFilter}
          onChange={e => { setUserFilter(e.target.value); setMineOnly(false); }}
          className="input py-1.5 sm:py-2 text-xs sm:text-sm !w-[calc(50%-0.25rem)] sm:!w-auto sm:flex-none h-9 sm:h-10"
        >
          <option value="all">All Individuals</option>
          {visibleUsers.map(user => <option key={user.uid} value={user.uid}>{user.name}</option>)}
        </select>}

        <select
          value={statusFilter}
          onChange={e => setStatus(e.target.value)}
          className="input py-1.5 sm:py-2 text-xs sm:text-sm !w-[calc(50%-0.25rem)] sm:!w-auto sm:flex-none h-9 sm:h-10"
        >
          {(role === 'user' && isRecurringFilter ? ['all', 'Upcoming', 'Overdue', 'Completed'] : STATUS_OPTIONS).map(s => (
            <option key={s} value={s}>{s === 'all' ? 'All Statuses' : s}</option>
          ))}
        </select>

        <select
          value={categoryFilter}
          onChange={e => {
            const nextCat = e.target.value;
            setCategory(nextCat);
            setStatus('all');
          }}
          className="input py-1.5 sm:py-2 text-xs sm:text-sm !w-[calc(50%-0.25rem)] sm:!w-auto sm:flex-none h-9 sm:h-10"
        >
          {(role === 'user' ? ['all', 'One Time', 'Daily', 'Weekly', 'Monthly'] : CATEGORY_OPTIONS).map(c => (
            <option key={c} value={c}>
              {c === 'all' ? (role === 'user' ? 'All Tasks' : 'All Categories') : CATEGORY_LABELS[c as keyof typeof CATEGORY_LABELS]}
            </option>
          ))}
        </select>

        <select
          value={priorityFilter}
          onChange={e => setPriority(e.target.value)}
          className="input py-1.5 sm:py-2 text-xs sm:text-sm !w-[calc(50%-0.25rem)] sm:!w-auto sm:flex-none h-9 sm:h-10"
        >
          <option value="all">All Priorities</option>
          <option value="High">High</option>
          <option value="Medium">Medium</option>
          <option value="Low">Low</option>
        </select>

        {role !== 'user' && <select
          value={sortMode}
          onChange={e => setSortMode(e.target.value as typeof sortMode)}
          className="input py-1.5 sm:py-2 text-xs sm:text-sm !w-[calc(50%-0.25rem)] sm:!w-auto sm:flex-none h-9 sm:h-10"
        >
          {role === 'admin' && <option value="recommended">Recommended Order</option>}
          <option value="newest">Newest First</option>
        </select>}

        <div className="flex items-center text-xs text-gray-400 shrink-0">
          {isFetchingFilter && <Loader2 size={12} className="mr-1.5 animate-spin text-brand-600 inline" />}
          {filtered.length} loaded{role === 'user' && isRecurringFilter
            ? ' recent recurring tasks'
            : fullScopedView
              ? (!scopedDataReady ? '…' : ` of ${loadedCardCounts.total} total`)
              : !search.trim() && aggregateCards
                ? ` of ${aggregateCards.total} total`
                : search.trim()
                  ? " matches (server lookup returns up to 100)"
                  : " (total unavailable)"}
        </div>
      </div>

      {/* Bulk-complete bar — only ever shown on "My Tasks" (role=user), and only when
          there's at least one completable task selected or visible to select. */}
      {role === 'user' && (bulkSelectedIds.size > 0 || bulkSelectableVisible.length > 0) && (
        <div className="surface-enter mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-2.5 shadow-sm">
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleSelectAllVisible}
              disabled={bulkSelectableVisible.length === 0}
              className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
            />
            Select all completable ({bulkSelectableVisible.length})
          </label>
          {bulkSelectedIds.size > 0 && (
            <>
              <span className="text-sm font-medium text-gray-600">{bulkSelectedIds.size} selected</span>
              <button
                type="button"
                onClick={handleBulkComplete}
                disabled={bulkCompleting}
                className="btn-primary ml-auto flex items-center gap-1.5 text-xs px-3 py-1.5"
              >
                {bulkCompleting && <Loader2 size={13} className="animate-spin" />}
                Mark Complete
              </button>
              <button
                type="button"
                onClick={() => setBulkSelectedIds(new Set())}
                disabled={bulkCompleting}
                className="btn-secondary text-xs px-3 py-1.5"
              >
                Clear
              </button>
            </>
          )}
        </div>
      )}

      {/* Table (Desktop) & Card List (Mobile) */}
      <div className="card surface-enter overflow-hidden p-0 border border-gray-200 shadow-sm mb-8">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-gray-100">
          {visibleTasks.length === 0 ? (
            <div className="px-4 py-12 text-center text-sm text-gray-400">
              {(isFetchingFilter || isSearchingServer || memberPageLoading) ? (
                <div className="flex items-center justify-center gap-2">
                  <Loader2 size={16} className="animate-spin text-brand-600" />
                  <span>{isSearchingServer ? 'Searching tasks on server...' : memberPageLoading ? 'Loading your tasks...' : 'Loading tasks from server...'}</span>
                </div>
              ) : memberPageError && fullScopedView ? (
                'Could not load the complete task list. Use retry below.'
              ) : (
                'No tasks found'
              )}
            </div>
          ) : (
            visibleTasks.map(task => {
              const recurringDefinition = (recurringDefinitionView || role === 'user' || RECURRING_CATEGORIES.has(categoryFilter)) && RECURRING_CATEGORIES.has(normalizeCategory(task.category));
              const due = getDueBadge(task.endDate, task.status);
              const today = indiaTodayKey();
              const isRecurringOverdue = recurringDefinition && Boolean(task.recurringDueDate && task.recurringDueDate < today)
                && ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(task.recurringStatus || task.status);
              const isOverdue = isRecurringOverdue || task.status === 'Overdue' || (Boolean(task.endDate) && indiaDayOffset(today, indiaDateKey(task.endDate!)) < 0 && ['Pending Accept', 'In Progress', 'Delay Requested'].includes(task.status));
              const rowKey = `m-${task.taskId}-${task.dayKey || task.endDate || task.createdAt || ''}`;
              const isRec = RECURRING_CATEGORIES.has(normalizeCategory(task.category));
              const displayStatus = recurringDefinition
                ? (isOverdue ? 'Overdue' : task.recurringStatus === 'Verified' ? 'Completed' : (task.recurringStatus || 'Pending'))
                : (isOverdue ? 'Overdue' : (isRec && task.status === 'Verified' ? 'Completed' : task.status));
              const statusColorClass = recurringDefinition && task.recurringStatus === 'Pending' && !isOverdue
                ? 'bg-amber-100 text-amber-700'
                : (STATUS_COLORS[displayStatus as TaskSerialized['status']] || STATUS_COLORS[task.status] || 'bg-gray-100 text-gray-700');

              const bulkEligible = isBulkCompletable(task);
              return (
                <div key={rowKey} className="flex items-stretch">
                  {role === 'user' && (
                    <div className="flex shrink-0 items-start pl-3.5 pt-5">
                      <input
                        type="checkbox"
                        checked={bulkSelectedIds.has(task.taskId)}
                        disabled={!bulkEligible}
                        onChange={() => toggleBulkSelected(task.taskId)}
                        className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 disabled:opacity-0"
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => openTask(task)}
                    className={cn(
                      'flex-1 min-w-0 p-3.5 text-left transition-colors active:bg-gray-50',
                      task.status === 'Dead' && 'bg-red-50/70',
                      role === 'user' && task.priority === 'High' && 'border-l-2 border-l-rose-400 bg-rose-50/30',
                    )}
                  >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-xs font-semibold text-brand-600">{task.taskId}</span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-gray-500">
                        <span className={cn('w-1.5 h-1.5 rounded-full', PRIORITY_DOT[task.priority])} />
                        {task.priority}
                      </span>
                    </div>
                    <span className={cn('badge text-[10px] shrink-0', statusColorClass)}>
                      {displayStatus}
                    </span>
                  </div>

                  <p className="text-sm font-medium text-gray-900 line-clamp-2 leading-snug mb-1.5">
                    {task.description}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                    <span className="truncate max-w-[60%]">
                      {task.assignedToName} · {CATEGORY_LABELS[normalizeCategory(task.category)] || 'Task'}
                    </span>
                    {recurringDefinition ? (
                      <span className="text-[11px] text-gray-600 font-medium">
                        {task.recurringDueDate ? formatDate(task.recurringDueDate) : '—'}
                      </span>
                    ) : !task.endDate && ['Pending Accept', 'In Progress', 'Shifted (Pending Accept)', 'Shifted (In Progress)'].includes(task.status) ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 border border-amber-200/80">
                        <Calendar size={10} className="text-amber-500 shrink-0" /> Set Date
                      </span>
                    ) : (
                      <span className={cn('badge text-[10px]', role === 'user' && due.label === 'Due Today' ? 'bg-red-100 text-red-700' : due.color)}>{due.label}</span>
                    )}
                  </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Table View */}
        <div className="hidden md:block overflow-auto max-h-[calc(100vh-220px)] min-h-[360px]">
          <table className="w-full min-w-[700px] text-sm border-collapse">
            <thead className="sticky top-0 z-20 bg-gray-50/95 backdrop-blur-sm shadow-sm">
              <tr className="border-b border-gray-200">
                {role === 'user' && (
                  <th className="sticky top-0 z-20 bg-gray-50/95 px-4 py-3 text-left shadow-[0_1px_0_0_rgba(0,0,0,0.06)] w-10">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      disabled={bulkSelectableVisible.length === 0}
                      className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                    />
                  </th>
                )}
                {['Task ID', 'Description', 'Assignee', 'Priority', 'Status', 'Schedule', 'Due Date', ''].map(h => (
                  <th key={h} className="sticky top-0 z-20 bg-gray-50/95 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-600 shadow-[0_1px_0_0_rgba(0,0,0,0.06)]">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleTasks.length === 0 && (
                <tr>
                  <td colSpan={role === 'user' ? 9 : 8} className="px-4 py-12 text-center text-sm text-gray-400">
                    {(isFetchingFilter || isSearchingServer || memberPageLoading) ? (
                      <div className="flex items-center justify-center gap-2">
                        <Loader2 size={16} className="animate-spin text-brand-600" />
                        <span>{isSearchingServer ? 'Searching tasks on server...' : memberPageLoading ? 'Loading your tasks...' : 'Loading tasks from server...'}</span>
                      </div>
                    ) : memberPageError && fullScopedView ? (
                      'Could not load the complete task list. Use retry below.'
                    ) : (
                      'No tasks found'
                    )}
                  </td>
                </tr>
              )}
              {visibleTasks.map(task => {
                const recurringDefinition = (recurringDefinitionView || role === 'user' || RECURRING_CATEGORIES.has(categoryFilter)) && RECURRING_CATEGORIES.has(normalizeCategory(task.category));
                const due = getDueBadge(task.endDate, task.status);
                const scheduled = scheduleMap.get(task.taskId);
                const today = indiaTodayKey();
                const isRecurringOverdue = recurringDefinition && Boolean(task.recurringDueDate && task.recurringDueDate < today)
                  && ['Pending', 'In Progress', 'Shifted (Pending)', 'Shifted (In Progress)'].includes(task.recurringStatus || task.status);
                const isOverdue = isRecurringOverdue || task.status === 'Overdue' || (Boolean(task.endDate) && indiaDayOffset(today, indiaDateKey(task.endDate!)) < 0 && ['Pending Accept', 'In Progress', 'Delay Requested'].includes(task.status));
                const rowKey = `${task.taskId}-${task.dayKey || task.endDate || task.createdAt || ''}`;
                const bulkEligible = isBulkCompletable(task);
                return (
                  <tr
                    key={rowKey}
                    className={cn(
                      'cursor-pointer border-b border-gray-50 transition-all duration-150 hover:bg-gray-50',
                      task.status === 'Dead' && 'bg-red-50 hover:bg-red-100',
                      role === 'user' && task.priority === 'High' && 'border-l-2 border-l-rose-300 bg-rose-50/40 hover:bg-rose-50/80',
                    )}
                    onClick={() => openTask(task)}
                  >
                    {role === 'user' && (
                      <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                        {bulkEligible && (
                          <input
                            type="checkbox"
                            checked={bulkSelectedIds.has(task.taskId)}
                            onChange={() => toggleBulkSelected(task.taskId)}
                            className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500"
                          />
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs text-brand-600">{task.taskId}</span>
                    </td>
                    <td className="px-4 py-3 max-w-[240px]">
                      <p className="truncate text-gray-800 font-medium">{task.description}</p>
                      <p className="text-xs text-gray-400">
                        {CATEGORY_LABELS[normalizeCategory(task.category)] || 'Task'} - {task.department}
                        {task.createdByName ? ` • by ${task.createdByName}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-gray-700">{task.assignedToName}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className={cn('w-2 h-2 rounded-full', PRIORITY_DOT[task.priority])} />
                        <span className={cn('text-xs', role === 'user' && task.priority === 'High' ? 'font-semibold text-rose-700' : 'text-gray-600')}>{task.priority}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {recurringDefinition ? (task.recurringStatus ? (
                        <span className={cn('badge', isOverdue ? STATUS_COLORS.Overdue : task.recurringStatus === 'Pending' ? 'bg-amber-100 text-amber-700'
                          : STATUS_COLORS[(task.recurringStatus === 'Verified' ? 'Completed' : task.recurringStatus) as TaskSerialized['status']] || 'bg-gray-100 text-gray-700')}>
                          {isOverdue ? 'Overdue' : task.recurringStatus === 'Verified' ? 'Completed' : task.recurringStatus}
                        </span>
                      ) : <span className="text-gray-400">—</span>) : (() => {
                        const isRec = RECURRING_CATEGORIES.has(normalizeCategory(task.category));
                        const displayStatus = isOverdue ? 'Overdue' : (isRec && task.status === 'Verified' ? 'Completed' : task.status);
                        return <span className={cn('badge', STATUS_COLORS[displayStatus] || STATUS_COLORS[task.status])}>{displayStatus}</span>;
                      })()}
                    </td>
                    <td className="px-4 py-3">
                      {recurringDefinition ? (
                        <span className="badge bg-gray-100 text-gray-700">{normalizeCategory(task.category)}</span>
                      ) : ['Completed', 'Verified'].includes(task.status) ? (
                        (() => {
                          const isRec = RECURRING_CATEGORIES.has(normalizeCategory(task.category));
                          const displayStatus = isRec && task.status === 'Verified' ? 'Completed' : task.status;
                          return <span className={cn('badge text-[10px]', STATUS_COLORS[displayStatus])}>{displayStatus}</span>;
                        })()
                      ) : scheduled ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-semibold text-white">#{scheduled.rank}</span>
                          <span className={cn('badge text-[10px]', RISK_STYLES[scheduled.risk])}>
                            {scheduled.daysLeft !== null && scheduled.daysLeft < 0 ? `${Math.abs(scheduled.daysLeft)}d late` : RISK_LABELS[scheduled.risk]}
                          </span>
                          {scheduled.conflict && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-medium text-orange-700">
                              <AlertTriangle size={11} /> Conflict
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className={cn('badge text-[10px]', STATUS_COLORS[task.status])}>{task.status}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {recurringDefinition ? (
                        <span className="text-xs text-gray-700">{task.recurringDueDate ? formatDate(task.recurringDueDate) : '—'}</span>
                      ) : !task.endDate && ['Pending Accept', 'In Progress', 'Shifted (Pending Accept)', 'Shifted (In Progress)'].includes(task.status) ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 border border-amber-200/80">
                          <Calendar size={11} className="text-amber-500 shrink-0" /> Set Date
                        </span>
                      ) : (
                        <span className={cn('badge', role === 'user' && due.label === 'Due Today' ? 'bg-red-100 text-red-700' : due.color)}>{due.label}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <button
                          onClick={e => { e.stopPropagation(); if (RECURRING_CATEGORIES.has(normalizeCategory(task.category))) openTask(task); else setSelected(task); }}
                          className="text-xs text-brand-600 hover:underline font-medium"
                        >
                          View
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {((role === 'user' && categoryFilter === 'all') || (role === 'admin' && userFilter !== 'all')) && (
        <div className="-mt-5 mb-8 flex flex-wrap items-center justify-center gap-3 text-xs text-gray-500">
          {memberPageLoading ? (
            <span className="inline-flex items-center gap-2"><Loader2 size={13} className="animate-spin" /> Loading all matching tasks in small pages…</span>
          ) : memberPageError ? (
            <button type="button" className="btn-secondary" onClick={() => { memberLoadedScope.current = ''; setMemberPageLoaded(false); setMemberPageFirstLoaded(false); setMemberPageRefresh(value => value + 1); }}>Retry loading tasks</button>
          ) : memberPageLoaded ? (
            <span>All {role === 'user' ? 'your' : 'selected user’s'} tasks are loaded ({taskItems.length})</span>
          ) : null}
        </div>
      )}

      {selectedTask && (
        <TaskModal
          task={selectedTask}
          onClose={() => setSelected(null)}
          role={role}
          currentUid={currentUid}
          onUpdate={updateTask}
          onDelete={removeTask}
          users={users as any}
        />
      )}
    </>
  );
}
