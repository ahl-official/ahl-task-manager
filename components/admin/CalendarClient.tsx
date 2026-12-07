'use client';

import { useEffect, useState, useMemo } from 'react';
import {
  format, startOfMonth, endOfMonth, eachDayOfInterval,
  isSameDay, isSameMonth, isToday, addMonths, subMonths, getDay,
} from 'date-fns';
import { Building2, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn, PRIORITY_DOT, STATUS_COLORS } from '@/lib/utils';
import TaskModal from '@/components/shared/TaskModal';
import type { TaskSerialized } from '@/types';
import { deduplicateDepartments, matchDepartment } from '@/lib/utils/departments';

interface Props {
  tasks: TaskSerialized[];
  users: { uid: string; name: string; department: string; isActive?: boolean }[];
}

export default function CalendarClient({ tasks, users }: Props) {
  const [taskItems, setTaskItems] = useState(tasks);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedTask, setSelectedTask] = useState<TaskSerialized | null>(null);
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [userFilter, setUserFilter]     = useState('all');

  useEffect(() => {
    if (!departmentFilter) { setTaskItems([]); return; }
    const controller = new AbortController();
    const month = format(currentDate, 'yyyy-MM');
    fetch(`/api/tasks/calendar?${new URLSearchParams({ department: departmentFilter, month })}`, { signal: controller.signal })
      .then(response => response.json())
      .then(result => { if (!controller.signal.aborted && result.success) setTaskItems(result.data); })
      .catch(() => { if (!controller.signal.aborted) setTaskItems([]); });
    return () => controller.abort();
  }, [departmentFilter, currentDate]);

  useEffect(() => {
    setTaskItems(tasks);
  }, [tasks]);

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

  const days = useMemo(() => {
    const start = startOfMonth(currentDate);
    const end   = endOfMonth(currentDate);
    return eachDayOfInterval({ start, end });
  }, [currentDate]);

  const departments = useMemo(() =>
    deduplicateDepartments([
      ...users.map(user => user.department),
      ...taskItems.map(task => task.department),
    ]),
    [taskItems, users],
  );

  const departmentUsers = useMemo(() =>
    users
      .filter(user => user.isActive !== false && matchDepartment(user.department, departmentFilter))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [departmentFilter, users],
  );

  const filteredTasks = useMemo(() => {
    if (!departmentFilter) return [];

    const departmentTasks = taskItems.filter(task => matchDepartment(task.department, departmentFilter));
    return userFilter === 'all'
      ? departmentTasks
      : departmentTasks.filter(task => task.assignedTo === userFilter);
  }, [taskItems, departmentFilter, userFilter]);

  const departmentTaskCount = filteredTasks.length;
  const scheduledTaskCount = filteredTasks.filter(task => task.delayedDate ?? task.endDate).length;

  function getTasksForDay(day: Date) {
    return filteredTasks.filter(task => {
      const date = task.delayedDate ?? task.endDate;
      if (!date) return false;
      return isSameDay(new Date(date), day);
    });
  }

  // Pad start of month
  const startPadding = getDay(startOfMonth(currentDate));

  return (
    <div className="p-4 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Calendar</h1>
          <p className="text-sm text-gray-500">Task due dates overview</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {/* Department filter */}
          <select
            value={departmentFilter}
            onChange={e => {
              setDepartmentFilter(e.target.value);
              setUserFilter('all');
              setSelectedTask(null);
            }}
            className="input py-1.5 text-xs w-full sm:w-auto sm:min-w-[180px]"
          >
            <option value="">Select Department</option>
            {departments.map(department => (
              <option key={department} value={department}>{department}</option>
            ))}
          </select>

          {/* User filter */}
          <select
            value={userFilter}
            onChange={e => setUserFilter(e.target.value)}
            className="input py-1.5 text-xs w-full sm:w-auto sm:min-w-[160px]"
            disabled={!departmentFilter}
          >
            <option value="all">All Individuals</option>
            {departmentUsers.map(u => (
              <option key={u.uid} value={u.uid}>{u.name}</option>
            ))}
          </select>

          {/* Month nav */}
          <div className="flex flex-1 sm:flex-initial items-center justify-between gap-1 bg-white border border-gray-200 rounded-xl p-1">
            <button
              onClick={() => setCurrentDate(d => subMonths(d, 1))}
              className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-600"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="px-2 sm:px-3 text-xs sm:text-sm font-semibold text-gray-800 sm:min-w-[130px] text-center">
              {format(currentDate, 'MMMM yyyy')}
            </span>
            <button
              onClick={() => setCurrentDate(d => addMonths(d, 1))}
              className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-600"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <button
            onClick={() => setCurrentDate(new Date())}
            className="btn-secondary py-1.5 text-xs shrink-0"
          >
            Today
          </button>
        </div>
      </div>

      {departmentFilter && (
        <div className="card border-0 bg-gray-50 px-4 py-3">
          <p className="text-xs font-medium text-gray-400">Calendar Scope</p>
          <p className="mt-1 text-sm font-semibold text-gray-900">
            {departmentFilter} - {scheduledTaskCount} scheduled task{scheduledTaskCount === 1 ? '' : 's'}
          </p>
        </div>
      )}

      {/* Calendar grid */}
      {!departmentFilter ? (
        <div className="card flex min-h-[360px] flex-col items-center justify-center p-8 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
            <Building2 size={22} />
          </div>
          <h2 className="text-base font-semibold text-gray-900">Select a department</h2>
          <p className="mt-1 max-w-sm text-sm text-gray-400">
            Calendar data is shown department-wise. Choose a department from the dropdown above to view its task dates.
          </p>
        </div>
      ) : (
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <div className="min-w-[640px]">
            {/* Day headers */}
            <div className="grid grid-cols-7 border-b border-gray-100">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
                <div key={d} className="py-2.5 text-center text-xs font-semibold text-gray-400">
                  {d}
                </div>
              ))}
            </div>

            {/* Days */}
            <div className="grid grid-cols-7">
              {/* Padding cells */}
              {Array.from({ length: startPadding }).map((_, i) => (
                <div key={`pad-${i}`} className="min-h-[100px] border-b border-r border-gray-50 bg-gray-50/50" />
              ))}

              {days.map(day => {
                const dayTasks  = getTasksForDay(day);
                const isCurrentMonth = isSameMonth(day, currentDate);
                const showMax   = 3;
                const overflow  = dayTasks.length - showMax;

                return (
                  <div
                    key={day.toISOString()}
                    className={cn(
                      'min-h-[100px] border-b border-r border-gray-100 p-1.5 transition-colors',
                      !isCurrentMonth && 'bg-gray-50/30',
                      isToday(day) && 'bg-brand-50/40',
                    )}
                  >
                    <p className={cn(
                      'text-xs font-medium mb-1 w-6 h-6 flex items-center justify-center rounded-full',
                      isToday(day)
                        ? 'bg-brand-600 text-white'
                        : 'text-gray-500',
                    )}>
                      {format(day, 'd')}
                    </p>

                    <div className="space-y-0.5">
                      {dayTasks.slice(0, showMax).map(task => (
                        <button
                          key={task.taskId}
                          onClick={() => setSelectedTask(task)}
                          className="w-full text-left flex items-center gap-1 bg-white rounded-md px-1.5 py-1 text-[10px] font-medium text-gray-700 hover:bg-brand-50 border border-gray-100 hover:border-brand-200 transition-colors truncate"
                        >
                          <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', PRIORITY_DOT[task.priority])} />
                          <span className="truncate">{task.description}</span>
                        </button>
                      ))}
                      {overflow > 0 && (
                        <p className="text-[10px] text-brand-600 font-medium pl-1">+{overflow} more</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Task modal */}
      {selectedTask && (
        <TaskModal
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
          role="admin"
          currentUid=""
          onUpdate={updateTask}
          onDelete={removeTask}
        />
      )}
    </div>
  );
}
