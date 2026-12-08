'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { Bell, CheckCircle2, CheckSquare, Loader2, RefreshCw, Square, X } from 'lucide-react';
import { cn, formatDateTime } from '@/lib/utils';
import TaskModal from '@/components/shared/TaskModal';
import { toast } from 'sonner';
import type { TaskSerialized } from '@/types';

function isPortalTask(task: TaskSerialized) {
  return task.createdBy !== 'timely-sheet' && !/^(office|salon|weekly)-/i.test(task.taskId);
}

export default function VerificationNotificationBell({
  currentUid,
  role,
}: {
  currentUid: string;
  role: 'admin' | 'user';
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [batchVerifying, setBatchVerifying] = useState(false);
  const [items, setItems] = useState<TaskSerialized[]>([]);
  const [pendingRevisionsCount, setPendingRevisionsCount] = useState<number>(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<TaskSerialized | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const requestInFlight = useRef(false);
  const isAdmin = role === 'admin';
  const pathname = usePathname();

  const load = useCallback(async () => {
    // Bell clicks and selected tab visits refresh the queue; overlapping requests share the active fetch.
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setLoading(true);
    try {
      // Fetch every indexed page on demand, without a total queue-size cap.
      const revPromise = fetch('/api/revisions?paginate=true&page=1&limit=1&status=pending', { cache: 'no-store' })
        .then(r => r.json())
        .then(revData => {
          if (revData?.success && typeof revData?.pagination?.total === 'number') {
            setPendingRevisionsCount(revData.pagination.total);
            window.dispatchEvent(new CustomEvent('revisions-pending-count', { detail: revData.pagination.total }));
          }
        })
        .catch(() => {});
      const byId = new Map<string, TaskSerialized>();
      const seenCursors = new Set<string>();
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams();
        if (cursor) params.set('cursor', cursor);
        const res = await fetch(`/api/tasks/verification-pending?${params}`, { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Failed to load notifications');
        for (const task of data.data.items as TaskSerialized[]) byId.set(task.taskId, task);
        cursor = data.data.hasMore ? data.data.nextCursor : null;
        if (data.data.hasMore && (!cursor || seenCursors.has(cursor))) throw new Error('Invalid queue pagination');
        if (cursor) seenCursors.add(cursor);
      } while (cursor);
      await revPromise;
      const pending = Array.from(byId.values())
        .filter(task =>
          task.status === 'Completed'
          && !task.verifiedAt
          && isPortalTask(task)
          && !['daily', 'weekly', 'monthly'].includes(String(task.category || '').toLowerCase())
          && (isAdmin || task.handoffUid === currentUid)
        )
        .sort((a, b) => new Date(b.completedAt || b.updatedAt).getTime() - new Date(a.completedAt || a.updatedAt).getTime());
      setItems(pending);
      setSelectedIds(previous => new Set(Array.from(previous).filter(id => pending.some(task => task.taskId === id))));
    } catch {
      toast.error('Could not refresh tasks waiting for verification');
    } finally {
      requestInFlight.current = false;
      setLoading(false);
    }
  }, [currentUid, isAdmin]);

  // Refresh on these page visits (including direct entry), never on a timer or unrelated tabs.
  useEffect(() => {
    if (isAdmin && ['/admin', '/admin/tasks', '/admin/create-task'].includes(pathname)) void load();
  }, [pathname, isAdmin, load]);

  // Clicking the already-active sidebar tab doesn't change the pathname, so handle it explicitly.
  useEffect(() => {
    const refresh = () => { if (isAdmin) void load(); };
    window.addEventListener('verification-bell-refresh', refresh);
    return () => window.removeEventListener('verification-bell-refresh', refresh);
  }, [isAdmin, load]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  function updateTask(updated?: TaskSerialized) {
    if (!updated) {
      setSelected(null);
      return;
    }
    if (updated.status !== 'Completed' || updated.verifiedAt) {
      setItems(current => current.filter(task => task.taskId !== updated.taskId));
      setSelectedIds(prev => {
        const next = new Set(prev);
        next.delete(updated.taskId);
        return next;
      });
      setSelected(null);
      return;
    }
    setItems(current => current.map(task => task.taskId === updated.taskId ? updated : task));
    setSelected(updated);
  }

  function removeTask(taskId: string) {
    setItems(current => current.filter(task => task.taskId !== taskId));
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
    setSelected(null);
  }

  useEffect(() => {
    const onRevCount = (event: Event) => {
      const detail = (event as CustomEvent<number>).detail;
      if (typeof detail === 'number') setPendingRevisionsCount(detail);
    };
    window.addEventListener('revisions-pending-count', onRevCount);
    return () => window.removeEventListener('revisions-pending-count', onRevCount);
  }, []);

  const count = items.length;
  const selectedCount = selectedIds.size;
  const allSelected = count > 0 && selectedCount === count;

  function toggleSelect(taskId: string) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  }

  function selectAll() {
    setSelectedIds(new Set(items.map(t => t.taskId)));
  }

  function deselectAll() {
    setSelectedIds(new Set());
  }

  async function handleBatchVerify() {
    const targetIds = Array.from(selectedIds);
    if (targetIds.length === 0 || batchVerifying) return;

    setBatchVerifying(true);
    let verifiedCount = 0;
    try {
      // Keep each write bounded, but process the entire selection; retain successful batches on failure.
      for (let offset = 0; offset < targetIds.length; offset += 100) {
        const res = await fetch('/api/tasks/batch-verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ taskIds: targetIds.slice(offset, offset + 100) }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to verify tasks');
        }

        const verifiedIds = new Set<string>(data.data?.verifiedIds || []);
        const verifiedTasks: TaskSerialized[] = data.data?.tasks || [];

        if (verifiedTasks.length > 0) {
          try {
            const bc = new BroadcastChannel('ahl-task-updates');
            bc.postMessage({ type: 'task-updated' });
            bc.close();
          } catch {}
          window.dispatchEvent(new CustomEvent('task-status-updated', { detail: verifiedTasks[0] || {} }));
          window.dispatchEvent(new CustomEvent('task-score-updated', { detail: { verifiedIds: Array.from(verifiedIds) } }));
        }

        setItems(prev => prev.filter(t => !verifiedIds.has(t.taskId)));
        setSelectedIds(prev => {
          const next = new Set(prev);
          verifiedIds.forEach(id => next.delete(id));
          return next;
        });

        verifiedCount += verifiedIds.size;
      }
      toast.success(`${verifiedCount} task${verifiedCount === 1 ? '' : 's'} verified successfully`);
    } catch (err: any) {
      toast.error(`${verifiedCount ? `${verifiedCount} verified; remaining tasks stay selected. ` : ''}${err.message || 'Failed to batch verify tasks'}`);
    } finally {
      setBatchVerifying(false);
    }
  }

  return (
    <>
      <div ref={rootRef} className="relative">
        <button
          type="button"
          onClick={() => {
            const nextOpen = !open;
            setOpen(nextOpen);
            if (nextOpen) void load();
          }}
          className={cn(
            'relative inline-flex h-10 w-10 items-center justify-center rounded-xl border border-gray-200 bg-white text-gray-600 shadow-sm transition-colors hover:bg-gray-50 hover:text-gray-900',
            open && 'border-brand-200 bg-brand-50 text-brand-700',
          )}
          aria-label="Verification notifications"
          title="Click to refresh tasks waiting for verification"
        >
          <Bell size={18} />
          {count > 0 && (
            <span className="absolute -right-1 -top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-4 text-white">
              {count}
            </span>
          )}
        </button>

        {open && (
          <div className="absolute right-0 z-40 mt-2 w-[min(100vw-2rem,25rem)] overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-modal">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-gray-900">Awaiting verification</p>
                <p className="text-[11px] text-gray-400">{loading ? 'Refreshing…' : `${count} completed task${count === 1 ? '' : 's'}`}</p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                aria-label="Close notifications"
              >
                <X size={16} />
              </button>
            </div>

            {pendingRevisionsCount > 0 && (
              <Link
                href={isAdmin ? '/admin/revisions' : '/portal/revisions'}
                onClick={() => setOpen(false)}
                className="flex items-center justify-between gap-2 border-b border-amber-100 bg-amber-50/70 px-4 py-2 text-xs font-medium text-amber-900 hover:bg-amber-50 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5">
                  <RefreshCw size={13} className="text-amber-600" />
                  <span>{pendingRevisionsCount} pending revision request{pendingRevisionsCount === 1 ? '' : 's'}</span>
                </span>
                <span className="font-semibold text-amber-700">Review →</span>
              </Link>
            )}

            {/* Action Bar with Deselect / Select All and Verify buttons */}
            {count > 0 && (
              <div className="flex items-center justify-between gap-2 border-b border-gray-100 bg-gray-50/80 px-4 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={selectedCount > 0 ? deselectAll : selectAll}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 shadow-2xs transition-colors hover:bg-gray-50 hover:text-gray-900 active:scale-95"
                  >
                    {selectedCount > 0 ? (
                      <>
                        <Square size={13} className="text-gray-500" />
                        <span>Deselect {selectedCount > 0 ? `(${selectedCount})` : ''}</span>
                      </>
                    ) : (
                      <>
                        <CheckSquare size={13} className="text-gray-500" />
                        <span>Select All</span>
                      </>
                    )}
                  </button>

                  {selectedCount > 0 && selectedCount < count && (
                    <button
                      type="button"
                      onClick={selectAll}
                      className="text-[11px] font-medium text-brand-600 hover:text-brand-700 hover:underline"
                    >
                      Select all ({count})
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleBatchVerify}
                  disabled={selectedCount === 0 || batchVerifying || loading}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold text-white shadow-sm transition-all',
                    selectedCount > 0 && !batchVerifying
                      ? 'bg-emerald-600 hover:bg-emerald-700 active:scale-95'
                      : 'cursor-not-allowed bg-gray-200 text-gray-400 shadow-none'
                  )}
                >
                  {batchVerifying ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={13} />
                      <span>Verify {selectedCount > 0 ? `(${selectedCount})` : ''}</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* List */}
            <div className="max-h-80 overflow-y-auto scrollbar-thin">
              {loading && items.length === 0 && (
                <div className="flex items-center justify-center gap-2 px-4 py-10 text-sm text-gray-400">
                  <Loader2 size={16} className="animate-spin" />
                  Loading...
                </div>
              )}

              {!loading && items.length === 0 && (
                <div className="px-4 py-10 text-center text-sm text-gray-400">
                  No tasks waiting for verification
                </div>
              )}

              {items.map(task => {
                const isSelected = selectedIds.has(task.taskId);
                return (
                  <div
                    key={task.taskId}
                    className={cn(
                      'flex w-full items-center gap-2.5 border-b border-gray-100 px-3 py-2.5 transition-colors last:border-b-0 hover:bg-gray-50/80',
                      isSelected && 'bg-brand-50/50 hover:bg-brand-50/70',
                    )}
                  >
                    {/* Tickbox */}
                    <label
                      htmlFor={`verify-check-${task.taskId}`}
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-black/5 transition-colors"
                      onClick={e => e.stopPropagation()}
                    >
                      <input
                        id={`verify-check-${task.taskId}`}
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(task.taskId)}
                        className="h-4 w-4 rounded border-gray-300 text-brand-600 focus:ring-brand-500 cursor-pointer"
                        aria-label={`Select task ${task.taskId}`}
                      />
                    </label>

                    {/* Task Details Button (opens modal) */}
                    <button
                      type="button"
                      onClick={() => {
                        setSelected(task);
                        setOpen(false);
                      }}
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left focus:outline-none"
                    >
                      <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-600">
                        <CheckCircle2 size={15} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-gray-900">{task.description}</p>
                        <p className="mt-0.5 text-[11px] text-gray-500 truncate">
                          {task.assignedToName} · <span className="font-mono text-gray-400">{task.taskId}</span>
                        </p>
                        <p className="mt-0.5 text-[11px] text-gray-400">
                          Completed {formatDateTime(task.completedAt || task.updatedAt)}
                        </p>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {selected && (
        <TaskModal
          task={selected}
          onClose={() => setSelected(null)}
          role={role}
          currentUid={currentUid}
          onUpdate={updateTask}
          onDelete={isAdmin ? removeTask : undefined}
        />
      )}
    </>
  );
}
