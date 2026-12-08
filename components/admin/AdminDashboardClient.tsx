'use client';
import type { TaskAggregateCounts } from '@/lib/firebase/tasks';
import ServerLimitBanner from '@/components/shared/ServerLimitBanner';

import { useEffect, useState, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, Building2, Clock3, Loader2, X } from 'lucide-react';
import { cn, formatDate, STATUS_COLORS, normalizeBaseStatus } from '@/lib/utils';
import { indiaDateKey, indiaDayOffset, indiaTodayKey } from '@/lib/utils/indiaDate';
import TaskModal from '@/components/shared/TaskModal';
import {
  mergeTasksWithPending,
  takePendingCreatedTask,
} from '@/lib/utils/pendingCreatedTask';
import type { TaskSerialized } from '@/types';
import { deduplicateDepartments, matchDepartment, canonicalDepartment } from '@/lib/utils/departments';

type TaskFilter = 'all' | 'In Progress' | 'Completed' | 'Verified' | 'Overdue';
const ACTIVE_STATUSES = new Set(['Pending Accept', 'In Progress', 'Delay Requested', 'Dead Requested', 'Overdue', 'Dead']);
const NEW_ASSIGNMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

type TaskCounts = {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  verified: number;
  overdue: number;
};

// Create a zeroed task-count object for the dashboard, department, and user rollups.
function emptyCounts(): TaskCounts {
  return { total: 0, pending: 0, inProgress: 0, completed: 0, verified: 0, overdue: 0 };
}

function isOverdue(task: TaskSerialized): boolean {
  if (task.status === 'Overdue') return true;
  if (!task.endDate) return false;
  const norm = normalizeBaseStatus(task.status);
  if (norm !== 'Pending Accept' && norm !== 'In Progress' && norm !== 'Delay Requested') return false;
  const dueKey = indiaDateKey(task.endDate);
  const todayKey = indiaTodayKey();
  if (!dueKey || !todayKey) return false;
  return indiaDayOffset(todayKey, dueKey) < 0;
}

function mergeCounts(target: TaskCounts, source?: Partial<TaskCounts>) {
  if (!source) return;
  target.total += source.total || 0;
  target.pending += source.pending || 0;
  target.inProgress += source.inProgress || 0;
  target.completed += source.completed || 0;
  target.verified += source.verified || 0;
  target.overdue += source.overdue || 0;
}

// Add one task to a rollup, keeping every displayed status count consistent.
function addTaskToCounts(counts: TaskCounts, task: TaskSerialized) {
  counts.total += 1;
  const norm = normalizeBaseStatus(task.status);
  if (norm === 'Pending Accept' || norm === 'Pending') counts.pending += 1;
  if (norm === 'In Progress') counts.inProgress += 1;
  if (norm === 'Completed') counts.completed += 1;
  if (norm === 'Verified') counts.verified += 1;
  if (isOverdue(task)) counts.overdue += 1;
}

// Match a task to the currently selected dashboard status filter.
function matchesFilter(task: TaskSerialized, filter: TaskFilter) {
  if (filter === 'all') return true;
  if (filter === 'Overdue') return isOverdue(task);
  return task.status === filter || normalizeBaseStatus(task.status) === filter;
}

