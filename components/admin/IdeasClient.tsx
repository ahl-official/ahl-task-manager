'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Loader2, MessageSquare, Plus, Search, Settings as SettingsIcon, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { cn, formatDate } from '@/lib/utils';
import { ideaTaskDescription } from '@/lib/ideas/taskDescription';
import { canAssignTask } from '@/lib/utils/hierarchy';
import type { UserRole } from '@/types';

interface IdeaRemark {
  id: string;
  ideaId: string;
  authorUid: string | null;
  authorName: string;
  text: string;
  createdAt: string;
}

interface IdeaPerson {
  uid: string | null;
  name: string | null;
  wa: string | null;
  note: string | null;
  department: string;
  taskCreated: boolean;
  linkedTaskId: string | null;
}

interface Idea {
  id: string;
  content: string;
  mediaUrl: string | null;
  mediaMimetype: string | null;
  people: IdeaPerson[];
  createdByName: string | null;
  status: 'Open' | 'Dead Requested' | 'Dead';
  deadRemark: string | null;
  deadRequestedBy: string | null;
  createdAt: string;
  remarksCount: number;
}

type ActiveUser = { uid: string; name: string; department: string; role: UserRole };

const STATUS_COLORS: Record<string, string> = {
  Open: 'bg-blue-100 text-blue-700',
  'Dead Requested': 'bg-amber-100 text-amber-700',
  Dead: 'bg-gray-200 text-gray-600',
};

const TABS = ['All', 'Open', 'Dead Requested', 'Dead'] as const;

