'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  User,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useConfirmDialog } from '@/components/shared/ConfirmDialog';
import { cn, formatDate, PRIORITY_DOT, STATUS_COLORS } from '@/lib/utils';
import type { RecurringTemplate } from '@/lib/cloudflare/recurring';
import type { TaskSerialized } from '@/types';
import {
  buildChecklistTasklistPdf,
  buildOneTimeTasklistPdf,
  formatOneTimeDisplayStatus,
  formatRecurringSchedule,
  getTemplateDisplayText,
  normalizeTemplateCategory,
  type OneTimeStatusGroup,
} from '@/lib/utils/checklistTasklistPdf';

export interface TasklistUserOption {
  uid: string;
  name: string;
  department: string;
  role?: string;
  isActive?: boolean;
}

type TaskMode = 'recurring' | 'oneTime';
type CategoryFilter = 'All' | 'Daily' | 'Weekly' | 'Monthly';

interface RecurringCacheEntry {
  templates: RecurringTemplate[];
  fetchedAt: number;
}

interface OneTimeGroupCacheEntry {
  tasks: TaskSerialized[];
  fetchedAt: number;
}

// Module-level caches persist across sidebar tab switches and user switches.
const userTasklistCache = new Map<string, RecurringCacheEntry>();
const userOneTimeGroupCache = new Map<string, OneTimeGroupCacheEntry>();
let rememberedUserUid = '';
let rememberedMode: TaskMode = 'recurring';

function oneTimeCacheKey(uid: string, group: OneTimeStatusGroup): string {
  return `${uid}::${group}`;
}

const CATEGORY_ORDER: Record<'Daily' | 'Weekly' | 'Monthly', number> = {
  Daily: 0,
  Weekly: 1,
  Monthly: 2,
};

const CATEGORY_BADGE_STYLES: Record<'Daily' | 'Weekly' | 'Monthly', string> = {
  Daily: 'bg-blue-50 text-blue-700 border-blue-200',
  Weekly: 'bg-purple-50 text-purple-700 border-purple-200',
  Monthly: 'bg-amber-50 text-amber-700 border-amber-200',
};

const ONE_TIME_STATUS_OPTIONS: Array<{
  key: OneTimeStatusGroup;
  label: string;
  pillStyle: string;
}> = [
  { key: 'pending', label: 'Pending', pillStyle: 'border-blue-200 bg-blue-50/70 text-blue-700' },
  { key: 'completed', label: 'Completed', pillStyle: 'border-emerald-200 bg-emerald-50/70 text-emerald-700' },
  { key: 'dead', label: 'Dead', pillStyle: 'border-red-200 bg-red-50/70 text-red-700' },
  { key: 'shifted', label: 'Shifted', pillStyle: 'border-amber-200 bg-amber-50/70 text-amber-700' },
];

const PAGE_SIZE = 20;

async function parseJsonResponse(res: Response) {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const text = await res.text().catch(() => '');
    throw new Error(
      text.trim().startsWith('<')
        ? 'Received an HTML page instead of API JSON (check if another dev server is running on this port).'
        : `Unexpected response (${res.status})`,
    );
  }
  return res.json();
}

async function fetchTasksForStatusParam(uid: string, statusParam: string): Promise<TaskSerialized[]> {
  const params = new URLSearchParams({
    filter: 'true',
    export: 'true',
    limit: '5000',
    excludeRecurring: 'true',
    assignedTo: uid,
    status: statusParam,
  });
  const res = await fetch(`/api/tasks?${params.toString()}`);
  const payload = await parseJsonResponse(res);
  if (!res.ok || !payload.success) {
    throw new Error(payload.error || `Failed to load ${statusParam} tasks`);
  }
  return Array.isArray(payload.data) ? payload.data : [];
}

async function fetchOneTimeGroup(uid: string, group: OneTimeStatusGroup): Promise<TaskSerialized[]> {
  if (group === 'pending') {
    const [pendingAccept, inProgress, overdue] = await Promise.all([
      fetchTasksForStatusParam(uid, 'Pending Accept'),
      fetchTasksForStatusParam(uid, 'In Progress'),
      fetchTasksForStatusParam(uid, 'Overdue'),
    ]);
    const byId = new Map<string, TaskSerialized>();
    for (const t of [...pendingAccept, ...inProgress, ...overdue]) {
      byId.set(t.taskId, t);
    }
    return Array.from(byId.values());
  }
  if (group === 'completed') {
    return fetchTasksForStatusParam(uid, 'Completed');
  }
  if (group === 'dead') {
    return fetchTasksForStatusParam(uid, 'Dead');
  }
  return fetchTasksForStatusParam(uid, 'Shifted');
}