function getTimeAgo(iso: string) {
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

interface Props {
  currentUid: string;
  taskCounts: TaskAggregateCounts;
  users: any[];
  tasks: TaskSerialized[];
  departments: { id: string; name: string }[];
  readLimitReached?: boolean;
}

export default function AdminDashboardClient({ currentUid, taskCounts, users, tasks, departments: initialDepartments, readLimitReached }: Props) {
  const [taskItems, setTaskItems] = useState(tasks);
  const [limitHit, setLimitHit] = useState(Boolean(readLimitReached));
  const fetchedFilterKeys = useRef<Set<string>>(new Set());

  useEffect(() => {
    const handler = (e: any) => {
      if (e?.detail?.readLimitReached) setLimitHit(true);
      const scope = e?.detail?.scope;
      if (!scope || scope === 'tasks' || scope === 'all') {
        fetchedFilterKeys.current.clear();
      }
    };
    window.addEventListener('app-global-refresh', handler);
    return () => window.removeEventListener('app-global-refresh', handler);
  }, []);
  const [filter, setFilter]         = useState<TaskFilter>('all');
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<TaskSerialized | null>(null);
  const [deptFilter, setDeptFilter]  = useState<string>('all');
  const [mounted, setMounted] = useState(false);
  const [isFetchingTasks, setIsFetchingTasks] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const pending = takePendingCreatedTask(currentUid);
    setTaskItems(mergeTasksWithPending(tasks, pending));
  }, [tasks, currentUid]);


  // On-demand fetch 100 tasks for selected individual user, status filter, or department
  // and cache along with the initial 100 tasks fetched so no matching tasks are missed.
  useEffect(() => {
    const isFiltered = Boolean(selectedUser) || filter !== 'all' || deptFilter !== 'all' || Boolean(selectedDepartment);
    if (!isFiltered) return;

    const fetchKey = `user:${selectedUser || 'all'}|status:${filter}|dept:${selectedDepartment || deptFilter}`;
    if (fetchedFilterKeys.current.has(fetchKey)) return;
    fetchedFilterKeys.current.add(fetchKey);

    const controller = new AbortController();
    const params = new URLSearchParams({ filter: 'true', scope: 'all', limit: '100' });
    if (selectedUser) params.set('assignedTo', selectedUser);
    if (filter !== 'all') params.set('status', filter);
    if (selectedDepartment) params.set('department', selectedDepartment);
    else if (deptFilter !== 'all') params.set('department', deptFilter);

    setIsFetchingTasks(true);
    fetch('/api/tasks?' + params.toString(), { signal: controller.signal })
      .then(r => r.json())
      .then(json => {
        if (!controller.signal.aborted && json.success && Array.isArray(json.data) && json.data.length) {
          setTaskItems(current => {
            const rows = new Map(current.map(t => [t.taskId, t]));
            let changed = false;
            for (const task of json.data) {
              const prev = rows.get(task.taskId);
              if (!prev || prev.updatedAt !== task.updatedAt) {
                rows.set(task.taskId, task);
                changed = true;
              }
            }
            return changed ? Array.from(rows.values()) : current;
          });
        }
      })
      .catch(error => {
        if (error.name !== 'AbortError') {
          console.error('User/status task lookup failed', error);
          fetchedFilterKeys.current.delete(fetchKey);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsFetchingTasks(false);
        }
      });

    return () => controller.abort();
  }, [selectedUser, filter, deptFilter, selectedDepartment]);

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

  function handleTaskClick(task: TaskSerialized) {
    if (['Daily', 'Weekly', 'Monthly'].includes(task.category)) {
      const taskDate = (task.endDate || task.dayKey || task.startDate || '').slice(0, 10);
      const params = new URLSearchParams({ category: task.category, taskId: task.taskId });
      if (taskDate) params.set('date', taskDate);
      window.location.href = `/admin/checklist?${params.toString()}`;
      return;
    }
    setSelectedTask(task);
  }

  const departments = useMemo(() => {
    const rawDepartments = [
      ...initialDepartments.map(d => d.name),
      ...users.map((u: any) => u.department),
      ...taskItems.map(task => task.department),
    ];
    return ['all', ...deduplicateDepartments(rawDepartments)];
  }, [initialDepartments, taskItems, users]);

  const activeUsers = useMemo(() => users.filter((u: any) => u.isActive), [users]);

  const taskMetrics = useMemo(() => {
    const overall = emptyCounts();
    const byUser = new Map<string, TaskCounts>();
    const byDepartment = new Map<string, TaskCounts>();
    const tasksByUser = new Map<string, TaskSerialized[]>();

    for (const task of taskItems) {
      addTaskToCounts(overall, task);
      const userCounts = byUser.get(task.assignedTo) ?? emptyCounts();
      addTaskToCounts(userCounts, task);
      byUser.set(task.assignedTo, userCounts);
      const department = canonicalDepartment(task.department) || 'Unassigned';
      const departmentCounts = byDepartment.get(department) ?? emptyCounts();
      addTaskToCounts(departmentCounts, task);
      byDepartment.set(department, departmentCounts);
      const userTasks = tasksByUser.get(task.assignedTo) ?? [];
      userTasks.push(task);
      tasksByUser.set(task.assignedTo, userTasks);
    }

    const hasAggregateCounts = Boolean(taskCounts && taskCounts.total > 0);
    const finalOverall = hasAggregateCounts ? taskCounts : overall;
    const finalByUser = (hasAggregateCounts && Object.keys(taskCounts.byUser || {}).length > 0)
      ? new Map<string, TaskCounts>(Object.entries(taskCounts.byUser || {}))
      : byUser;
    const finalByDepartment = new Map<string, TaskCounts>();
    if (hasAggregateCounts && Object.keys(taskCounts.byDepartment || {}).length > 0) {
      for (const [deptName, counts] of Object.entries(taskCounts.byDepartment || {})) {
        const canon = canonicalDepartment(deptName) || deptName;
        const cur = finalByDepartment.get(canon) ?? emptyCounts();
        mergeCounts(cur, counts as any);
        finalByDepartment.set(canon, cur);
      }
    } else {
      byDepartment.forEach((counts, deptName) => {
        const canon = canonicalDepartment(deptName) || deptName;
        const cur = finalByDepartment.get(canon) ?? emptyCounts();
        mergeCounts(cur, counts);
        finalByDepartment.set(canon, cur);
      });
    }

    return {
      overall: finalOverall,
      byUser: finalByUser,
      byDepartment: finalByDepartment,
      tasksByUser,
    };
  }, [taskItems, taskCounts]);

  const departmentBlocks = useMemo(() => departments
    .filter(department => department !== 'all')
    .filter(department => deptFilter === 'all' || matchDepartment(department, deptFilter))
    .map(department => {
      const departmentUsers = activeUsers.filter((u: any) => matchDepartment(u.department, department));
      const visibleUsers = departmentUsers.filter((u: any) =>
        filter === 'all' || (() => { const counts = taskMetrics.byUser.get(u.uid) || emptyCounts();
          return filter === 'Completed' ? counts.completed + counts.verified > 0 : counts[({ 'In Progress': 'inProgress', 'Verified': 'verified', 'Overdue': 'overdue' } as const)[filter]] > 0; })()
      );

      const deptCounts = taskMetrics.byDepartment.get(canonicalDepartment(department))
        || taskMetrics.byDepartment.get(department)
        || emptyCounts();

      return {
        name: department,
        users: visibleUsers,
        totalUsers: departmentUsers.length,
        counts: {
          ...deptCounts,
          done: (deptCounts.completed ?? 0) + (deptCounts.verified ?? 0),
        },
      };
    })
    .filter(block => filter === 'all' || block.users.length > 0 || block.totalUsers > 0), [activeUsers, departments, deptFilter, filter, taskMetrics]);

  const selectedDepartmentBlock = selectedDepartment
    ? departmentBlocks.find(block => block.name === selectedDepartment)
    : null;

  const overallStats = {
    ...taskMetrics.overall,
    done: taskMetrics.overall.completed + taskMetrics.overall.verified,
  };

  const justAssignedTasks = useMemo(() =>
    taskItems
      .filter(task => ACTIVE_STATUSES.has(task.status))
      .sort((a, b) => (new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()) || a.taskId.localeCompare(b.taskId))
      .slice(0, 6),
    [taskItems]
  );

  return (
    <div className="p-4 sm:p-6 space-y-5 sm:space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Delegation Dashboard</h1>
          <p className="mt-0.5 text-sm text-gray-500">{activeUsers.length} active team members</p>
        </div>
      </div>

      {/* Overall stats */}
      <div className="surface-enter grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Total',       value: overallStats.total,      color: 'text-gray-700',   bg: 'bg-gray-50',   filter: 'all' as TaskFilter },
          { label: 'In Progress', value: overallStats.inProgress, color: 'text-blue-700',   bg: 'bg-blue-50',   filter: 'In Progress' as TaskFilter },
          { label: 'Overdue',     value: overallStats.overdue,    color: 'text-red-700',    bg: 'bg-red-50',    filter: 'Overdue' as TaskFilter },
          { label: 'Done',        value: overallStats.done,       color: 'text-green-700',  bg: 'bg-green-50',  filter: 'Completed' as TaskFilter },
        ].map(stat => (
          <button
            key={stat.label}
            type="button"
            onClick={() => { setSelectedUser(null); setSelectedDepartment(null); setFilter(stat.filter); }}
            className={cn(
              'card p-4 text-left border-0 hover:-translate-y-0.5 hover:shadow-card-hover',
              stat.bg,
              filter === stat.filter && 'ring-2 ring-brand-500',
            )}
          >
            <p className="text-2xl font-bold text-gray-900">{stat.value}</p>
            <p className={cn('text-xs font-medium mt-0.5', stat.color)}>{stat.label}</p>
          </button>
        ))}
      </div>

      {justAssignedTasks.length > 0 && (
        <section className="surface-enter">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Just assigned</p>
              <h2 className="text-base font-semibold text-gray-900">Newest active assignments</h2>
            </div>
            <span className="hidden rounded-full bg-white px-3 py-1 text-xs font-medium text-gray-500 shadow-card sm:inline-flex">
              Latest {justAssignedTasks.length}
            </span>
          </div>

          <div className="flex overflow-x-auto snap-x snap-mandatory gap-3 pb-2 sm:grid sm:grid-cols-2 xl:grid-cols-3 sm:overflow-visible sm:pb-0 scrollbar-thin">
            {justAssignedTasks.map(task => {
              const createdAtMs = new Date(task.createdAt).getTime();
              const isFresh = Date.now() - createdAtMs <= NEW_ASSIGNMENT_WINDOW_MS;
              return (
                <button
                  key={task.taskId}
                  type="button"
                  onClick={() => handleTaskClick(task)}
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
                    <p className="line-clamp-2 text-sm font-semibold leading-5 text-gray-900">{task.description}</p>
                    <p className="mt-2 truncate text-xs text-gray-400">
                      {task.assignedToName} - {task.department || 'No department'}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 text-xs text-gray-500">
                      <Clock3 size={13} />
                      <span>{formatDate(task.endDate)}</span>
                    </div>
                    <ArrowRight size={15} className="text-gray-300 transition-transform group-hover:translate-x-0.5 group-hover:text-brand-600" />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Filters */}
      <div className="surface-enter flex flex-wrap gap-2 items-center">
        {/* Status filter */}
        <div className="flex gap-1.5 flex-wrap">
          {(['all', 'In Progress', 'Completed', 'Verified', 'Overdue'] as TaskFilter[]).map(f => (
            <button
              key={f}
              onClick={() => { setSelectedUser(null); setSelectedDepartment(null); setFilter(f); }}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-medium transition-colors',
                filter === f
                  ? 'bg-brand-600 text-white'
                  : 'bg-white border border-gray-200 text-gray-600 hover:bg-gray-50',
              )}
            >
              {f === 'all' ? 'All Tasks' : f}
            </button>
          ))}
        </div>

        <div className="w-full sm:w-auto sm:ml-auto">
          <select
            value={deptFilter}
            className="input py-1.5 text-xs w-full sm:w-auto"
            onChange={e => { setSelectedUser(null); setSelectedDepartment(null); setDeptFilter(e.target.value); }}
          >
            {departments.map(d => (
              <option key={d} value={d}>{d === 'all' ? 'All Departments' : d}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Department blocks */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {departmentBlocks.length === 0 && (
          <div className="card p-10 text-center text-sm text-gray-400 md:col-span-2 xl:col-span-3">
            No department blocks match this filter
          </div>
        )}

        {departmentBlocks.map(block => (
          <button
            key={block.name}
            type="button"
            onClick={() => { setSelectedUser(null); setSelectedDepartment(block.name); }}
            className="card flex sm:min-h-[190px] flex-col justify-between p-4 sm:p-5 text-left hover:-translate-y-0.5 hover:shadow-card-hover focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                  <Building2 size={18} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-gray-900">{block.name}</h2>
                  <p className="text-xs text-gray-400">{block.totalUsers} active team members</p>
                </div>
              </div>
              <span className="rounded-full bg-gray-50 px-2.5 py-1 text-[10px] font-medium text-gray-500">
                Tap to open
              </span>
            </div>

            <div className="mt-4 sm:mt-5 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { label: 'Total', value: block.counts.total, color: 'text-gray-700' },
                { label: 'Active', value: block.counts.inProgress, color: 'text-blue-700' },
                { label: 'Done', value: block.counts.done, color: 'text-green-700' },
                { label: 'OD', value: block.counts.overdue, color: 'text-red-700' },
              ].map(item => (
                <div key={item.label} className="rounded-lg bg-gray-50 px-2 py-2 text-center">
                  <p className={cn('text-sm font-bold', item.color)}>{item.value}</p>
                  <p className="text-[10px] text-gray-400">{item.label}</p>
                </div>
              ))}
            </div>
          </button>
        ))}
      </div>

      {/* Department users modal */}
      {selectedDepartmentBlock && mounted && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4 w-screen h-screen">
          <div className="max-h-[90vh] sm:max-h-[86vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 sm:gap-4 border-b border-gray-100 px-4 py-3.5 sm:px-5 sm:py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                  <Building2 size={18} />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-gray-900">{selectedDepartmentBlock.name}</h2>
                  <p className="text-xs text-gray-400">
                    {selectedDepartmentBlock.totalUsers} active team members
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => { setSelectedDepartment(null); setSelectedUser(null); }}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100 hover:text-gray-700"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 border-b border-gray-100 px-4 py-3 sm:px-5 sm:py-4">
              {[
                { label: 'Total', value: selectedDepartmentBlock.counts.total, color: 'text-gray-700' },
                { label: 'In Progress', value: selectedDepartmentBlock.counts.inProgress, color: 'text-blue-700' },
                { label: 'Done', value: selectedDepartmentBlock.counts.done, color: 'text-green-700' },
                { label: 'OD', value: selectedDepartmentBlock.counts.overdue, color: 'text-red-700' },
              ].map(item => (
                <div key={item.label} className="rounded-lg bg-gray-50 px-2 py-2 text-center">
                  <p className={cn('text-sm font-bold', item.color)}>{item.value}</p>
                  <p className="text-[10px] text-gray-400">{item.label}</p>
                </div>
              ))}
            </div>

            <div className="max-h-[calc(86vh-73px)] divide-y divide-gray-100 overflow-y-auto">
              {selectedDepartmentBlock.users.length === 0 && (
                <div className="px-5 py-10 text-center text-sm text-gray-400">No users in this department</div>
              )}

              {selectedDepartmentBlock.users.map((user: any) => {
                const counts = taskMetrics.byUser.get(user.uid) ?? emptyCounts();
                const userTasks = (taskMetrics.tasksByUser.get(user.uid) ?? []).filter(task => matchesFilter(task, filter));
                const isSelected = selectedUser === user.uid;

                return (
                  <div key={user.uid} className="transition-colors">
                    <button
                      type="button"
                      onClick={() => setSelectedUser(isSelected ? null : user.uid)}
                      className={cn(
                        'flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors',
                        isSelected ? 'bg-brand-50/40' : 'hover:bg-gray-50/70',
                      )}
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gray-100 text-xs font-semibold text-gray-700">
                          {user.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-gray-900">{user.name}</p>
                          <p className="text-[11px] text-gray-400 capitalize">{user.role || 'Member'}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {[
                          { label: 'Total', value: counts.total, color: 'text-gray-700' },
                          { label: 'In Progress', value: counts.inProgress, color: 'text-blue-700' },
                          { label: 'Done', value: counts.completed + counts.verified, color: 'text-green-700' },
                          { label: 'OD', value: counts.overdue, color: 'text-red-700' },
                        ].map(item => (
                          <div key={item.label} className="rounded-lg bg-white px-2 py-1.5 text-center shadow-sm ring-1 ring-gray-100">
                            <p className={cn('text-sm font-bold', item.color)}>{item.value}</p>
                            <p className="text-[9px] text-gray-400">{item.label}</p>
                          </div>
                        ))}
                      </div>
                    </button>

                    {isSelected && userTasks.length > 0 && (
                      <div className="space-y-1.5 bg-gray-50 px-5 pb-4">
                        {userTasks.map(task => (
                          <button
                            key={task.taskId}
                            type="button"
                            onClick={() => handleTaskClick(task)}
                            className="flex w-full items-start gap-2 rounded-lg bg-white p-3 text-left hover:bg-gray-100"
                          >
                            <div className={cn('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full',
                              task.priority === 'High' ? 'bg-red-500' :
                              task.priority === 'Medium' ? 'bg-yellow-500' : 'bg-green-500'
                            )} />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium text-gray-700">{task.description}</p>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10px] text-gray-400">{task.taskId}</span>
                                {task.createdByName && (
                                  <span className="text-[10px] text-gray-400">by {task.createdByName}</span>
                                )}
                                <span className={cn('badge text-[10px] py-0', STATUS_COLORS[task.status])}>
                                  {['daily', 'weekly', 'monthly'].includes(String(task.category || '').toLowerCase()) && task.status === 'Verified' ? 'Completed' : task.status}
                                </span>
                                {task.endDate && (
                                  <span className="text-[10px] text-gray-400">
                                    Due {formatDate(task.delayedDate || task.endDate)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <ArrowRight size={13} className="mt-1 text-gray-300" />
                          </button>
                        ))}
                      </div>
                    )}

                    {isSelected && userTasks.length === 0 && (
                      <div className="bg-gray-50 px-5 pb-4 text-xs text-gray-400">
                        {isFetchingTasks ? (
                          <div className="flex items-center gap-2 py-2">
                            <Loader2 size={13} className="animate-spin text-brand-600" />
                            <span>Loading tasks from server...</span>
                          </div>
                        ) : (
                          'No tasks for this filter'
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Task detail modal */}
      {selectedTask && (
        <TaskModal
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
          role="admin"
          currentUid={currentUid}
          onUpdate={updateTask}
          onDelete={removeTask}
          users={users}
        />
      )}
    </div>
  );
}
