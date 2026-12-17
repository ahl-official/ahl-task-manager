'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Calendar, User, Tag, AlertCircle, AlertOctagon, CheckCircle2, Clock, MessageSquare, RefreshCw, RotateCcw, Loader2, Trash2, ArrowRightLeft, ArrowRight, Pencil, Check } from 'lucide-react';
import { cn, formatDate, formatDateTime, STATUS_COLORS, PRIORITY_COLORS, PRIORITY_DOT, getDueBadge, canUserShiftTask } from '@/lib/utils';
import { indiaDateKey, indiaDayOffset, indiaTodayKey } from '@/lib/utils/indiaDate';
import { toast } from 'sonner';
import ShiftTaskModal from '@/components/shared/ShiftTaskModal';
import type { TaskSerialized, UserRole } from '@/types';

interface Props {
  task: TaskSerialized;
  onClose: () => void;
  role: 'admin' | 'user';
  currentUid: string;
  onUpdate: (task?: TaskSerialized) => void;
  onDelete?: (taskId: string) => void;
  users?: { uid: string; name: string; department?: string; role: UserRole; isActive?: boolean }[];
  currentUser?: { uid: string; name: string; role: UserRole; department?: string };
}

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

export default function TaskModal({ task, onClose, role, currentUid, onUpdate, onDelete, users, currentUser }: Props) {
  const userRole = (currentUser?.role || (role === 'admin' ? 'admin' : 'member')) as UserRole;
  const isAssignee = task.assignedTo === currentUid;
  const isHandoff = task.handoffUid === currentUid;
  const isDelegator = task.shiftedByUid === currentUid;
  const isAdmin = role === 'admin' || userRole === 'admin';
  const isTimelySheet = task.createdBy === 'timely-sheet' || /^(office|salon|weekly)-/i.test(task.taskId);
  const isDone = task.status === 'Completed' || task.status === 'Verified' || task.status === 'Shifted (Completed)' || task.status === 'Shifted (Verified)';
  const isDead = task.status === 'Dead' || task.status === 'Shifted (Dead)';
  const isVoiceUpTask = String(task.notes || '').includes('[VOICEUP_ISSUE:');
  const voiceUpIssueId = String(task.notes || '').match(/\[VOICEUP_ISSUE:([^\]]+)\]/)?.[1] || null;
  const canDelete = isAdmin && !isVoiceUpTask && !isTimelySheet && !isDone && task.category === 'One Time' && !task.parentTaskId && !task.childTaskId;
  const isRecurring = ['daily', 'weekly', 'monthly', 'recurring'].includes(String(task.category || '').toLowerCase()) || Boolean((task as any).isRecurring);
  const today = indiaTodayKey();
  const isOverdue = task.status === 'Overdue' || (Boolean(task.endDate) && indiaDayOffset(today, indiaDateKey(task.endDate!)) < 0 && ['Pending Accept', 'In Progress', 'Delay Requested'].includes(task.status));
  const displayStatus = isOverdue ? 'Overdue' : (isRecurring && task.status === 'Verified' ? 'Completed' : task.status);
  const due = getDueBadge(task.endDate, displayStatus);
  const needsDates = !isDone && isAssignee && (task.status === 'In Progress' || task.status === 'Pending Accept') && !task.endDate;
  const canChangeDead = !isVoiceUpTask && !isTimelySheet && (isAssignee || isHandoff || isAdmin);
  const canShift = !isTimelySheet && canUserShiftTask(currentUser ?? { uid: currentUid, role: userRole }, task);
  const canVerify = !isVoiceUpTask && !isRecurring && !isTimelySheet && (isHandoff || isAdmin || isDelegator) && (task.status === 'Completed' || task.status === 'Shifted (Completed)');
  const canEditChecker = isAdmin && !isVoiceUpTask && !isTimelySheet && !isDone && (task.status === 'Pending Accept' || task.status === 'In Progress' || task.status === 'Shifted (Pending Accept)' || task.status === 'Shifted (In Progress)' || task.status === 'Delay Requested' || task.status === 'Overdue');

  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [showRevision, setShowRevision] = useState(false);
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [revisionDate, setRevisionDate] = useState('');
  const [revisionReason, setRevisionReason] = useState('');
  const [acceptStartDate, setAcceptStartDate] = useState('');
  const [acceptEndDate, setAcceptEndDate] = useState('');
  const [remark, setRemark] = useState('');
  const [priorityValue, setPriorityValue] = useState(task.priority);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isEditingChecker, setIsEditingChecker] = useState(false);
  const [selectedCheckerUid, setSelectedCheckerUid] = useState(task.handoffUid || '');
  const [isEditingDates, setIsEditingDates] = useState(!task.endDate && !isDone && !isDead && task.revisionStatus !== 'requested' && (isAssignee || isAdmin));
  const [userList, setUserList] = useState((users || []).filter(u => u.isActive !== false));
  const [showDueDateApprovalModal, setShowDueDateApprovalModal] = useState(false);
  const [dueDateApprovalReason, setDueDateApprovalReason] = useState('');
  const [pendingApprovalDates, setPendingApprovalDates] = useState<{ startDate: string; endDate: string } | null>(null);
  const createdDayKey = task.createdAt ? indiaDateKey(task.createdAt) : indiaTodayKey();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const s = task.startDate ? (typeof task.startDate === 'string' ? task.startDate.split('T')[0] : '') : '';
    const e = task.endDate ? (typeof task.endDate === 'string' ? task.endDate.split('T')[0] : '') : '';
    setAcceptStartDate(s);
    setAcceptEndDate(e);
    if (!task.endDate && !isDone && !isDead && task.revisionStatus !== 'requested' && (isAssignee || isAdmin)) {
      setIsEditingDates(true);
    } else {
      setIsEditingDates(false);
    }
  }, [task.startDate, task.endDate, task.taskId, task.revisionStatus, isDone, isDead, isAssignee, isAdmin]);

  useEffect(() => {
    if (users?.length) setUserList(users.filter(u => u.isActive !== false));
  }, [users]);

  useEffect(() => {
    setSelectedCheckerUid(task.handoffUid || '');
    setIsEditingChecker(false);
  }, [task.handoffUid]);

  useEffect(() => {
    setPriorityValue(task.priority);
  }, [task.priority]);

  async function saveChecker() {
    if (!selectedCheckerUid) {
      toast.error('Please select a checker');
      return;
    }
    setLoading('update-checker');
    try {
      const res = await fetch(`/api/tasks/${task.taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update-checker', handoffUid: selectedCheckerUid }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      toast.success('Checker updated successfully');
      setIsEditingChecker(false);
      onUpdate(data.data);
      emitTaskUpdated(data.data);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to update checker');
    } finally {
      setLoading(null);
    }
  }

  async function beginEditChecker() {
    setSelectedCheckerUid(task.handoffUid || '');
    setIsEditingChecker(true);
    try {
      const response = await fetch('/api/users?fresh=true', { cache: 'no-store' });
      const data = await response.json();
      if (data.success && Array.isArray(data.data)) {
        setUserList(data.data.filter((user: any) => user.isActive !== false));
      }
    } catch {
      // Keep using the users already supplied by the page if the fresh read fails.
    }
  }

  async function doAction(action: string, extra: Record<string, string> = {}) {
    setLoading(action);
    try {
      const res = await fetch(`/api/tasks/${task.taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      const successMessage: Record<string, string> = {
        accept: 'Task accepted successfully',
        'set-dates': 'Task dates saved successfully',
        complete: (isAdmin && !isRecurring) ? 'Task completed and verified successfully' : 'Task completed successfully',
        verify: 'Task verified successfully',
        uncomplete: 'Completion undone',
        dead: isAdmin ? 'Task flagged Dead' : 'Dead status request submitted to admin for approval',
        remark: 'Remark added',
        revive: 'Task revived',
        'update-priority': 'Priority updated and schedule recalculated',
      };
      toast.success(data.message || successMessage[action] || 'Task updated successfully');
      if (['dead', 'remark', 'revive'].includes(action)) setRemark('');
      onUpdate(data.data);
      emitTaskUpdated(data.data, task.status !== data.data?.status);
      return true;
    } catch (err: any) {
      toast.error(err.message ?? 'Action failed');
      return false;
    } finally {
      setLoading(null);
    }
  }

  async function deleteTask() {
    setLoading('delete');
    try {
      const res = await fetch(`/api/tasks/${task.taskId}`, { method: 'DELETE' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      toast.success('Task deleted');
      onDelete?.(task.taskId);
      onClose();
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to delete task');
    } finally {
      setLoading(null);
      setConfirmDelete(false);
    }
  }

  async function submitRevision() {
    if (!revisionDate || !revisionReason.trim()) {
      toast.error('Please fill in all revision fields');
      return;
    }
    setLoading('revision');
    try {
      const res = await fetch('/api/revisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: task.taskId,
          requestedDate: revisionDate,
          reason: revisionReason,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      toast.success('Revision request submitted');
      const updatedTask: TaskSerialized = data.task || {
        ...task,
        revisionStatus: 'requested',
        delayedDate: revisionDate,
        delayReason: revisionReason,
        status: task.status === 'In Progress' ? 'Delay Requested' : task.status,
      };
      setShowRevision(false);
      onUpdate(updatedTask);
      emitTaskUpdated(updatedTask, task.status !== updatedTask.status);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to submit revision');
    } finally {
      setLoading(null);
    }
  }

  async function submitDueDateApproval() {
    if (!pendingApprovalDates?.endDate) return;
    const reason = dueDateApprovalReason.trim();
    if (!reason) {
      toast.error('Please enter a remark explaining why more than 10 days is needed');
      return;
    }
    setLoading('due-date-approval');
    try {
      const res = await fetch('/api/revisions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: task.taskId,
          requestedDate: pendingApprovalDates.endDate,
          startDate: pendingApprovalDates.startDate || undefined,
          reason,
          type: 'due_date',
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Failed to submit due date for approval');
      toast.success('Due date submitted for Admin approval');
      const updatedTask: TaskSerialized = {
        ...task,
        startDate: pendingApprovalDates.startDate || task.startDate,
        delayedDate: pendingApprovalDates.endDate,
        delayReason: reason,
        revisionStatus: 'requested',
        status: (task.status === 'Pending Accept' || task.status === 'In Progress') ? 'In Progress' : task.status,
      };
      setShowDueDateApprovalModal(false);
      setDueDateApprovalReason('');
      setPendingApprovalDates(null);
      setIsEditingDates(false);
      onUpdate(updatedTask);
      emitTaskUpdated(updatedTask, task.status !== updatedTask.status);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to submit due date for approval');
    } finally {
      setLoading(null);
    }
  }

  async function decideRevision(decision: 'approved' | 'rejected', revisionId: string) {
    setLoading(`revision-${decision}`);
    let pendingType = '';
    try {
      if (revisionId === task.taskId) {
        const lookup = await fetch('/api/revisions?taskId=' + encodeURIComponent(task.taskId));
        const result = await lookup.json();
        if (!result.success) throw new Error(result.error);
        const pending = result.data.find((row: any) => row.status === 'pending');
        if (!pending) throw new Error('No pending revision; refresh the task');
        revisionId = pending.id;
        pendingType = pending.type || '';
      }
      const res = await fetch('/api/revisions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revisionId, decision, taskId: task.taskId }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      toast.success(decision === 'approved' ? 'Request approved successfully' : 'Request rejected');
      const isDueDateReq = pendingType === 'due_date';
      const updatedTask: TaskSerialized = data.task || {
        ...task,
        revisionStatus: decision === 'approved' ? 'accepted' : 'rejected',
        endDate: isDueDateReq && decision === 'rejected'
          ? null
          : (decision === 'approved' && task.delayedDate ? task.delayedDate : task.endDate),
        delayedDate: null,
        delayReason: null,
        status: task.status === 'Dead Requested'
          ? (decision === 'approved' ? 'Dead' : 'In Progress')
          : (task.status === 'Delay Requested' ? 'In Progress' : task.status),
      };
      onUpdate(updatedTask);
      emitTaskUpdated(updatedTask, task.status !== updatedTask.status);
    } catch (err: any) {
      toast.error(err.message ?? 'Failed');
    } finally {
      setLoading(null);
    }
  }

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-[2px] w-full h-[100dvh]">
      <div className="bg-white rounded-2xl shadow-modal w-full max-w-lg max-h-[85dvh] sm:max-h-[90vh] flex flex-col overflow-hidden my-auto">
        {/* Compact Fixed Top Bar */}
        <div className="sticky top-0 z-20 flex items-center justify-between px-4 sm:px-5 py-3 border-b border-gray-100 bg-white min-w-0 shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span className="text-xs font-mono font-medium text-brand-600 bg-brand-50 px-2 py-0.5 rounded-md shrink-0">{task.taskId}</span>
            <span className={cn('badge text-[11px]', STATUS_COLORS[displayStatus])}>{displayStatus}</span>
            <span className={cn('badge text-[11px]', PRIORITY_COLORS[task.priority])}>{task.priority}</span>
            {isVoiceUpTask && (
              <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200">
                HelpDesk{voiceUpIssueId ? ` · ${voiceUpIssueId}` : ''}
              </span>
            )}
            {task.createdByName && (
              <span className="text-[11px] text-gray-500 bg-gray-50 px-2 py-0.5 rounded-md border border-gray-200">
                Created by: <strong className="font-medium text-gray-700">{task.createdByName}</strong>
              </span>
            )}
            {['Daily', 'Weekly', 'Monthly'].includes(task.category) && (() => {
              const taskDate = (task.endDate || task.dayKey || task.startDate || '').slice(0, 10);
              return (
                <a
                  href={`/${isAdmin ? 'admin' : 'portal'}/checklist?category=${encodeURIComponent(task.category)}&taskId=${encodeURIComponent(task.taskId)}${taskDate ? `&date=${encodeURIComponent(taskDate)}` : ''}`}
                  className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700 hover:bg-brand-100 border border-brand-200 transition"
                >
                  <span>View in Checklist</span>
                  <ArrowRight size={11} />
                </a>
              );
            })()}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-700 transition shrink-0 ml-2 focus:outline-none focus:ring-2 focus:ring-brand-500"
            title="Close modal"
          >
            <X size={18} />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto overflow-x-hidden scrollbar-thin flex-1">
          {/* Task Description (scrolls with content) */}
          <div>
            <h2 className="text-base font-semibold text-gray-900 leading-snug break-words [overflow-wrap:anywhere]">
              {task.description}
            </h2>
          </div>

          {/* Details grid */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            <Detail icon={User} label="Assigned To" value={task.assignedToName} />
            <Detail
              icon={User}
              label="Checker (Handoff)"
              value={
                isEditingChecker ? (
                  <div className="mt-1 space-y-1.5" onClick={e => e.stopPropagation()}>
                    <select
                      value={selectedCheckerUid}
                      onChange={e => setSelectedCheckerUid(e.target.value)}
                      className="w-full text-xs rounded-lg border border-brand-300 bg-white px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-500"
                      disabled={loading === 'update-checker'}
                    >
                      <option value="">Select Checker...</option>
                      {userList
                        .filter(u => u.isActive !== false)
                        .map(u => (
                          <option key={u.uid} value={u.uid}>
                            {u.name} {u.department ? `(${u.department})` : ''}
                          </option>
                        ))}
                    </select>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={saveChecker}
                        disabled={loading === 'update-checker' || !selectedCheckerUid}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50 transition shadow-xs"
                      >
                        {loading === 'update-checker' ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />}
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingChecker(false)}
                        disabled={loading === 'update-checker'}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-gray-600 hover:bg-gray-200 transition"
                      >
                        <X size={10} />
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate">
                      {!task.handoffName ||
                        task.handoffName.toLowerCase().includes('newdelegation') ||
                        task.handoffName.toLowerCase().includes('import')
                        ? 'Admin'
                        : task.handoffName}
                    </span>
                    {canEditChecker && (
                      <button
                        type="button"
                        onClick={beginEditChecker}
                        className="p-1 rounded text-gray-400 hover:text-brand-600 hover:bg-brand-50 transition shrink-0"
                        title="Edit Checker"
                      >
                        <Pencil size={12} />
                      </button>
                    )}
                  </div>
                )
              }
            />
            <Detail icon={Tag} label="Category" value={task.category} />
            <Detail icon={Tag} label="Department" value={task.department} />
            <Detail
              icon={Calendar}
              label="Start Date"
              value={
                isEditingDates ? (
                  <input
                    type="date"
                    value={acceptStartDate}
                    onChange={e => setAcceptStartDate(e.target.value)}
                    className="w-full text-xs rounded-lg border border-brand-300 bg-white px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-500"
                    disabled={loading === 'set-dates'}
                  />
                ) : (
                  formatDate(task.startDate) || '—'
                )
              }
            />
            <Detail
              icon={Calendar}
              label="Due Date"
              value={
                isEditingDates ? (
                  <div className="space-y-1.5" onClick={e => e.stopPropagation()}>
                    <input
                      type="date"
                      value={acceptEndDate}
                      onChange={e => setAcceptEndDate(e.target.value)}
                      min={acceptStartDate || undefined}
                      className="w-full text-xs rounded-lg border border-brand-300 bg-white px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-500"
                      disabled={loading === 'set-dates'}
                      required
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          if (!acceptEndDate) {
                            toast.error('Please select a due date');
                            return;
                          }
                          if (!isAdmin && indiaDayOffset(createdDayKey, acceptEndDate) > 10) {
                            setPendingApprovalDates({ startDate: acceptStartDate, endDate: acceptEndDate });
                            setDueDateApprovalReason('');
                            setShowDueDateApprovalModal(true);
                            return;
                          }
                          await doAction('set-dates', { startDate: acceptStartDate, endDate: acceptEndDate });
                          setIsEditingDates(false);
                        }}
                        disabled={loading === 'set-dates' || !acceptEndDate}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50 transition shadow-xs"
                      >
                        {loading === 'set-dates' ? <Loader2 size={10} className="animate-spin" /> : <Check size={10} />}
                        Save Date
                      </button>
                      {task.endDate && (
                        <button
                          type="button"
                          onClick={() => setIsEditingDates(false)}
                          disabled={loading === 'set-dates'}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-gray-600 hover:bg-gray-200 transition"
                        >
                          <X size={10} />
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={cn('text-sm font-medium', !task.endDate ? 'text-amber-600 font-semibold' : 'text-gray-800')}>
                      {formatDate(task.delayedDate || task.endDate) || 'Date pending'}
                    </span>
                    {task.revisionStatus === 'requested' && task.status !== 'Dead Requested' && (
                      <span className="badge bg-amber-100 text-amber-800">Pending Approval</span>
                    )}
                    {!isDone && due.label === 'Overdue' && task.revisionStatus !== 'requested' && (
                      <span className="badge bg-red-100 text-red-700">Overdue</span>
                    )}
                  </div>
                )
              }
            />
          </div>

          {!isDone && (isAssignee || isHandoff || isAdmin) && !isTimelySheet && (
            <div className="rounded-md border border-gray-200 bg-white p-3">
              <p className="mb-2 text-xs font-semibold text-gray-700">Dynamic priority</p>
              <div className="flex flex-wrap gap-2">
                <select
                  value={priorityValue}
                  onChange={event => setPriorityValue(event.target.value as typeof task.priority)}
                  className="input min-w-[160px] py-2 text-sm"
                >
                  <option value="High">High Priority</option>
                  <option value="Medium">Medium Priority</option>
                  <option value="Low">Low Priority</option>
                </select>
                <ActionButton
                  label="Update Priority"
                  onClick={() => doAction('update-priority', { priority: priorityValue })}
                  loading={loading === 'update-priority'}
                  color="blue"
                />
              </div>
              <p className="mt-2 text-[11px] text-gray-400">Changing priority recalculates the recommended task order in the list.</p>
            </div>
          )}

          {/* Shifted Metadata Banner */}
          {task.shiftedToName && (
            <div className="rounded-xl bg-purple-50/80 p-3.5 border border-purple-100 text-xs text-purple-900 space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <ArrowRightLeft size={14} className="text-purple-600 shrink-0" />
                <span>Shifted to {task.shiftedToName}</span>
                {task.childTaskId && <span className="text-[10px] bg-purple-100 px-1.5 py-0.5 rounded text-purple-700 font-mono">({task.childTaskId})</span>}
              </div>
              {task.shiftedNote && (
                <p className="text-purple-700 italic pl-5.5 break-words [overflow-wrap:anywhere]">"{task.shiftedNote}"</p>
              )}
            </div>
          )}

          {task.isShifted && task.shiftedByName && (
            <div className="rounded-xl bg-purple-50/80 p-3.5 border border-purple-100 text-xs text-purple-900 space-y-1">
              <div className="flex items-center gap-2 font-semibold">
                <ArrowRightLeft size={14} className="text-purple-600 shrink-0" />
                <span>Shifted to you by {task.shiftedByName}</span>
                {task.parentTaskId && <span className="text-[10px] bg-purple-100 px-1.5 py-0.5 rounded text-purple-700 font-mono">({task.parentTaskId})</span>}
              </div>
              {task.shiftedNote && (
                <p className="text-purple-700 italic pl-5.5 break-words [overflow-wrap:anywhere]">"{task.shiftedNote}"</p>
              )}
            </div>
          )}

          {(() => {
            const displayNotes = (task.notes || '')
              .replace(/\n?\[AHL_SHIFT \{[^\n]*\}\]/g, '')
              .replace(/(\[Shifted by [^\]]+\]):\s*(?=\n|$)/g, '$1')
              .trim();
            if (!displayNotes) return null;
            return (
              <div className="bg-gray-50 rounded-xl p-3 min-w-0">
                <p className="text-xs text-gray-500 font-medium mb-1">Notes</p>
                <p className="whitespace-pre-line text-sm text-gray-700 break-words [overflow-wrap:anywhere]">{displayNotes}</p>
              </div>
            );
          })()}

          {task.status === 'Dead Requested' && (
            <div className="flex gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-rose-800">
              <AlertOctagon size={18} className="mt-0.5 shrink-0 text-rose-600" />
              <div>
                <p className="text-sm font-semibold">Dead Status Requested (Awaiting Admin Approval)</p>
                <p className="text-xs">
                  {task.delayReason ? `Remark: "${task.delayReason}". ` : ''}
                  Admin review is required before this task is officially marked Dead.
                </p>
              </div>
            </div>
          )}

          {task.status === 'Dead' && (
            <div className="flex gap-3 rounded-md border border-red-200 bg-red-50 p-3 text-red-800">
              <AlertOctagon size={18} className="mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold">This task is marked Dead</p>
                {task.delayReason && (
                  <p className="text-xs mt-0.5">
                    <span className="font-medium">Reason:</span> {task.delayReason}
                  </p>
                )}
                <p className="text-xs text-red-700/80 mt-0.5">It needs attention before work can continue or completion can be recorded.</p>
              </div>
            </div>
          )}

          {/* Timeline */}
          <div className="space-y-1.5">
            {task.acceptedAt && <TimelineItem icon={CheckCircle2} color="text-blue-500" label="Accepted" date={task.acceptedAt} />}
            {task.completedAt && <TimelineItem icon={CheckCircle2} color="text-green-500" label="Completed" date={task.completedAt} />}
            {task.verifiedAt && <TimelineItem icon={CheckCircle2} color="text-brand-500" label="Verified" date={task.verifiedAt} />}
          </div>

          {/* ── Actions ── */}
          <div className="border-t border-gray-100 pt-4 space-y-3">
            {!isTimelySheet && (
              <div className="rounded-md border border-gray-200 bg-white p-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-gray-700">
                  <MessageSquare size={13} /> Add remark
                </p>
                <textarea
                  value={remark}
                  onChange={event => setRemark(event.target.value)}
                  placeholder="Add an update, blocker, or comment..."
                  className="input h-20 resize-none"
                  maxLength={1000}
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  <ActionButton
                    label="Add Remark"
                    onClick={() => {
                      if (!remark.trim()) return toast.error('Add a remark first');
                      doAction('remark', { remark });
                    }}
                    loading={loading === 'remark'}
                    color="blue"
                  />
                  {canChangeDead && task.status !== 'Dead' && task.status !== 'Dead Requested' && !isDone && (
                    <ActionButton
                      label={isAdmin ? 'Flag Dead' : 'Request Dead'}
                      onClick={() => {
                        if (!remark.trim()) return toast.error('A remark explaining why the task is Dead is required');
                        doAction('dead', { remark });
                      }}
                      loading={loading === 'dead'}
                      color="red"
                    />
                  )}
                  {canChangeDead && task.status === 'Dead' && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!remark.trim()) return toast.error('Add a revival remark first');
                        doAction('revive', { remark });
                      }}
                      disabled={loading === 'revive'}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 px-3 py-2 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-60"
                    >
                      {loading === 'revive' ? <Loader2 size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                      Revive Task
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Shift Task Action */}
            {canShift && (
              <div className="flex items-center justify-between rounded-xl bg-purple-50/60 p-3 border border-purple-100">
                <div className="text-xs text-purple-900">
                  <p className="font-semibold">Need someone else to handle this?</p>
                  <p className="text-purple-700 text-[11px]">Shift this task to a team member while retaining tracking.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShiftModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white px-3 py-1.5 text-xs font-semibold shadow-xs transition-colors"
                >
                  <ArrowRightLeft size={13} />
                  Shift Task
                </button>
              </div>
            )}

            {/* Undo completion is only allowed for recurring tasks, not one-time tasks */}
            {isDone && ['Daily', 'Weekly', 'Monthly'].includes(task.category) && !task.childTaskId && !isTimelySheet && (isAssignee || isAdmin) && (
              <ActionButton label="Undo completion" onClick={() => doAction('uncomplete')} loading={loading === 'uncomplete'} color="blue" />
            )}
            {/* Assignee / Admin actions */}
            {isVoiceUpTask ? (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-800">
                Managed by <strong>HelpDesk</strong> — resolution, acceptance, and closing must be completed in HelpDesk.
              </div>
            ) : (isAssignee || isAdmin) && (
              <div className="flex gap-2 flex-wrap w-full">
                {['Pending Accept', 'In Progress', 'Overdue'].includes(task.status) && !task.childTaskId && !isDone && task.revisionStatus !== 'requested' && (
                  <ActionButton
                    label="Mark Complete"
                    onClick={async () => {
                      if (!isAdmin && !task.endDate && !acceptEndDate) {
                        toast.error('Please set a due date before completing');
                        return;
                      }
                      if (!task.endDate && acceptEndDate) {
                        if (!isAdmin && indiaDayOffset(createdDayKey, acceptEndDate) > 10) {
                          setPendingApprovalDates({ startDate: acceptStartDate, endDate: acceptEndDate });
                          setDueDateApprovalReason('');
                          setShowDueDateApprovalModal(true);
                          return;
                        }
                        const saved = await doAction('set-dates', { startDate: acceptStartDate, endDate: acceptEndDate });
                        if (!saved) return;
                      }
                      doAction('complete');
                    }}
                    loading={loading === 'complete'}
                    color="green"
                  />
                )}
              </div>
            )}

            {/* Delete Task Section for Admins */}
            {canDelete && (
              <div className="border-t border-gray-100 pt-3">
                {confirmDelete ? (
                  <div className="flex items-center justify-between rounded-xl bg-red-50 p-3">
                    <span className="text-xs font-semibold text-red-700">Are you sure you want to delete this task?</span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={deleteTask}
                        disabled={loading === 'delete'}
                        className="rounded-lg bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
                      >
                        {loading === 'delete' ? 'Deleting...' : 'Yes, Delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="rounded-lg bg-gray-200 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 text-xs text-red-600 font-medium hover:text-red-700 hover:underline"
                  >
                    <Trash2 size={13} /> Delete Task
                  </button>
                )}
              </div>
            )}

            {/* Verification actions (Checker, Delegator, or Admin) */}
            {canVerify && (
              <ActionButton label="Verify Task" onClick={() => doAction('verify')} loading={loading === 'verify'} color="brand" />
            )}

            {/* ── Date Management ── */}
            {!isTimelySheet && (isAssignee || isHandoff || isAdmin) && (task.status === 'In Progress' || task.status === 'Delay Requested' || task.status === 'Overdue') && task.endDate && !isDone && (
              <div className="bg-orange-50 rounded-xl p-3 border border-orange-100">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-xs font-semibold text-orange-800 flex items-center gap-1.5">
                    <Calendar size={13} /> Date Management
                  </p>
                  <RevisionBadge status={task.revisionStatus} />
                </div>

                {task.revisionStatus === 'requested' ? (
                  <div className="mt-2 text-xs space-y-1.5 bg-white/90 rounded-lg p-2.5 border border-orange-200">
                    <p className="font-semibold text-orange-900 flex items-center gap-1.5">
                      <Clock size={12} className="text-orange-600 animate-pulse" /> Revision Requested (Pending Approval)
                    </p>
                    {task.delayedDate && (
                      <p className="text-gray-700">
                        <span className="font-medium text-gray-500">Requested New Date:</span>{' '}
                        <span className="font-semibold text-gray-900">{formatDate(task.delayedDate)}</span>
                      </p>
                    )}
                    {task.delayReason && (
                      <p className="text-gray-700">
                        <span className="font-medium text-gray-500">Reason:</span>{' '}
                        <span className="italic text-gray-800">{task.delayReason}</span>
                      </p>
                    )}
                    <p className="text-[11px] text-gray-500 pt-0.5">
                      Waiting for checker ({task.handoffName || 'Checker'}) to review.
                    </p>
                  </div>
                ) : isAssignee ? (
                  <button
                    onClick={() => setShowRevision(!showRevision)}
                    className="text-xs text-orange-700 font-medium hover:underline"
                  >
                    {showRevision ? 'Cancel' : '+ Request Revised Date'}
                  </button>
                ) : null}

                {showRevision && task.revisionStatus !== 'requested' && isAssignee && (
                  <div className="mt-3 space-y-2">
                    <div>
                      <label className="label text-orange-700">Requested New Date</label>
                      <input
                        type="date"
                        value={revisionDate}
                        onChange={e => setRevisionDate(e.target.value)}
                        className="input"
                        min={new Date().toISOString().split('T')[0]}
                      />
                    </div>
                    <div>
                      <label className="label text-orange-700">Reason</label>
                      <textarea
                        value={revisionReason}
                        onChange={e => setRevisionReason(e.target.value)}
                        placeholder="Explain why the date needs to change..."
                        className="input resize-none h-20"
                      />
                    </div>
                    <ActionButton
                      label="Submit Request"
                      onClick={submitRevision}
                      loading={loading === 'revision'}
                      color="orange"
                    />
                  </div>
                )}
              </div>
            )}

            {/* Revision / Dead decision */}
            {!isTimelySheet && task.revisionStatus === 'requested' && (() => {
              const isInitialDueDateApproval = !task.endDate;
              const canDecideThisRevision = (task.status === 'Dead Requested' || isInitialDueDateApproval) ? isAdmin : (isHandoff || isAdmin);
              return (
                <div className={cn('rounded-xl p-3 border', task.status === 'Dead Requested' ? 'bg-rose-50 border-rose-200' : 'bg-yellow-50 border-yellow-200')}>
                  <p className={cn('text-xs font-semibold mb-2 flex items-center gap-1.5', task.status === 'Dead Requested' ? 'text-rose-900' : 'text-yellow-800')}>
                    {task.status === 'Dead Requested' ? <AlertOctagon size={13} className="text-rose-600" /> : <RefreshCw size={13} />}
                    {task.status === 'Dead Requested'
                      ? 'Dead Approval Required (Admin Only)'
                      : isInitialDueDateApproval
                      ? 'Due Date Delay Approval (>10 Days - Admin Only)'
                      : 'Due Date Delay Decision Required'}
                  </p>
                  {isInitialDueDateApproval && (task.createdAt || task.dayKey) && (
                    <p className="text-xs text-yellow-900 mb-1">
                      <span className="font-medium">Task Assigned Date:</span> {formatDate(task.createdAt || task.dayKey)}
                    </p>
                  )}
                  {task.status !== 'Dead Requested' && task.delayedDate && (
                    <p className="text-xs text-yellow-900 mb-1">
                      <span className="font-medium">Requested Date:</span> {formatDate(task.delayedDate)}
                    </p>
                  )}
                  {task.delayReason && (
                    <p className={cn('text-xs mb-3', task.status === 'Dead Requested' ? 'text-rose-800' : 'text-yellow-800')}>
                      <span className="font-medium">{task.status === 'Dead Requested' ? 'Remark / Blocker:' : 'Reason:'}</span> {task.delayReason}
                    </p>
                  )}
                  {canDecideThisRevision ? (
                    <div className="flex gap-2">
                      <ActionButton
                        label={task.status === 'Dead Requested' ? 'Approve Dead' : 'Approve'}
                        onClick={() => decideRevision('approved', task.taskId)}
                        loading={loading === 'revision-approved'}
                        color={task.status === 'Dead Requested' ? 'red' : 'green'}
                      />
                      <ActionButton
                        label={task.status === 'Dead Requested' ? 'Reject Request' : 'Reject'}
                        onClick={() => decideRevision('rejected', task.taskId)}
                        loading={loading === 'revision-rejected'}
                        color={task.status === 'Dead Requested' ? 'gray' : 'red'}
                      />
                    </div>
                  ) : (
                    <p className="text-xs text-amber-700 italic">
                      {isInitialDueDateApproval ? 'Awaiting Admin approval' : 'Awaiting Checker / Admin decision'}
                    </p>
                  )}
                </div>
              );
            })()}

            {/* End of actions */}
          </div>
        </div>
      </div>

      {showDueDateApprovalModal && pendingApprovalDates && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-[2px]" onClick={() => setShowDueDateApprovalModal(false)}>
          <div className="bg-white rounded-2xl shadow-modal w-full max-w-md p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Due Date Approval Required</h3>
                <p className="mt-1 text-xs text-amber-700">
                  Due dates more than 10 days from task creation ({formatDate(createdDayKey)}) will be sent for Admin approval.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDueDateApprovalModal(false)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
              >
                <X size={16} />
              </button>
            </div>
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
              Selected Due Date: <span className="font-semibold">{formatDate(pendingApprovalDates.endDate)}</span>
            </div>
            <div>
              <label className="label text-gray-700">Remark (required) *</label>
              <textarea
                value={dueDateApprovalReason}
                onChange={e => setDueDateApprovalReason(e.target.value)}
                placeholder="Explain why more than 10 days is required..."
                className="input resize-none h-24 text-xs"
                autoFocus
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDueDateApprovalModal(false)}
                disabled={loading === 'due-date-approval'}
                className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitDueDateApproval}
                disabled={loading === 'due-date-approval' || !dueDateApprovalReason.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {loading === 'due-date-approval' && <Loader2 size={12} className="animate-spin" />}
                OK, Send for Approval
              </button>
            </div>
          </div>
        </div>
      )}

      {showShiftModal && (
        <ShiftTaskModal
          task={task}
          currentUser={currentUser ?? { uid: currentUid, name: '', role: userRole }}
          users={users}
          onClose={() => setShowShiftModal(false)}
          onShifted={(updatedParent) => {
            onUpdate(updatedParent);
            onClose();
          }}
        />
      )}
    </div>,
    document.body,
  );
}

function Detail({ icon: Icon, label, value, className }: {
  icon: any; label: React.ReactNode; value: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn('bg-gray-50 rounded-xl p-3', className)}>
      <div className="flex items-center gap-1.5 mb-0.5">
        <Icon size={12} className="text-gray-400 shrink-0" />
        <div className="text-[11px] text-gray-400 font-medium flex-1 min-w-0">{label}</div>
      </div>
      <div className="text-sm font-medium text-gray-700">{value}</div>
    </div>
  );
}

function TimelineItem({ icon: Icon, color, label, date }: {
  icon: any; color: string; label: string; date: string;
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-gray-500">
      <Icon size={13} className={color} />
      <span>{label}:</span>
      <span className="text-gray-700">{formatDateTime(date)}</span>
    </div>
  );
}

function RevisionBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    none: 'bg-gray-100 text-gray-500',
    requested: 'bg-yellow-100 text-yellow-700',
    accepted: 'bg-green-100 text-green-700',
    rejected: 'bg-red-100 text-red-700',
  };
  const labels: Record<string, string> = {
    none: 'No revision',
    requested: 'Revision requested',
    accepted: 'Revision accepted',
    rejected: 'Revision rejected',
  };
  return (
    <span className={cn('badge text-[10px]', map[status] ?? map.none)}>
      {labels[status] ?? status}
    </span>
  );
}

function ActionButton({ label, onClick, loading: isLoading, color }: {
  label: string; onClick: () => void; loading: boolean; color: string;
}) {
  const colors: Record<string, string> = {
    blue: 'bg-blue-600 hover:bg-blue-700 text-white',
    green: 'bg-green-600 hover:bg-green-700 text-white',
    brand: 'bg-brand-600 hover:bg-brand-700 text-white',
    orange: 'bg-orange-600 hover:bg-orange-700 text-white',
    red: 'bg-red-600 hover:bg-red-700 text-white',
  };
  return (
    <button
      onClick={onClick}
      disabled={isLoading}
      className={cn(
        'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors disabled:opacity-60',
        colors[color] ?? colors.blue,
      )}
    >
      {isLoading && <Loader2 size={12} className="animate-spin" />}
      {label}
    </button>
  );
}