export default function IdeasClient({
  users,
  isAdmin,
  role,
  myDepartment,
  currentUid,
}: {
  users: ActiveUser[];
  isAdmin: boolean;
  role?: UserRole;
  myDepartment?: string;
  currentUid?: string;
}) {
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<(typeof TABS)[number]>('All');
  const [departmentFilter, setDepartmentFilter] = useState('All');
  const [creatorFilter, setCreatorFilter] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [openRemarksId, setOpenRemarksId] = useState<string | null>(null);
  const [remarksByIdea, setRemarksByIdea] = useState<Record<string, IdeaRemark[]>>({});
  const [remarksLoading, setRemarksLoading] = useState<string | null>(null);
  const [remarkDraft, setRemarkDraft] = useState('');
  const [savingRemark, setSavingRemark] = useState(false);
  const [showCreateIdea, setShowCreateIdea] = useState(false);
  const [ideaDraft, setIdeaDraft] = useState('');
  const [ideaDraftUids, setIdeaDraftUids] = useState<string[]>([]);
  const [ideaDraftSearch, setIdeaDraftSearch] = useState('');
  const [savingIdea, setSavingIdea] = useState(false);
  const [selectedPeople, setSelectedPeople] = useState<Record<string, number[]>>({});
  const [creatingIdeaId, setCreatingIdeaId] = useState<string | null>(null);
  const [assigningIdeaId, setAssigningIdeaId] = useState<string | null>(null);
  const [assignmentUids, setAssignmentUids] = useState<string[]>([]);
  const [assignmentSearch, setAssignmentSearch] = useState('');
  const [savingAssignment, setSavingAssignment] = useState(false);
  const [deadRequestIdeaId, setDeadRequestIdeaId] = useState<string | null>(null);
  const [deadRemarkInput, setDeadRemarkInput] = useState('');
  const [savingDeadRequest, setSavingDeadRequest] = useState(false);
  const [decidingIdeaId, setDecidingIdeaId] = useState<string | null>(null);
  const [expandedPeopleIds, setExpandedPeopleIds] = useState<Record<string, boolean>>({});
  const isIntern = role === 'intern';

  function togglePeopleExpanded(ideaId: string) {
    setExpandedPeopleIds(current => ({ ...current, [ideaId]: !current[ideaId] }));
  }

  async function load() {
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetch('/api/ideas');
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setIdeas(data.data);
      setHasMore(Boolean(data.hasMore));
      setNextCursor(data.nextCursor || null);
    } catch (err: any) {
      setLoadError(true);
      toast.error(err.message || 'Failed to load ideas');
    } finally {
      setLoading(false);
    }
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(`/api/ideas?cursor=${encodeURIComponent(nextCursor)}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setIdeas(current => {
        const seen = new Set(current.map(idea => idea.id));
        return [...current, ...data.data.filter((idea: Idea) => !seen.has(idea.id))];
      });
      setHasMore(Boolean(data.hasMore));
      setNextCursor(data.nextCursor || null);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load more ideas');
    } finally {
      setLoadingMore(false);
    }
  }

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  async function loadRemarks(ideaId: string) {
    setRemarksLoading(ideaId);
    try {
      const res = await fetch(`/api/ideas/${encodeURIComponent(ideaId)}/remarks`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setRemarksByIdea(current => ({ ...current, [ideaId]: data.data }));
    } catch (err: any) {
      toast.error(err.message || 'Failed to load remarks');
    } finally {
      setRemarksLoading(null);
    }
  }

  function toggleRemarks(ideaId: string) {
    setOpenRemarksId(current => {
      const next = current === ideaId ? null : ideaId;
      if (next && !remarksByIdea[next]) void loadRemarks(next);
      return next;
    });
  }

  async function submitRemark(idea: Idea) {
    const text = remarkDraft.trim();
    if (!text) return;
    setSavingRemark(true);
    try {
      const res = await fetch(`/api/ideas/${encodeURIComponent(idea.id)}/remarks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not add remark');
      setRemarksByIdea(current => ({ ...current, [idea.id]: [...(current[idea.id] || []), data.data] }));
      setIdeas(current => current.map(item => item.id === idea.id ? { ...item, remarksCount: item.remarksCount + 1 } : item));
      setRemarkDraft('');
    } catch (err: any) {
      toast.error(err.message || 'Could not add remark');
    } finally {
      setSavingRemark(false);
    }
  }

  async function patch(id: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/ideas/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
  }

  async function createIdea() {
    setSavingIdea(true);
    try {
      const res = await fetch('/api/ideas', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ content: ideaDraft.trim(), uids: ideaDraftUids }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Could not create idea');
      toast.success(`Idea ${data.data.id} created`);
      setShowCreateIdea(false);
      setIdeaDraft('');
      setIdeaDraftUids([]);
      setIdeaDraftSearch('');
      setTab('All');
      await load();
    } catch (err: any) { toast.error(err.message || 'Could not create idea'); }
    finally { setSavingIdea(false); }
  }

  function handleReassign(idea: Idea) {
    setAssigningIdeaId(idea.id);
    setAssignmentUids(idea.people.map(person => person.uid).filter((uid): uid is string => Boolean(uid) && users.some(user => user.uid === uid)));
    setAssignmentSearch('');
  }

  async function saveReassignment(idea: Idea) {
    const people = assignmentUids.map(uid => {
      const user = users.find(item => item.uid === uid)!;
      const existing = idea.people.find(person => person.uid === uid);
      return {
        uid: user.uid,
        name: user.name,
        wa: existing?.wa || null,
        note: existing?.note || null,
        department: user.department,
        taskCreated: Boolean(existing?.taskCreated),
        linkedTaskId: existing?.linkedTaskId || null,
      };
    });
    for (const linked of idea.people.filter(person => person.taskCreated && !assignmentUids.includes(person.uid || ''))) {
      people.push({ uid: linked.uid || '', name: linked.name || '', wa: linked.wa, note: linked.note,
        department: linked.department, taskCreated: true, linkedTaskId: linked.linkedTaskId });
    }
    setSavingAssignment(true);
    try {
      await patch(idea.id, { action: 'assign', people });
      toast.success('Reassigned');
      setAssigningIdeaId(null);
      setSelectedPeople(current => ({ ...current, [idea.id]: [] }));
      await load();
    } catch (err: any) { toast.error(err.message || 'Failed to reassign'); }
    finally { setSavingAssignment(false); }
  }

  function handleMarkDead(idea: Idea) {
    setDeadRequestIdeaId(idea.id);
    setDeadRemarkInput('');
  }

  async function submitDeadRequest(idea: Idea) {
    const remark = deadRemarkInput.trim();
    if (!remark) { toast.error(isAdmin ? 'Add a reason' : 'Add a reason for the admin'); return; }
    setSavingDeadRequest(true);
    try {
      await patch(idea.id, { action: 'request_dead', remark });
      // Admin doesn't need to approve their own request — close it immediately.
      if (isAdmin) await patch(idea.id, { action: 'decide_dead', decision: 'approve' });
      window.dispatchEvent(new Event('idea-dead-pending-change'));
      toast.success(isAdmin ? 'Marked Dead' : 'Dead request sent for admin approval');
      setDeadRequestIdeaId(null);
      await load();
    } catch (err: any) { toast.error(err.message || 'Failed to close idea'); }
    finally { setSavingDeadRequest(false); }
  }

  async function handleDecideDead(idea: Idea, decision: 'approve' | 'reject') {
    if (decidingIdeaId) return;
    setDecidingIdeaId(idea.id);
    try {
      await patch(idea.id, { action: 'decide_dead', decision });
      window.dispatchEvent(new Event('idea-dead-pending-change'));
      toast.success(decision === 'approve' ? 'Marked Dead' : 'Dead request rejected');
      await load();
    } catch (err: any) { toast.error(err.message || 'Failed to decide'); }
    finally { setDecidingIdeaId(null); }
  }

  async function handleRevive(idea: Idea) {
    if (decidingIdeaId) return;
    setDecidingIdeaId(idea.id);
    try {
      await patch(idea.id, { action: 'revive' });
      toast.success('Idea reopened');
      await load();
    } catch (err: any) { toast.error(err.message || 'Failed to revive'); }
    finally { setDecidingIdeaId(null); }
  }

  function toggleSelectedPerson(ideaId: string, personIndex: number) {
    setSelectedPeople(current => {
      const selected = new Set(current[ideaId] || []);
      if (selected.has(personIndex)) selected.delete(personIndex);
      else selected.add(personIndex);
      return { ...current, [ideaId]: Array.from(selected) };
    });
  }

  async function handleCreateTasks(idea: Idea) {
    const indices = (selectedPeople[idea.id] || []).filter(index => {
      const person = idea.people[index];
      return person && !person.taskCreated && person.uid && canCreateTaskFor(person);
    });
    if (indices.length === 0 || creatingIdeaId) return;
    setCreatingIdeaId(idea.id);
    const created: string[] = [];
    const errors: string[] = [];
    try {
      for (const index of indices) {
        const person = idea.people[index];
        try {
          const createRes = await fetch('/api/tasks', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              assignedTo: person.uid,
              category: 'One Time',
              priority: 'Medium',
              ideaId: idea.id,
              ideaPersonIndex: index,
            }),
          });
          const result = await createRes.json();
          if (!createRes.ok || !result.success) throw new Error(result.error || 'Task creation failed');
          created.push(`${person.name || person.wa}: ${result.data.taskId}`);
        } catch (err: any) {
          errors.push(`${person.name || person.wa}: ${err.message || 'Failed'}`);
        }
      }
      if (created.length) toast.success(`Created ${created.length} task${created.length === 1 ? '' : 's'}: ${created.join(', ')}`);
      if (errors.length) toast.error(`Could not create ${errors.length} task${errors.length === 1 ? '' : 's'}: ${errors.join(', ')}`);
      setSelectedPeople(current => ({ ...current, [idea.id]: [] }));
      await load();
    } finally {
      setCreatingIdeaId(null);
    }
  }

  const departmentOptions = useMemo(() => Array.from(new Set(ideas.flatMap(idea => idea.people.map(p => p.department)))).sort(), [ideas]);
  const creatorOptions = useMemo(() => Array.from(new Set(ideas.map(idea => idea.createdByName).filter((name): name is string => Boolean(name)))).sort(), [ideas]);

  const rows = useMemo(() => ideas
    .filter(idea => tab === 'All' || idea.status === tab)
    .filter(idea => departmentFilter === 'All' || idea.people.some(p => p.department === departmentFilter))
    .filter(idea => creatorFilter === 'All' || idea.createdByName === creatorFilter)
    .filter(idea => !dateFrom || idea.createdAt.slice(0, 10) >= dateFrom)
    .filter(idea => !dateTo || idea.createdAt.slice(0, 10) <= dateTo)
    .filter(idea => !query.trim() || [idea.id, idea.content, idea.createdByName || '',
      ...idea.people.flatMap(person => [person.name || '', person.department])]
      .some(value => value.toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a, b) => (isAdmin ? Number(b.status === 'Dead Requested') - Number(a.status === 'Dead Requested') : 0)
      || Date.parse(b.createdAt) - Date.parse(a.createdAt)), [ideas, isAdmin, query, tab, departmentFilter, creatorFilter, dateFrom, dateTo]);
  const assigningIdea = ideas.find(idea => idea.id === assigningIdeaId);
  const deadRequestIdea = ideas.find(idea => idea.id === deadRequestIdeaId);
  const pendingDeadCount = isAdmin ? ideas.filter(idea => idea.status === 'Dead Requested').length : 0;

  function canCreateTaskFor(person: IdeaPerson): boolean {
    if (isIntern) return false;
    const assignee = users.find(user => user.uid === person.uid);
    if (!assignee) return false;
    if (isAdmin) return true;
    return !!myDepartment && person.department === myDepartment
      && canAssignTask({ uid: currentUid || '', role: role || 'member', department: myDepartment }, { ...assignee, isActive: true });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map(t => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              aria-pressed={tab === t}
              className={cn('rounded-full px-3 py-1.5 text-xs font-medium border transition-colors', tab === t ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50')}
            >
              {t} <span className="ml-1 opacity-70">{t === 'All' ? ideas.length : ideas.filter(idea => idea.status === t).length}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <button type="button" onClick={() => setShowSettings(s => !s)} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50">
              <SettingsIcon size={14} /> Settings
            </button>
          )}
          <button type="button" onClick={() => setShowCreateIdea(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white hover:bg-brand-700">
            <Plus size={14} /> New idea
          </button>
        </div>
      </div>

      {showSettings && isAdmin && <IdeaSettingsPanel onClose={() => setShowSettings(false)} />}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative max-w-xl flex-1 min-w-[220px]">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Search ideas, people, or departments" aria-label="Search ideas"
            className="input !pl-9" />
        </div>
        <select value={departmentFilter} onChange={event => setDepartmentFilter(event.target.value)}
          aria-label="Filter by department" className="input w-auto text-sm">
          <option value="All">All departments</option>
          {departmentOptions.map(dep => <option key={dep} value={dep}>{dep}</option>)}
        </select>
        <select value={creatorFilter} onChange={event => setCreatorFilter(event.target.value)}
          aria-label="Filter by creator" className="input w-auto text-sm">
          <option value="All">All creators</option>
          {creatorOptions.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <input type="date" value={dateFrom} onChange={event => setDateFrom(event.target.value)}
          aria-label="From date" className="input w-auto text-sm" />
        <span className="text-xs text-gray-400">to</span>
        <input type="date" value={dateTo} onChange={event => setDateTo(event.target.value)}
          aria-label="To date" className="input w-auto text-sm" />
        {(departmentFilter !== 'All' || creatorFilter !== 'All' || dateFrom || dateTo) && (
          <button type="button" onClick={() => { setDepartmentFilter('All'); setCreatorFilter('All'); setDateFrom(''); setDateTo(''); }}
            className="rounded-lg border border-gray-200 px-2.5 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50">
            Clear filters
          </button>
        )}
      </div>

      {isAdmin && tab === 'All' && pendingDeadCount > 0 && (
        <button type="button" onClick={() => setTab('Dead Requested')}
          className="w-full rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-left text-sm font-medium text-amber-900">
          {pendingDeadCount} idea{pendingDeadCount === 1 ? '' : 's'} waiting for your Dead approval — review requests
        </button>
      )}

      {showCreateIdea && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Create idea">
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-lg font-semibold text-gray-900">New idea</h2>
            <p className="mt-1 text-sm text-gray-500">Write the idea and choose who should see it.</p>
            <label htmlFor="idea-draft" className="mt-4 block text-xs font-semibold text-gray-700">Idea</label>
            <textarea id="idea-draft" value={ideaDraft} onChange={event => setIdeaDraft(event.target.value)}
              maxLength={5000} rows={4} placeholder="What should the team consider or work on?"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            <p className="mt-3 text-xs font-semibold text-gray-700">People to notify {isAdmin ? '(optional)' : '(select at least one)'}</p>
            <input value={ideaDraftSearch} onChange={event => setIdeaDraftSearch(event.target.value)}
              placeholder="Search people" aria-label="Search people for new idea"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-gray-200 p-1">
              {users.filter(user => (isAdmin || user.department === myDepartment)
                && `${user.name} ${user.department}`.toLowerCase().includes(ideaDraftSearch.toLowerCase())).map(user => (
                <label key={user.uid} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-gray-50">
                  <input type="checkbox" checked={ideaDraftUids.includes(user.uid)} disabled={savingIdea}
                    onChange={() => setIdeaDraftUids(current => current.includes(user.uid)
                      ? current.filter(uid => uid !== user.uid) : [...current, user.uid])} />
                  <span>{user.name} <span className="text-gray-500">· {user.department}</span></span>
                </label>
              ))}
              {!users.some(user => (isAdmin || user.department === myDepartment)
                && `${user.name} ${user.department}`.toLowerCase().includes(ideaDraftSearch.toLowerCase())) && (
                <p className="px-2 py-4 text-center text-sm text-gray-500">No people match your search.</p>
              )}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreateIdea(false)} disabled={savingIdea}
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm">Cancel</button>
              <button type="button" onClick={() => void createIdea()}
                disabled={savingIdea || !ideaDraft.trim() || (!isAdmin && ideaDraftUids.length === 0)}
                className="rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {savingIdea ? 'Creating…' : 'Create idea'}
              </button>
            </div>
          </div>
        </div>
      )}

      {assigningIdea && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={`Reassign ${assigningIdea.id}`}>
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-semibold text-gray-900">Assign people to {assigningIdea.id}</h2>
            <p className="mt-1 text-xs text-gray-500">Select one or more people. Anyone with a linked task stays assigned.</p>
            <input
              value={assignmentSearch}
              onChange={event => setAssignmentSearch(event.target.value)}
              placeholder="Search people or departments"
              aria-label="Search people or departments"
              className="mt-4 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
            />
            <div className="mt-3 max-h-64 space-y-1 overflow-y-auto">
              {users.filter(user => `${user.name} ${user.department}`.toLowerCase().includes(assignmentSearch.toLowerCase())).map(user => {
                const linked = assigningIdea.people.some(person => person.uid === user.uid && person.taskCreated);
                return (
                  <label key={user.uid} className="flex items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-gray-50">
                    <input type="checkbox" checked={assignmentUids.includes(user.uid)} disabled={linked || savingAssignment}
                      onChange={() => setAssignmentUids(current => current.includes(user.uid)
                        ? current.filter(uid => uid !== user.uid) : [...current, user.uid])} />
                    <span className="min-w-0 flex-1 truncate">{user.name} <span className="text-gray-500">· {user.department}</span></span>
                    {linked && <span className="text-xs text-green-700">Task linked</span>}
                  </label>
                );
              })}
              {!users.some(user => `${user.name} ${user.department}`.toLowerCase().includes(assignmentSearch.toLowerCase())) && (
                <p className="px-2 py-4 text-center text-sm text-gray-500">No people match your search.</p>
              )}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setAssigningIdeaId(null)} disabled={savingAssignment}
                className="rounded-md border border-gray-300 px-3 py-2 text-sm">Cancel</button>
              <button type="button" onClick={() => saveReassignment(assigningIdea)} disabled={savingAssignment}
                className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
                {savingAssignment ? 'Saving…' : 'Save assignment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deadRequestIdea && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={`Request Dead approval for ${deadRequestIdea.id}`}>
          <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-semibold text-gray-900">{isAdmin ? 'Mark idea Dead' : 'Request Dead approval'}</h2>
            <p className="mt-1 text-sm text-gray-600">
              {isAdmin ? `This closes ${deadRequestIdea.id} immediately — no approval needed.` : `An admin will review ${deadRequestIdea.id} and your reason before closing it.`}
            </p>
            <textarea value={deadRemarkInput} onChange={event => setDeadRemarkInput(event.target.value)}
              placeholder="Why should this idea be marked Dead?" rows={4}
              className="mt-4 w-full rounded-md border border-gray-300 px-3 py-2 text-sm" />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setDeadRequestIdeaId(null)} disabled={savingDeadRequest}
                className="rounded-md border border-gray-300 px-3 py-2 text-sm">Cancel</button>
              <button type="button" onClick={() => submitDeadRequest(deadRequestIdea)} disabled={savingDeadRequest || !deadRemarkInput.trim()}
                className="rounded-md bg-amber-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
                {savingDeadRequest ? (isAdmin ? 'Closing…' : 'Sending…') : (isAdmin ? 'Mark Dead' : 'Send to admin')}
              </button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16 text-gray-400"><Loader2 className="animate-spin" /></div>
      ) : loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-8 text-center text-sm text-red-800">
          <p>Ideas could not be loaded.</p>
          <button type="button" onClick={() => void load()} className="mt-3 rounded-lg bg-white px-4 py-2 font-medium shadow-sm">Try again</button>
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-200 py-16 text-center text-sm text-gray-500">
          {query.trim() ? 'No ideas match your search.' : tab === 'All' ? 'No ideas here yet.' : `No ${tab.toLowerCase()} ideas here.`}
        </div>
      ) : (
        <>
          {/* Card View */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {rows.map(idea => {
              const anyTaskCreated = idea.people.some(p => p.taskCreated);
              const taskText = ideaTaskDescription(idea.content, idea.people);
              const selected = (selectedPeople[idea.id] || []).filter(index => {
                const person = idea.people[index];
                return person && !person.taskCreated && canCreateTaskFor(person);
              });
              const available = idea.people.filter(person => !person.taskCreated && canCreateTaskFor(person)).length;
              // Selecting someone implies the full detail is open, so the checkbox stays visible.
              const peopleExpanded = Boolean(expandedPeopleIds[idea.id]) || selected.length > 0;
              return (
                <div key={idea.id} className="card flex h-full flex-col gap-3 border border-gray-200 bg-white p-4 shadow-sm transition-shadow hover:shadow-md sm:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md bg-gray-50 px-2 py-0.5 font-mono text-xs font-semibold text-brand-700">{idea.id}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-gray-400">{formatDate(idea.createdAt)}</span>
                      <span className={cn('badge text-[10px] font-semibold', STATUS_COLORS[idea.status])}>{idea.status}</span>
                    </div>
                  </div>

                  <div>
                    <p className="whitespace-pre-wrap text-sm font-medium text-gray-900 leading-snug">{taskText || 'No description provided'}</p>
                    {idea.mediaUrl && (
                      idea.mediaMimetype?.startsWith('image/') ? (
                        <a href={`/api/ideas/media?url=${encodeURIComponent(idea.mediaUrl)}`} target="_blank" rel="noreferrer">
                          <img src={`/api/ideas/media?url=${encodeURIComponent(idea.mediaUrl)}`} alt="Attachment" className="mt-2 max-h-40 rounded-lg border border-gray-200 object-cover" />
                        </a>
                      ) : (
                        <a href={`/api/ideas/media?url=${encodeURIComponent(idea.mediaUrl)}`} target="_blank" rel="noreferrer"
                          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-brand-600 underline">📎 View attachment</a>
                      )
                    )}
                    {idea.createdByName && <p className="mt-1 text-[11px] text-gray-500">Added by {idea.createdByName}</p>}
                    {idea.status !== 'Open' && idea.deadRemark && <p className="mt-1 text-[11px] text-amber-700">Dead request{idea.deadRequestedBy ? ` by ${idea.deadRequestedBy}` : ''}: {idea.deadRemark}</p>}
                  </div>

                  <div className="border-t border-gray-100 pt-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => togglePeopleExpanded(idea.id)}
                        disabled={selected.length > 0}
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-500 hover:text-gray-700 disabled:cursor-default"
                      >
                        People and tasks {idea.people.length > 0 && `(${idea.people.length})`}
                        {idea.people.length > 0 && <ChevronDown size={12} className={cn('transition-transform', peopleExpanded && 'rotate-180')} />}
                      </button>
                      {idea.status === 'Open' && available > 0 && <span className="text-[11px] text-gray-500">Choose one or more people</span>}
                    </div>
                    {idea.people.length === 0 ? (
                      <span className="inline-block text-xs text-gray-400">Unassigned</span>
                    ) : !peopleExpanded ? (
                      <div className="flex flex-wrap gap-1.5">
                        {idea.people.map((p, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => togglePeopleExpanded(idea.id)}
                            className={cn(
                              'rounded-full border px-2.5 py-1 text-[11px] font-medium',
                              p.taskCreated ? 'border-green-200 bg-green-50 text-green-800' : 'border-gray-200 bg-gray-50 text-gray-700',
                            )}
                          >
                            {p.name || (p.wa ? `Unassigned (${p.wa})` : 'Unassigned')}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {idea.people.map((p, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-2.5 py-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-gray-800 truncate">
                                {p.name ? `${p.name}${p.note ? ` (${p.note})` : ''}` : <span className="text-gray-400">Unassigned{p.wa ? ` (${p.wa})` : ''}</span>}
                              </div>
                              <div className="text-[11px] text-gray-500">{p.department}</div>
                              {p.linkedTaskId && <div className="text-[11px] font-medium text-green-700">Task {p.linkedTaskId} created</div>}
                            </div>
                            {!p.taskCreated && idea.status === 'Open' && canCreateTaskFor(p) && (
                              <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-green-700 shrink-0">
                                <input
                                  type="checkbox"
                                  checked={(selectedPeople[idea.id] || []).includes(idx)}
                                  onChange={() => toggleSelectedPerson(idea.id, idx)}
                                  disabled={creatingIdeaId === idea.id}
                                />
                                Create task
                              </label>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {!isIntern && idea.status === 'Open' && selected.length > 0 && (
                      <div className="rounded-lg border border-green-200 bg-green-50 p-3">
                        <p className="mb-2 text-xs text-green-900">{selected.length} {selected.length === 1 ? 'person selected' : 'people selected'} · one separate task per person</p>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => setSelectedPeople(current => ({ ...current, [idea.id]: [] }))}
                            disabled={creatingIdeaId === idea.id} className="rounded-lg border border-green-300 bg-white px-3 py-2 text-xs font-medium text-green-800 disabled:opacity-50">Clear</button>
                          <button
                            type="button"
                            onClick={() => handleCreateTasks(idea)}
                            disabled={creatingIdeaId === idea.id || !taskText}
                            className="flex-1 rounded-lg bg-green-700 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
                          >
                            {creatingIdeaId === idea.id ? 'Creating tasks…' : `Create ${selected.length} task${selected.length === 1 ? '' : 's'}`}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="border-t border-gray-100 pt-2.5">
                    <button type="button" onClick={() => toggleRemarks(idea.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 hover:text-gray-900">
                      <MessageSquare size={13} />
                      {idea.remarksCount > 0 ? `${idea.remarksCount} remark${idea.remarksCount === 1 ? '' : 's'}` : 'Add a remark'}
                      <ChevronDown size={13} className={cn('transition-transform', openRemarksId === idea.id && 'rotate-180')} />
                    </button>
                    {openRemarksId === idea.id && (
                      <div className="mt-2.5 space-y-2 rounded-lg bg-gray-50 p-3">
                        {remarksLoading === idea.id ? (
                          <div className="flex items-center justify-center py-3 text-gray-400"><Loader2 size={14} className="animate-spin" /></div>
                        ) : (remarksByIdea[idea.id] || []).length === 0 ? (
                          <p className="text-xs text-gray-400">No remarks yet.</p>
                        ) : (
                          <div className="max-h-48 space-y-2 overflow-y-auto">
                            {(remarksByIdea[idea.id] || []).map(remark => (
                              <div key={remark.id} className="rounded-md bg-white px-2.5 py-2 text-xs shadow-sm">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-gray-800">{remark.authorName}</span>
                                  <span className="text-[10px] text-gray-400">{formatDate(remark.createdAt)}</span>
                                </div>
                                <p className="mt-0.5 whitespace-pre-wrap text-gray-700">{remark.text}</p>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex items-center gap-2 pt-1">
                          <input
                            value={remarkDraft}
                            onChange={event => setRemarkDraft(event.target.value)}
                            onKeyDown={event => { if (event.key === 'Enter' && !savingRemark) void submitRemark(idea); }}
                            placeholder="Add a remark…"
                            maxLength={2000}
                            className="flex-1 rounded-md border border-gray-300 px-2.5 py-1.5 text-xs"
                          />
                          <button type="button" onClick={() => void submitRemark(idea)} disabled={savingRemark || !remarkDraft.trim()}
                            className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">
                            {savingRemark ? 'Adding…' : 'Add'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2.5 text-xs">
                    {(isAdmin || role === 'leader') && idea.status === 'Open' && (
                      <button type="button" onClick={() => handleReassign(idea)} className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 font-medium text-brand-700 hover:bg-brand-100">Edit people</button>
                    )}
                    {idea.status === 'Open' && !anyTaskCreated && (
                      <button type="button" onClick={() => handleMarkDead(idea)} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 font-medium text-amber-800 hover:bg-amber-100">
                        {isAdmin ? 'Mark Dead' : 'Request to close'}
                      </button>
                    )}
                    {isAdmin && idea.status === 'Dead Requested' && (
                      <>
                        <button type="button" onClick={() => handleDecideDead(idea, 'approve')} disabled={decidingIdeaId === idea.id} className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 font-medium text-gray-800 disabled:opacity-50">Approve close</button>
                        <button type="button" onClick={() => handleDecideDead(idea, 'reject')} disabled={decidingIdeaId === idea.id} className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 font-medium text-gray-700 disabled:opacity-50">Keep open</button>
                      </>
                    )}
                    {isAdmin && idea.status === 'Dead' && (
                      <button type="button" onClick={() => handleRevive(idea)} disabled={decidingIdeaId === idea.id} className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 font-medium text-gray-700 disabled:opacity-50">Revive</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button type="button" onClick={() => void loadMore()} disabled={loadingMore}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-50">
                {loadingMore ? 'Loading…' : 'Load more ideas'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function IdeaSettingsPanel({ onClose }: { onClose: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [groupIds, setGroupIds] = useState<string[]>(['']);
  const [wahaSession, setWahaSession] = useState('processC');
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/ideas/settings').then(r => r.json()).then(res => {
      if (res.success) {
        const ids: string[] = res.data.allowedGroupIds || [];
        setGroupIds(ids.length ? ids : ['']);
        setWahaSession(res.data.wahaSession || 'processC');
        setEnabled(!!res.data.enabled);
      }
      setLoaded(true);
    }).catch(() => setLoaded(true));
  }, []);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch('/api/ideas/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          allowedGroupIds: groupIds.map(s => s.trim()).filter(Boolean),
          wahaSession,
          enabled,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      toast.success('Idea List settings saved');
      onClose();
    } catch (err: any) {
      toast.error(err.message || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Idea List Settings</h2>
            <p className="mt-1 text-sm text-gray-500">Control which WhatsApp group(s) feed the Idea List, and whether capture is on.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        {!loaded ? (
          <div className="flex items-center justify-center py-10 text-sm text-gray-400">
            <Loader2 size={18} className="mr-2 animate-spin" /> Loading settings…
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
              <div>
                <p className="text-sm font-medium text-gray-900">Idea capture enabled</p>
                <p className="text-xs text-gray-500">When off, `/idea` messages in the groups below are ignored entirely.</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={enabled}
                onClick={() => setEnabled(v => !v)}
                className={cn(
                  'relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-1',
                  enabled ? 'bg-emerald-500' : 'bg-gray-300',
                )}
              >
                <span
                  className={cn(
                    'pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out',
                    enabled ? 'translate-x-5' : 'translate-x-0',
                  )}
                />
              </button>
            </div>

            <div>
              <label className="text-sm font-medium text-gray-700">Allowed WhatsApp groups</label>
              <p className="mt-0.5 text-xs text-gray-500">Only `/idea` messages posted in these groups are captured. Add as many as you need.</p>
              <div className="mt-2 space-y-2">
                {groupIds.map((gid, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="flex h-9 w-7 shrink-0 items-center justify-center text-xs font-medium text-gray-400">{i + 1}.</span>
                    <input
                      value={gid}
                      onChange={e => setGroupIds(prev => prev.map((v, idx) => (idx === i ? e.target.value : v)))}
                      placeholder="120363198199965148@g.us"
                      className="input flex-1 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setGroupIds(prev => (prev.length > 1 ? prev.filter((_, idx) => idx !== i) : ['']))}
                      className="shrink-0 rounded-md p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="Remove group"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setGroupIds(prev => [...prev, ''])}
                className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-dashed border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
              >
                <Plus size={14} /> Add another group
              </button>
            </div>

            <div>
              <label className="text-sm font-medium text-gray-700">WAHA session to listen on</label>
              <input value={wahaSession} onChange={e => setWahaSession(e.target.value)} className="input mt-1 text-sm" />
              <p className="mt-1 text-xs text-gray-400">Swap this to test with a different number before pointing it at the real one.</p>
            </div>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="btn-secondary">Cancel</button>
          <button type="button" onClick={save} disabled={saving || !loaded} className="btn-primary">
            {saving ? <Loader2 size={14} className="animate-spin" /> : null}
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
}