export default function ChecklistTasklistClient({
  users,
}: {
  users: TasklistUserOption[];
}) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const sortedUsers = useMemo(
    () =>
      users
        .filter(u => u.isActive !== false && u.name.trim())
        .map(u => ({ ...u, name: u.name.trim() }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [users],
  );

  const [selectedUserUid, setSelectedUserUid] = useState<string>(() => rememberedUserUid);
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<TaskMode>(() => rememberedMode);

  // Recurring state
  const [templates, setTemplates] = useState<RecurringTemplate[]>(() =>
    rememberedUserUid ? (userTasklistCache.get(rememberedUserUid)?.templates ?? []) : [],
  );
  const [loadingRecurring, setLoadingRecurring] = useState(false);
  const [recurringFetchedAt, setRecurringFetchedAt] = useState<number | null>(() =>
    rememberedUserUid ? (userTasklistCache.get(rememberedUserUid)?.fetchedAt ?? null) : null,
  );
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');
  const [recurringSearch, setRecurringSearch] = useState('');
  const [recurringPage, setRecurringPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [editingTemplate, setEditingTemplate] = useState<RecurringTemplate | null>(null);
  const [editDescText, setEditDescText] = useState('');
  const [savingEditDesc, setSavingEditDesc] = useState(false);
  const [deletingSelected, setDeletingSelected] = useState(false);

  // One Time state (per status group, lazy fetched & cached)
  const [statusGroups, setStatusGroups] = useState<Set<OneTimeStatusGroup>>(
    () => new Set<OneTimeStatusGroup>(['pending']),
  );
  const [oneTimeByGroup, setOneTimeByGroup] = useState<Partial<Record<OneTimeStatusGroup, TaskSerialized[]>>>(() => {
    if (!rememberedUserUid) return {};
    const initial: Partial<Record<OneTimeStatusGroup, TaskSerialized[]>> = {};
    for (const opt of ONE_TIME_STATUS_OPTIONS) {
      const cached = userOneTimeGroupCache.get(oneTimeCacheKey(rememberedUserUid, opt.key));
      if (cached) initial[opt.key] = cached.tasks;
    }
    return initial;
  });
  const [loadingOneTimeGroups, setLoadingOneTimeGroups] = useState<Set<OneTimeStatusGroup>>(new Set());
  const [oneTimeFetchedAt, setOneTimeFetchedAt] = useState<number | null>(() => {
    if (!rememberedUserUid) return null;
    return userOneTimeGroupCache.get(oneTimeCacheKey(rememberedUserUid, 'pending'))?.fetchedAt ?? null;
  });
  const [oneTimeSearch, setOneTimeSearch] = useState('');
  const [oneTimePage, setOneTimePage] = useState(1);
  const [selectedOneTimeIds, setSelectedOneTimeIds] = useState<Set<string>>(new Set());

  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const selectedUser = useMemo(
    () => sortedUsers.find(u => u.uid === selectedUserUid) || null,
    [sortedUsers, selectedUserUid],
  );

  const filteredUserOptions = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return sortedUsers;
    return sortedUsers.filter(
      u =>
        u.name.toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q),
    );
  }, [sortedUsers, userSearch]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setUserDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  async function loadTemplatesForUser(user: TasklistUserOption, bypassCache = false) {
    const cacheKey = user.uid;
    if (!bypassCache) {
      const cached = userTasklistCache.get(cacheKey);
      if (cached) {
        setTemplates(cached.templates);
        setRecurringFetchedAt(cached.fetchedAt);
        return;
      }
    }

    setLoadingRecurring(true);
    try {
      const params = new URLSearchParams({
        assignedTo: user.uid,
        assignedToName: user.name,
        isActive: 'true',
      });
      const res = await fetch(`/api/recurring/templates?${params.toString()}`);
      const payload = await res.json();
      if (!res.ok || !payload.success) {
        throw new Error(payload.error || 'Failed to load recurring tasks');
      }

      const list: RecurringTemplate[] = Array.isArray(payload.data)
        ? payload.data.filter((t: RecurringTemplate) => t.isActive !== false && !t.metadata?.deleted)
        : [];

      list.sort((a, b) => {
        const catDiff =
          CATEGORY_ORDER[normalizeTemplateCategory(a.category)] -
          CATEGORY_ORDER[normalizeTemplateCategory(b.category)];
        if (catDiff !== 0) return catDiff;
        return a.id.localeCompare(b.id);
      });

      const entry: RecurringCacheEntry = { templates: list, fetchedAt: Date.now() };
      userTasklistCache.set(cacheKey, entry);
      setTemplates(list);
      setRecurringFetchedAt(entry.fetchedAt);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load recurring tasks');
      setTemplates([]);
    } finally {
      setLoadingRecurring(false);
    }
  }

  async function loadOneTimeStatusGroup(
    user: TasklistUserOption,
    group: OneTimeStatusGroup,
    bypassCache = false,
  ) {
    const key = oneTimeCacheKey(user.uid, group);
    if (!bypassCache) {
      const cached = userOneTimeGroupCache.get(key);
      if (cached) {
        setOneTimeByGroup(prev => ({ ...prev, [group]: cached.tasks }));
        setOneTimeFetchedAt(cached.fetchedAt);
        return;
      }
    }

    setLoadingOneTimeGroups(prev => {
      const next = new Set(prev);
      next.add(group);
      return next;
    });

    try {
      const tasks = await fetchOneTimeGroup(user.uid, group);
      const entry: OneTimeGroupCacheEntry = { tasks, fetchedAt: Date.now() };
      userOneTimeGroupCache.set(key, entry);
      setOneTimeByGroup(prev => ({ ...prev, [group]: tasks }));
      setOneTimeFetchedAt(entry.fetchedAt);
    } catch (err: any) {
      toast.error(err.message || `Failed to load ${group} tasks`);
    } finally {
      setLoadingOneTimeGroups(prev => {
        const next = new Set(prev);
        next.delete(group);
        return next;
      });
    }
  }

  // On return to the tab with a remembered user, ensure their active mode data is loaded if missing from cache.
  useEffect(() => {
    if (!selectedUser) return;
    if (mode === 'recurring' && !userTasklistCache.has(selectedUser.uid)) {
      void loadTemplatesForUser(selectedUser, false);
    } else if (mode === 'oneTime') {
      for (const group of Array.from(statusGroups)) {
        if (!userOneTimeGroupCache.has(oneTimeCacheKey(selectedUser.uid, group))) {
          void loadOneTimeStatusGroup(selectedUser, group, false);
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function hydrateCachedOneTimeForUser(uid: string) {
    const cachedGroups: Partial<Record<OneTimeStatusGroup, TaskSerialized[]>> = {};
    let latestTs: number | null = null;
    for (const opt of ONE_TIME_STATUS_OPTIONS) {
      const entry = userOneTimeGroupCache.get(oneTimeCacheKey(uid, opt.key));
      if (entry) {
        cachedGroups[opt.key] = entry.tasks;
        if (!latestTs || entry.fetchedAt > latestTs) latestTs = entry.fetchedAt;
      }
    }
    setOneTimeByGroup(cachedGroups);
    setOneTimeFetchedAt(latestTs);
  }

  function handleSelectUser(user: TasklistUserOption) {
    rememberedUserUid = user.uid;
    setSelectedUserUid(user.uid);
    setUserDropdownOpen(false);
    setUserSearch('');

    // Reset filters/selections
    setCategoryFilter('All');
    setRecurringSearch('');
    setRecurringPage(1);
    setSelectedIds(new Set());

    setStatusGroups(new Set<OneTimeStatusGroup>(['pending']));
    setOneTimeSearch('');
    setOneTimePage(1);
    setSelectedOneTimeIds(new Set());
    hydrateCachedOneTimeForUser(user.uid);

    if (mode === 'oneTime') {
      void loadOneTimeStatusGroup(user, 'pending', false);
    }
    void loadTemplatesForUser(user, false);
  }

  function handleClearUser() {
    rememberedUserUid = '';
    setSelectedUserUid('');
    setTemplates([]);
    setRecurringFetchedAt(null);
    setCategoryFilter('All');
    setRecurringSearch('');
    setRecurringPage(1);
    setSelectedIds(new Set());

    setOneTimeByGroup({});
    setOneTimeFetchedAt(null);
    setStatusGroups(new Set<OneTimeStatusGroup>(['pending']));
    setOneTimeSearch('');
    setOneTimePage(1);
    setSelectedOneTimeIds(new Set());
  }

  function handleSwitchMode(nextMode: TaskMode) {
    rememberedMode = nextMode;
    setMode(nextMode);
    if (nextMode === 'oneTime' && selectedUser) {
      // Only fetch Pending (default checked) or whichever groups are currently checked if not cached
      for (const group of Array.from(statusGroups)) {
        void loadOneTimeStatusGroup(selectedUser, group, false);
      }
    }
  }

  // --- Recurring Calculations ---
  const counts = useMemo(() => {
    let daily = 0;
    let weekly = 0;
    let monthly = 0;
    for (const t of templates) {
      const cat = normalizeTemplateCategory(t.category);
      if (cat === 'Daily') daily++;
      else if (cat === 'Weekly') weekly++;
      else monthly++;
    }
    return { total: templates.length, daily, weekly, monthly };
  }, [templates]);

  const filteredTemplates = useMemo(() => {
    const q = recurringSearch.trim().toLowerCase();
    return templates.filter(t => {
      const cat = normalizeTemplateCategory(t.category);
      if (categoryFilter !== 'All' && cat !== categoryFilter) return false;
      if (!q) return true;
      const text = getTemplateDisplayText(t).toLowerCase();
      const schedule = formatRecurringSchedule(t).toLowerCase();
      return (
        t.id.toLowerCase().includes(q) ||
        text.includes(q) ||
        schedule.includes(q) ||
        (t.department || '').toLowerCase().includes(q)
      );
    });
  }, [templates, categoryFilter, recurringSearch]);

  const recurringTotalPages = Math.max(1, Math.ceil(filteredTemplates.length / PAGE_SIZE));
  const safeRecurringPage = Math.min(recurringPage, recurringTotalPages);

  useEffect(() => {
    if (recurringPage !== safeRecurringPage) setRecurringPage(safeRecurringPage);
  }, [recurringPage, safeRecurringPage]);

  const paginatedTemplates = useMemo(() => {
    const start = (safeRecurringPage - 1) * PAGE_SIZE;
    return filteredTemplates.slice(start, start + PAGE_SIZE);
  }, [filteredTemplates, safeRecurringPage]);

  const recurringPageAllSelected =
    paginatedTemplates.length > 0 && paginatedTemplates.every(t => selectedIds.has(t.id));
  const recurringPageSomeSelected =
    paginatedTemplates.some(t => selectedIds.has(t.id)) && !recurringPageAllSelected;

  function toggleRecurringRow(id: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleRecurringPage() {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (recurringPageAllSelected) {
        for (const t of paginatedTemplates) next.delete(t.id);
      } else {
        for (const t of paginatedTemplates) next.add(t.id);
      }
      return next;
    });
  }

  function selectByCategoryAcrossAllPages(target: CategoryFilter) {
    if (target === 'All') {
      setSelectedIds(new Set(templates.map(t => t.id)));
      return;
    }
    setSelectedIds(
      new Set(
        templates
          .filter(t => normalizeTemplateCategory(t.category) === target)
          .map(t => t.id),
      ),
    );
  }

  function selectAllFilteredRecurring() {
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const t of filteredTemplates) next.add(t.id);
      return next;
    });
  }

  const downloadRecurringTasks = useMemo(() => {
    if (selectedIds.size > 0) {
      return templates.filter(t => selectedIds.has(t.id));
    }
    return filteredTemplates;
  }, [templates, filteredTemplates, selectedIds]);

  const recurringScopeLabel = useMemo(() => {
    if (selectedIds.size > 0) {
      if (selectedIds.size === templates.length) return 'All Tasks';
      const cats = new Set(downloadRecurringTasks.map(t => normalizeTemplateCategory(t.category)));
      if (cats.size === 1) {
        const onlyCat = Array.from(cats)[0];
        const catTotal =
          onlyCat === 'Daily' ? counts.daily : onlyCat === 'Weekly' ? counts.weekly : counts.monthly;
        if (downloadRecurringTasks.length === catTotal) return `${onlyCat} Tasks`;
      }
      return `Selected Tasks (${selectedIds.size})`;
    }
    return categoryFilter === 'All' ? 'All Tasks' : `${categoryFilter} Tasks`;
  }, [selectedIds.size, templates.length, downloadRecurringTasks, counts, categoryFilter]);

  // --- One Time Calculations ---
  const activeOneTimeTasks = useMemo(() => {
    const byId = new Map<string, TaskSerialized>();
    for (const opt of ONE_TIME_STATUS_OPTIONS) {
      if (!statusGroups.has(opt.key)) continue;
      for (const t of oneTimeByGroup[opt.key] || []) {
        byId.set(t.taskId, t);
      }
    }
    return Array.from(byId.values());
  }, [oneTimeByGroup, statusGroups]);

  const filteredOneTime = useMemo(() => {
    const q = oneTimeSearch.trim().toLowerCase();
    if (!q) return activeOneTimeTasks;
    return activeOneTimeTasks.filter(
      t =>
        t.taskId.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q) ||
        (t.status || '').toLowerCase().includes(q) ||
        (t.department || '').toLowerCase().includes(q),
    );
  }, [activeOneTimeTasks, oneTimeSearch]);

  const oneTimeTotalPages = Math.max(1, Math.ceil(filteredOneTime.length / PAGE_SIZE));
  const safeOneTimePage = Math.min(oneTimePage, oneTimeTotalPages);

  useEffect(() => {
    if (oneTimePage !== safeOneTimePage) setOneTimePage(safeOneTimePage);
  }, [oneTimePage, safeOneTimePage]);

  const paginatedOneTime = useMemo(() => {
    const start = (safeOneTimePage - 1) * PAGE_SIZE;
    return filteredOneTime.slice(start, start + PAGE_SIZE);
  }, [filteredOneTime, safeOneTimePage]);

  const oneTimePageAllSelected =
    paginatedOneTime.length > 0 && paginatedOneTime.every(t => selectedOneTimeIds.has(t.taskId));
  const oneTimePageSomeSelected =
    paginatedOneTime.some(t => selectedOneTimeIds.has(t.taskId)) && !oneTimePageAllSelected;

  function toggleStatusGroup(group: OneTimeStatusGroup) {
    const willCheck = !statusGroups.has(group);
    setStatusGroups(prev => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
    setOneTimePage(1);
    setSelectedOneTimeIds(new Set());

    if (willCheck && selectedUser) {
      void loadOneTimeStatusGroup(selectedUser, group, false);
    }
  }

  function toggleOneTimeRow(taskId: string) {
    setSelectedOneTimeIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function toggleOneTimePage() {
    setSelectedOneTimeIds(prev => {
      const next = new Set(prev);
      if (oneTimePageAllSelected) {
        for (const t of paginatedOneTime) next.delete(t.taskId);
      } else {
        for (const t of paginatedOneTime) next.add(t.taskId);
      }
      return next;
    });
  }

  function selectAllFilteredOneTime() {
    setSelectedOneTimeIds(new Set(filteredOneTime.map(t => t.taskId)));
  }

  const downloadOneTimeTasks = useMemo(() => {
    if (selectedOneTimeIds.size > 0) {
      return activeOneTimeTasks.filter(t => selectedOneTimeIds.has(t.taskId));
    }
    return filteredOneTime;
  }, [activeOneTimeTasks, filteredOneTime, selectedOneTimeIds]);

  const oneTimeScopeLabel = useMemo(() => {
    if (selectedOneTimeIds.size > 0) {
      return `Selected Tasks (${selectedOneTimeIds.size})`;
    }
    const activeLabels = ONE_TIME_STATUS_OPTIONS.filter(opt => statusGroups.has(opt.key)).map(opt => opt.label);
    return activeLabels.length > 0 ? activeLabels.join(', ') : 'No Status Selected';
  }, [selectedOneTimeIds.size, statusGroups]);

  // --- PDF Download Handlers ---
  async function handleDownloadRecurringPdf() {
    if (!selectedUser) return;
    if (downloadRecurringTasks.length === 0) {
      toast.error('No recurring tasks selected to download');
      return;
    }

    setDownloadingPdf(true);
    try {
      const pdfBytes = await buildChecklistTasklistPdf({
        userName: selectedUser.name,
        department: selectedUser.department,
        scopeLabel: recurringScopeLabel,
        tasks: downloadRecurringTasks,
      });

      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = selectedUser.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const safeScope = recurringScopeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      a.href = url;
      a.download = `task-list-recurring-${safeName}-${safeScope}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded PDF with ${downloadRecurringTasks.length} recurring task${downloadRecurringTasks.length === 1 ? '' : 's'}`);
    } catch (err: any) {
      console.error('PDF export failed:', err);
      toast.error(err?.message || 'Failed to generate PDF');
    } finally {
      setDownloadingPdf(false);
    }
  }

  // Clears every pending/not-yet-done occurrence for the selected recurring tasks — same
  // underlying endpoint the Checklist page's own delete already uses (mode: 'whole'),
  // just with no date picker: a far-past sentinel date means "regardless of date", so
  // completed/verified history is untouched but every pending occurrence, past or future,
  // goes. This also deactivates the template itself (stops generating new occurrences),
  // matching how "delete" already behaves for a recurring task elsewhere in this app.
  async function handleDeleteSelected() {
    if (selectedIds.size === 0 || deletingSelected) return;
    const templateIds = Array.from(selectedIds);
    const confirmed = await confirm({
      title: 'Delete recurring tasks',
      message: `Delete ${templateIds.length} recurring task${templateIds.length === 1 ? '' : 's'}? ` +
        'Every pending (not yet done) occurrence will be removed and the task will stop recurring. Completed history is kept.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed) return;
    setDeletingSelected(true);
    try {
      const res = await fetch('/api/checklist/batch-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'whole', templateIds, startDate: '2020-01-01' }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Failed to delete selected tasks');
      setTemplates(prev => {
        const next = prev.filter(t => !selectedIds.has(t.id));
        if (selectedUser) userTasklistCache.set(selectedUser.uid, { templates: next, fetchedAt: Date.now() });
        return next;
      });
      setSelectedIds(new Set());
      toast.success(`Deleted ${payload.data?.deleted ?? templateIds.length} recurring task${templateIds.length === 1 ? '' : 's'}`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to delete selected tasks');
    } finally {
      setDeletingSelected(false);
    }
  }

  async function handleDownloadOneTimePdf() {
    if (!selectedUser) return;
    if (downloadOneTimeTasks.length === 0) {
      toast.error('No one time tasks selected to download');
      return;
    }

    setDownloadingPdf(true);
    try {
      const pdfBytes = await buildOneTimeTasklistPdf({
        userName: selectedUser.name,
        department: selectedUser.department,
        scopeLabel: oneTimeScopeLabel,
        tasks: downloadOneTimeTasks,
      });

      const blob = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = selectedUser.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const safeScope = oneTimeScopeLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      a.href = url;
      a.download = `task-list-onetime-${safeName}-${safeScope}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`Downloaded PDF with ${downloadOneTimeTasks.length} one time task${downloadOneTimeTasks.length === 1 ? '' : 's'}`);
    } catch (err: any) {
      console.error('One Time PDF export failed:', err);
      toast.error(err?.message || 'Failed to generate PDF');
    } finally {
      setDownloadingPdf(false);
    }
  }

  const allFilteredRecurringSelected =
    filteredTemplates.length > 0 && filteredTemplates.every(t => selectedIds.has(t.id));
  const allFilteredOneTimeSelected =
    filteredOneTime.length > 0 && filteredOneTime.every(t => selectedOneTimeIds.has(t.taskId));

  const loadingOneTime = loadingOneTimeGroups.size > 0;
  const activeFetchedAt = mode === 'recurring' ? recurringFetchedAt : oneTimeFetchedAt;
  const activeLoading = mode === 'recurring' ? loadingRecurring : loadingOneTime;

  return (
    <div className="space-y-6">
      {confirmDialog}
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Task List</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Select a team member to view their Recurring or One Time tasks and export selected tasks to PDF.
          </p>
        </div>
      </div>

      {/* User Selection Card */}
      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-xs">
        <div className="flex flex-col md:flex-row md:items-end gap-3 justify-between">
          <div className="w-full md:max-w-md" ref={dropdownRef}>
            <label className="block text-xs font-semibold uppercase tracking-wider text-gray-500 mb-1.5">
              Select Team Member
            </label>
            <div className="relative">
              <button
                type="button"
                onClick={() => setUserDropdownOpen(prev => !prev)}
                className={cn(
                  'w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm bg-white border rounded-xl text-left transition',
                  userDropdownOpen
                    ? 'border-brand-500 ring-2 ring-brand-100'
                    : 'border-gray-200 hover:border-gray-300',
                )}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <User size={16} className="text-gray-400 shrink-0" />
                  {selectedUser ? (
                    <span className="truncate font-medium text-gray-900">
                      {selectedUser.name}
                      {selectedUser.department ? (
                        <span className="text-gray-400 font-normal"> · {selectedUser.department}</span>
                      ) : null}
                    </span>
                  ) : (
                    <span className="text-gray-400">Choose a user to load their tasks...</span>
                  )}
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  {selectedUser && (
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label="Clear selected user"
                      onClick={e => {
                        e.stopPropagation();
                        handleClearUser();
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.stopPropagation();
                          handleClearUser();
                        }
                      }}
                      className="p-0.5 rounded hover:bg-gray-100 text-gray-400 hover:text-gray-600"
                    >
                      <X size={14} />
                    </span>
                  )}
                  <ChevronDown size={16} className="text-gray-400" />
                </span>
              </button>

              {userDropdownOpen && (
                <div className="absolute z-30 mt-1.5 w-full bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
                  <div className="p-2 border-b border-gray-100">
                    <div className="relative">
                      <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text"
                        autoFocus
                        value={userSearch}
                        onChange={e => setUserSearch(e.target.value)}
                        placeholder="Search by name or department..."
                        className="w-full pl-8 pr-3 py-1.5 text-sm border border-gray-200 rounded-lg focus:outline-none focus:border-brand-500"
                      />
                    </div>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-gray-50">
                    {filteredUserOptions.length === 0 ? (
                      <p className="px-3 py-4 text-center text-xs text-gray-400">No matching users found</p>
                    ) : (
                      filteredUserOptions.map(user => {
                        const isSelected = user.uid === selectedUserUid;
                        return (
                          <button
                            key={user.uid}
                            type="button"
                            onClick={() => handleSelectUser(user)}
                            className={cn(
                              'w-full flex items-center justify-between px-3 py-2 text-sm text-left hover:bg-gray-50 transition',
                              isSelected && 'bg-brand-50/60 text-brand-700',
                            )}
                          >
                            <div className="min-w-0">
                              <p className="font-medium truncate">{user.name}</p>
                              <p className="text-xs text-gray-400 truncate">
                                {user.department || 'No department'}
                              </p>
                            </div>
                            {isSelected && <Check size={15} className="text-brand-600 shrink-0 ml-2" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {selectedUser && (
            <div className="flex items-center gap-2.5 flex-wrap">
              {activeFetchedAt && (
                <span className="text-xs text-gray-400">
                  Updated{' '}
                  {new Date(activeFetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
              <button
                type="button"
                disabled={activeLoading}
                onClick={() => {
                  if (mode === 'recurring') {
                    void loadTemplatesForUser(selectedUser, true);
                  } else {
                    for (const group of Array.from(statusGroups)) {
                      void loadOneTimeStatusGroup(selectedUser, group, true);
                    }
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded-xl transition disabled:opacity-50"
              >
                <RefreshCw size={13} className={cn(activeLoading && 'animate-spin')} />
                Refresh
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Empty state before user selection */}
      {!selectedUser && (
        <div className="bg-white border border-dashed border-gray-300 rounded-2xl p-12 text-center">
          <div className="w-12 h-12 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center mx-auto mb-3">
            <ClipboardList size={22} />
          </div>
          <h2 className="text-base font-semibold text-gray-900">No user selected</h2>
          <p className="text-sm text-gray-500 mt-1 max-w-md mx-auto">
            Select a team member above to load their Recurring Tasks (default) or One Time Tasks.
          </p>
        </div>
      )}

      {/* Loaded Section */}
      {selectedUser && (
        <>
          {/* Mode Switcher: Recurring Tasks (Default) vs One Time Tasks */}
          <div className="flex w-full sm:inline-flex sm:w-auto p-1 bg-gray-100 rounded-xl border border-gray-200">
            <button
              type="button"
              onClick={() => handleSwitchMode('recurring')}
              className={cn(
                'flex-1 sm:flex-initial px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition text-center',
                mode === 'recurring'
                  ? 'bg-white text-gray-900 shadow-xs'
                  : 'text-gray-500 hover:text-gray-800',
              )}
            >
              Recurring Tasks ({loadingRecurring ? '—' : counts.total})
            </button>
            <button
              type="button"
              onClick={() => handleSwitchMode('oneTime')}
              className={cn(
                'flex-1 sm:flex-initial px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg transition text-center',
                mode === 'oneTime'
                  ? 'bg-white text-gray-900 shadow-xs'
                  : 'text-gray-500 hover:text-gray-800',
              )}
            >
              One Time Tasks{mode === 'oneTime' ? ` (${activeOneTimeTasks.length})` : ''}
            </button>
          </div>

          {/* ===================== RECURRING MODE (DEFAULT) ===================== */}
          {mode === 'recurring' && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {(
                  [
                    { key: 'All', label: 'All Tasks', count: counts.total, accent: 'border-brand-500 bg-brand-50/50 text-brand-700' },
                    { key: 'Daily', label: 'Daily', count: counts.daily, accent: 'border-blue-500 bg-blue-50/50 text-blue-700' },
                    { key: 'Weekly', label: 'Weekly', count: counts.weekly, accent: 'border-purple-500 bg-purple-50/50 text-purple-700' },
                    { key: 'Monthly', label: 'Monthly', count: counts.monthly, accent: 'border-amber-500 bg-amber-50/50 text-amber-700' },
                  ] as const
                ).map(card => {
                  const active = categoryFilter === card.key;
                  return (
                    <button
                      key={card.key}
                      type="button"
                      onClick={() => {
                        setCategoryFilter(card.key);
                        setRecurringPage(1);
                      }}
                      className={cn(
                        'flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 sm:p-4 rounded-2xl border text-left transition bg-white',
                        active ? `${card.accent} shadow-xs` : 'border-gray-200 hover:border-gray-300 text-gray-700',
                      )}
                    >
                      <div>
                        <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider opacity-75">
                          {card.label}
                        </p>
                        <p className="text-xl sm:text-2xl font-bold mt-0.5 sm:mt-1">
                          {loadingRecurring ? '—' : card.count}
                        </p>
                      </div>
                      <span className="self-start sm:self-auto text-[10px] sm:text-xs font-medium px-2 py-0.5 rounded-full bg-white/80 border border-current/20">
                        {active ? 'Viewing' : 'Filter'}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
                <div className="p-4 border-b border-gray-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="relative w-full lg:max-w-xs">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      value={recurringSearch}
                      onChange={e => {
                        setRecurringSearch(e.target.value);
                        setRecurringPage(1);
                      }}
                      placeholder="Search task ID, title, schedule..."
                      className="w-full pl-9 pr-8 py-2 text-sm border border-gray-200 rounded-xl focus:outline-none focus:border-brand-500"
                    />
                    {recurringSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setRecurringSearch('');
                          setRecurringPage(1);
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-gray-500 mr-1">Select for PDF:</span>
                    <button
                      type="button"
                      disabled={loadingRecurring || counts.total === 0}
                      onClick={() => selectByCategoryAcrossAllPages('All')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700 transition disabled:opacity-50"
                    >
                      All ({counts.total})
                    </button>
                    <button
                      type="button"
                      disabled={loadingRecurring || counts.daily === 0}
                      onClick={() => selectByCategoryAcrossAllPages('Daily')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-blue-200 bg-blue-50/70 hover:bg-blue-100/70 text-blue-700 transition disabled:opacity-40"
                    >
                      Daily ({counts.daily})
                    </button>
                    <button
                      type="button"
                      disabled={loadingRecurring || counts.weekly === 0}
                      onClick={() => selectByCategoryAcrossAllPages('Weekly')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-purple-200 bg-purple-50/70 hover:bg-purple-100/70 text-purple-700 transition disabled:opacity-40"
                    >
                      Weekly ({counts.weekly})
                    </button>
                    <button
                      type="button"
                      disabled={loadingRecurring || counts.monthly === 0}
                      onClick={() => selectByCategoryAcrossAllPages('Monthly')}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-amber-200 bg-amber-50/70 hover:bg-amber-100/70 text-amber-700 transition disabled:opacity-40"
                    >
                      Monthly ({counts.monthly})
                    </button>
                    {selectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedIds(new Set())}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 transition"
                      >
                        Clear ({selectedIds.size})
                      </button>
                    )}
                    {selectedIds.size > 0 && (
                      <button
                        type="button"
                        disabled={deletingSelected}
                        onClick={() => void handleDeleteSelected()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 transition disabled:opacity-50"
                      >
                        {deletingSelected && <Loader2 size={13} className="animate-spin" />}
                        Delete ({selectedIds.size})
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={loadingRecurring || downloadingPdf || downloadRecurringTasks.length === 0}
                      onClick={() => void handleDownloadRecurringPdf()}
                      className="ml-auto sm:ml-2 inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-xl shadow-xs transition disabled:opacity-50"
                    >
                      {downloadingPdf ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <Download size={15} />
                      )}
                      {selectedIds.size > 0
                        ? `Download PDF (${selectedIds.size} Selected)`
                        : `Download ${categoryFilter} PDF (${downloadRecurringTasks.length})`}
                    </button>
                  </div>
                </div>

                {recurringPageAllSelected &&
                  filteredTemplates.length > paginatedTemplates.length &&
                  !allFilteredRecurringSelected && (
                    <div className="px-4 py-2 bg-brand-50/70 border-b border-brand-100 text-xs text-brand-800 flex items-center justify-between gap-2">
                      <span>All {paginatedTemplates.length} tasks on this page are selected.</span>
                      <button
                        type="button"
                        onClick={selectAllFilteredRecurring}
                        className="font-semibold underline hover:text-brand-900"
                      >
                        Select all {filteredTemplates.length} matching tasks across all pages
                      </button>
                    </div>
                  )}

                {loadingRecurring ? (
                  <div className="p-12 flex flex-col items-center justify-center text-gray-400">
                    <Loader2 size={24} className="animate-spin text-brand-600 mb-2" />
                    <p className="text-sm">Loading recurring tasks for {selectedUser.name}...</p>
                  </div>
                ) : filteredTemplates.length === 0 ? (
                  <div className="p-12 text-center text-sm text-gray-500">
                    No active recurring tasks found for {selectedUser.name}
                    {categoryFilter !== 'All' ? ` in ${categoryFilter}` : ''}
                    {recurringSearch ? ` matching "${recurringSearch}"` : ''}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-gray-50/80 border-b border-gray-200 text-xs font-semibold uppercase tracking-wider text-gray-500">
                          <th className="py-3 pl-4 pr-2 w-10">
                            <input
                              type="checkbox"
                              aria-label="Select all on current page"
                              checked={recurringPageAllSelected}
                              ref={el => {
                                if (el) el.indeterminate = recurringPageSomeSelected;
                              }}
                              onChange={toggleRecurringPage}
                              className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                            />
                          </th>
                          <th className="py-3 px-3 w-14">Sr.</th>
                          <th className="py-3 px-3 w-28">Task ID</th>
                          <th className="py-3 px-3">Task Description</th>
                          <th className="py-3 px-3 w-28">Frequency</th>
                          <th className="py-3 px-3 w-44">Schedule</th>
                          <th className="py-3 px-3 w-40">Department</th>
                          <th className="py-3 px-3 w-20 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-sm">
                        {paginatedTemplates.map((template, idx) => {
                          const cat = normalizeTemplateCategory(template.category);
                          const isChecked = selectedIds.has(template.id);
                          const srNo = (safeRecurringPage - 1) * PAGE_SIZE + idx + 1;
                          return (
                            <tr
                              key={template.id}
                              onClick={() => toggleRecurringRow(template.id)}
                              className={cn(
                                'hover:bg-gray-50/80 transition cursor-pointer',
                                isChecked && 'bg-brand-50/40',
                              )}
                            >
                              <td className="py-3 pl-4 pr-2 align-top" onClick={e => e.stopPropagation()}>
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${template.id}`}
                                  checked={isChecked}
                                  onChange={() => toggleRecurringRow(template.id)}
                                  className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer mt-0.5"
                                />
                              </td>
                              <td className="py-3 px-3 align-top text-xs text-gray-400 font-medium">{srNo}</td>
                              <td className="py-3 px-3 align-top font-mono text-xs font-semibold text-gray-700 whitespace-nowrap">
                                {template.id}
                              </td>
                              <td className="py-3 px-3 align-top text-gray-900 whitespace-pre-line leading-relaxed">
                                {getTemplateDisplayText(template)}
                              </td>
                              <td className="py-3 px-3 align-top whitespace-nowrap">
                                <span
                                  className={cn(
                                    'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border',
                                    CATEGORY_BADGE_STYLES[cat],
                                  )}
                                >
                                  {cat}
                                </span>
                              </td>
                              <td className="py-3 px-3 align-top text-xs text-gray-600 whitespace-nowrap">
                                {formatRecurringSchedule(template)}
                              </td>
                              <td className="py-3 px-3 align-top text-xs text-gray-500">
                                {template.department || selectedUser.department || '—'}
                              </td>
                              <td className="py-3 px-3 align-top text-right whitespace-nowrap" onClick={e => e.stopPropagation()}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingTemplate(template);
                                    setEditDescText(getTemplateDisplayText(template));
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-gray-600 hover:text-brand-700 hover:bg-brand-50 transition"
                                  title="Edit description"
                                >
                                  <Pencil size={13} />
                                  Edit
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {!loadingRecurring && filteredTemplates.length > 0 && (
                  <div className="px-4 py-3 border-t border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-500">
                    <div>
                      Showing{' '}
                      <span className="font-semibold text-gray-700">
                        {(safeRecurringPage - 1) * PAGE_SIZE + 1}
                      </span>
                      –
                      <span className="font-semibold text-gray-700">
                        {Math.min(safeRecurringPage * PAGE_SIZE, filteredTemplates.length)}
                      </span>{' '}
                      of <span className="font-semibold text-gray-700">{filteredTemplates.length}</span> tasks
                      {selectedIds.size > 0 && (
                        <span className="ml-2 text-brand-700 font-semibold">
                          · {selectedIds.size} selected across all pages
                        </span>
                      )}
                    </div>

                    {recurringTotalPages > 1 && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeRecurringPage <= 1}
                          onClick={() => setRecurringPage(p => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                        >
                          <ChevronLeft size={14} />
                          Prev
                        </button>
                        <span className="px-2.5 py-1 font-medium text-gray-700">
                          Page {safeRecurringPage} of {recurringTotalPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeRecurringPage >= recurringTotalPages}
                          onClick={() => setRecurringPage(p => Math.min(recurringTotalPages, p + 1))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                        >
                          Next
                          <ChevronRight size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ===================== ONE TIME MODE ===================== */}
          {mode === 'oneTime' && (
            <div className="bg-white border border-gray-200 rounded-2xl shadow-xs overflow-hidden">
              {/* Status Checkboxes + Search + Download PDF */}
              <div className="p-4 border-b border-gray-100 space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 mr-1">
                    Status Filter:
                  </span>
                  {ONE_TIME_STATUS_OPTIONS.map(opt => {
                    const checked = statusGroups.has(opt.key);
                    const isGroupLoading = loadingOneTimeGroups.has(opt.key);
                    const loadedTasks = oneTimeByGroup[opt.key];
                    return (
                      <label
                        key={opt.key}
                        className={cn(
                          'inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer select-none transition',
                          checked
                            ? opt.pillStyle
                            : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50',
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleStatusGroup(opt.key)}
                          className="h-3.5 w-3.5 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                        />
                        <span>{opt.label}</span>
                        {isGroupLoading ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : loadedTasks ? (
                          <span className="opacity-80">({loadedTasks.length})</span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>

                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="relative w-full lg:max-w-xs">
                    <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      type="text"
                      value={oneTimeSearch}
                      onChange={e => {
                        setOneTimeSearch(e.target.value);
                        setOneTimePage(1);
                      }}
                      placeholder="Search task ID, description, status..."
                      className="w-full pl-9 pr-8 py-2 text-sm border border-gray-200 rounded-xl focus:outline-none focus:border-brand-500"
                    />
                    {oneTimeSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setOneTimeSearch('');
                          setOneTimePage(1);
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={loadingOneTime || filteredOneTime.length === 0}
                      onClick={selectAllFilteredOneTime}
                      className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700 transition disabled:opacity-50"
                    >
                      Select All ({filteredOneTime.length})
                    </button>
                    {selectedOneTimeIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedOneTimeIds(new Set())}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 transition"
                      >
                        Clear ({selectedOneTimeIds.size})
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={loadingOneTime || downloadingPdf || downloadOneTimeTasks.length === 0}
                      onClick={() => void handleDownloadOneTimePdf()}
                      className="ml-auto sm:ml-2 inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 rounded-xl shadow-xs transition disabled:opacity-50"
                    >
                      {downloadingPdf ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : (
                        <Download size={15} />
                      )}
                      {selectedOneTimeIds.size > 0
                        ? `Download PDF (${selectedOneTimeIds.size} Selected)`
                        : `Download PDF (${downloadOneTimeTasks.length})`}
                    </button>
                  </div>
                </div>
              </div>

              {oneTimePageAllSelected &&
                filteredOneTime.length > paginatedOneTime.length &&
                !allFilteredOneTimeSelected && (
                  <div className="px-4 py-2 bg-brand-50/70 border-b border-brand-100 text-xs text-brand-800 flex items-center justify-between gap-2">
                    <span>All {paginatedOneTime.length} tasks on this page are selected.</span>
                    <button
                      type="button"
                      onClick={selectAllFilteredOneTime}
                      className="font-semibold underline hover:text-brand-900"
                    >
                      Select all {filteredOneTime.length} matching tasks across all pages
                    </button>
                  </div>
                )}

              {loadingOneTime && activeOneTimeTasks.length === 0 ? (
                <div className="p-12 flex flex-col items-center justify-center text-gray-400">
                  <Loader2 size={24} className="animate-spin text-brand-600 mb-2" />
                  <p className="text-sm">Loading one time tasks for {selectedUser.name}...</p>
                </div>
              ) : statusGroups.size === 0 ? (
                <div className="p-12 text-center text-sm text-gray-500">
                  Select at least one status checkbox (Pending, Completed, Dead, or Shifted) to view tasks.
                </div>
              ) : filteredOneTime.length === 0 ? (
                <div className="p-12 text-center text-sm text-gray-500">
                  No one time tasks found for {selectedUser.name} matching the selected status
                  {oneTimeSearch ? ` and "${oneTimeSearch}"` : ''}.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-gray-50/80 border-b border-gray-200 text-xs font-semibold uppercase tracking-wider text-gray-500">
                        <th className="py-3 pl-4 pr-2 w-10">
                          <input
                            type="checkbox"
                            aria-label="Select all on current page"
                            checked={oneTimePageAllSelected}
                            ref={el => {
                              if (el) el.indeterminate = oneTimePageSomeSelected;
                            }}
                            onChange={toggleOneTimePage}
                            className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                          />
                        </th>
                        <th className="py-3 px-3 w-14">Sr.</th>
                        <th className="py-3 px-3 w-28">Task ID</th>
                        <th className="py-3 px-3">Task Description</th>
                        <th className="py-3 px-3 w-24">Priority</th>
                        <th className="py-3 px-3 w-36">Status</th>
                        <th className="py-3 px-3 w-32">Due Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-sm">
                      {paginatedOneTime.map((task, idx) => {
                        const isChecked = selectedOneTimeIds.has(task.taskId);
                        const srNo = (safeOneTimePage - 1) * PAGE_SIZE + idx + 1;
                        const displayStatus = formatOneTimeDisplayStatus(task);
                        return (
                          <tr
                            key={task.taskId}
                            onClick={() => toggleOneTimeRow(task.taskId)}
                            className={cn(
                              'hover:bg-gray-50/80 transition cursor-pointer',
                              isChecked && 'bg-brand-50/40',
                            )}
                          >
                            <td className="py-3 pl-4 pr-2 align-top" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                aria-label={`Select ${task.taskId}`}
                                checked={isChecked}
                                onChange={() => toggleOneTimeRow(task.taskId)}
                                className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer mt-0.5"
                              />
                            </td>
                            <td className="py-3 px-3 align-top text-xs text-gray-400 font-medium">{srNo}</td>
                            <td className="py-3 px-3 align-top font-mono text-xs font-semibold text-gray-700 whitespace-nowrap">
                              {task.taskId}
                            </td>
                            <td className="py-3 px-3 align-top text-gray-900 whitespace-pre-line leading-relaxed">
                              {task.description || 'Untitled task'}
                            </td>
                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-xs text-gray-700">
                                <span className={cn('w-2 h-2 rounded-full', PRIORITY_DOT[task.priority])} />
                                {task.priority}
                              </span>
                            </td>
                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <span
                                className={cn(
                                  'badge',
                                  STATUS_COLORS[displayStatus] || STATUS_COLORS[task.status] || 'bg-gray-100 text-gray-700',
                                )}
                              >
                                {displayStatus}
                              </span>
                            </td>
                            <td className="py-3 px-3 align-top text-xs text-gray-600 whitespace-nowrap">
                              {task.endDate ? formatDate(task.endDate) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {filteredOneTime.length > 0 && (
                <div className="px-4 py-3 border-t border-gray-100 bg-gray-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-500">
                  <div>
                    Showing{' '}
                    <span className="font-semibold text-gray-700">
                      {(safeOneTimePage - 1) * PAGE_SIZE + 1}
                    </span>
                    –
                    <span className="font-semibold text-gray-700">
                      {Math.min(safeOneTimePage * PAGE_SIZE, filteredOneTime.length)}
                    </span>{' '}
                    of <span className="font-semibold text-gray-700">{filteredOneTime.length}</span> tasks
                    {selectedOneTimeIds.size > 0 && (
                      <span className="ml-2 text-brand-700 font-semibold">
                        · {selectedOneTimeIds.size} selected across all pages
                      </span>
                    )}
                  </div>

                  {oneTimeTotalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeOneTimePage <= 1}
                        onClick={() => setOneTimePage(p => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                      >
                        <ChevronLeft size={14} />
                        Prev
                      </button>
                      <span className="px-2.5 py-1 font-medium text-gray-700">
                        Page {safeOneTimePage} of {oneTimeTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeOneTimePage >= oneTimeTotalPages}
                        onClick={() => setOneTimePage(p => Math.min(oneTimeTotalPages, p + 1))}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-40"
                      >
                        Next
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
      {editingTemplate && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => !savingEditDesc && setEditingTemplate(null)}
        >
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-gray-900">Edit Checklist Task Description</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  {editingTemplate.id} · {normalizeTemplateCategory(editingTemplate.category)} · {selectedUser?.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTemplate(null)}
                disabled={savingEditDesc}
                className="p-1 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Task Description</label>
              <textarea
                value={editDescText}
                onChange={e => setEditDescText(e.target.value)}
                rows={4}
                maxLength={2000}
                placeholder="Enter task description..."
                disabled={savingEditDesc}
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-gray-900 focus:outline-none focus:border-brand-500 resize-y"
              />
              <p className="mt-1 text-[11px] text-gray-400">
                Updates this template and all pending/upcoming checklist occurrences. Completed history stays unchanged.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingTemplate(null)}
                disabled={savingEditDesc}
                className="px-3 py-1.5 rounded-xl border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingEditDesc || !editDescText.trim()}
                onClick={async () => {
                  const trimmed = editDescText.trim();
                  if (!trimmed || !selectedUser) return;
                  setSavingEditDesc(true);
                  try {
                    const firstLine = trimmed.split('\n')[0].trim().slice(0, 180) || trimmed.slice(0, 180);
                    const res = await fetch(`/api/recurring/templates/${encodeURIComponent(editingTemplate.id)}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ title: firstLine, description: trimmed }),
                    });
                    const payload = await res.json();
                    if (!res.ok || !payload.success) throw new Error(payload.error || 'Failed to update task description');
                    const updatedTemplate: RecurringTemplate = payload.data || {
                      ...editingTemplate,
                      title: firstLine,
                      description: trimmed,
                    };
                    setTemplates(prev => {
                      const next = prev.map(t => (t.id === editingTemplate.id ? updatedTemplate : t));
                      userTasklistCache.set(selectedUser.uid, { templates: next, fetchedAt: Date.now() });
                      return next;
                    });
                    toast.success('Task description updated');
                    setEditingTemplate(null);
                  } catch (err: any) {
                    toast.error(err.message || 'Failed to update task description');
                  } finally {
                    setSavingEditDesc(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-50"
              >
                {savingEditDesc && <Loader2 size={13} className="animate-spin" />}
                Save Description
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
