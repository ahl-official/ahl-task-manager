'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertCircle, CalendarDays, Check, ChevronDown, FileText, Loader2, Mic, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { TeamMember, VoiceDraft } from '@/lib/drafts/normalize';

async function request(url: string, method: string, body: unknown) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ success: false, error: `Request failed (${res.status})` }));
  if (!data.success) throw new Error(data.error);
  return data.data;
}

// YYYY-MM-DD in the viewer's own time zone, to compare with date inputs.
const dayKey = (date: Date) => date.toLocaleDateString('sv-SE');

const NO_FILTERS = { search: '', person: '', from: '', to: '', due: '', priority: '' };
type Filters = typeof NO_FILTERS;

function matches(draft: VoiceDraft, f: Filters) {
  const recorded = dayKey(new Date(draft.createdAt));
  const today = dayKey(new Date());
  const nextWeek = dayKey(new Date(Date.now() + 7 * 864e5));
  const due = draft.dueDate;
  const priority = draft.category === 'One Time' ? draft.priority : 'Low';
  return (
    (!f.search || `${draft.description} ${draft.notes} ${draft.spokenAssignee}`.toLowerCase().includes(f.search.trim().toLowerCase()))
    && (!f.person || (f.person === 'none' ? !draft.assigneeUid : f.person === 'some' ? !!draft.assigneeUid : draft.assigneeUid === f.person))
    && (!f.from || recorded >= f.from)
    && (!f.to || recorded <= f.to)
    && (!f.priority || priority === f.priority)
    && (!f.due
      || (f.due === 'none' && !due)
      || (f.due === 'now' && !!due && due <= today)
      || (f.due === 'overdue' && !!due && due < today)
      || (f.due === 'today' && due === today)
      || (f.due === 'week' && due >= today && due <= nextWeek))
  );
}

function recordedAt(iso: string) {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const day = dayKey(date) === dayKey(new Date()) ? 'Today'
    : dayKey(date) === dayKey(new Date(Date.now() - 864e5)) ? 'Yesterday'
    : date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${time}`;
}

const patchDraft = (id: string, body: unknown) => request(`/api/drafts/${encodeURIComponent(id)}`, 'PATCH', body);

export default function DraftsClient({ team, currentUid }: { team: TeamMember[]; currentUid: string }) {
  const [drafts, setDrafts] = useState<VoiceDraft[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [openId, setOpenId] = useState('');
  const [transcriptOf, setTranscriptOf] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  // The less used filters stay folded away so the tasks come first.
  const [showFilters, setShowFilters] = useState(false);
  // Drafts as they are on screen, edits included, so filters and counts follow them.
  const [live, setLive] = useState<Record<string, VoiceDraft>>({});
  const track = useCallback((form: VoiceDraft) => setLive(current => ({ ...current, [form.id]: form })), []);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/drafts', { cache: 'no-store' });
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setDrafts(data.data);
      setLoadError('');
    } catch (err: any) {
      setLoadError(err.message ?? 'Failed to load drafts');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const remove = (id: string) => setDrafts(list => list?.filter(draft => draft.id !== id) ?? null);

  const filter = (field: keyof Filters, value: string) => setFilters(current => ({ ...current, [field]: value }));
  const current = (draft: VoiceDraft) => live[draft.id] ?? draft;
  const count = (f: Partial<Filters>) => drafts?.filter(draft => matches(current(draft), { ...NO_FILTERS, ...f })).length ?? 0;
  // The opened card stays put, even if an edit means it no longer matches.
  const shown = new Set(drafts?.filter(draft => draft.id === openId || matches(current(draft), filters)).map(draft => draft.id));
  const filtering = Object.values(filters).some(Boolean);

  // Drafts from one recording sit together, newest recording first.
  const groups = new Map<string, VoiceDraft[]>();
  for (const draft of drafts ?? []) groups.set(draft.batchId, [...(groups.get(draft.batchId) ?? []), draft]);

  const summary = [
    { label: 'Waiting for review', value: drafts?.length ?? 0, set: {}, colour: 'text-gray-900' },
    { label: 'Needs a person', value: count({ person: 'none' }), set: { person: 'none' }, colour: 'text-amber-600' },
    { label: 'Ready to send', value: count({ person: 'some' }), set: { person: 'some' }, colour: 'text-indigo-600' },
    { label: 'Due today or late', value: count({ due: 'now' }), set: { due: 'now' }, colour: 'text-red-600' },
  ];
  const extraCount = [filters.priority, filters.from, filters.to, filters.due].filter(Boolean).length;

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Sir Voice Drafts</h1>
          <p className="mt-0.5 text-sm text-gray-500">Nothing is assigned or sent until you approve it</p>
        </div>
        <Link href="/record" className="btn-primary shrink-0"><Mic size={16} /> Record</Link>
      </div>

      {loadError && (
        <div className="card p-4 text-sm text-red-600">
          {loadError} <button type="button" className="btn-ghost" onClick={() => void load()}>Try again</button>
        </div>
      )}
      {!drafts && !loadError && <div className="flex justify-center py-16"><Loader2 className="animate-spin text-gray-400" /></div>}
      {drafts?.length === 0 && (
        <div className="card flex flex-col items-center gap-3 px-6 py-14 text-center">
          <span className="rounded-full bg-indigo-50 p-4 text-indigo-600"><Mic size={24} /></span>
          <p className="font-medium text-gray-900">No drafts waiting</p>
          <p className="max-w-xs text-sm text-gray-500">Record a meeting and its tasks will appear here for review.</p>
        </div>
      )}

      {!!drafts?.length && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {summary.map(item => {
              const active = item.set.person ? filters.person === item.set.person : item.set.due ? filters.due === item.set.due : !filtering;
              return (
                <button key={item.label} type="button" aria-pressed={active} onClick={() => setFilters({ ...NO_FILTERS, ...item.set })}
                  className={`card px-4 py-3 text-left transition sm:py-4 hover:-translate-y-0.5 ${active ? 'ring-2 ring-indigo-500' : ''}`}>
                  <span className={`block text-xl sm:text-2xl font-semibold tabular-nums ${item.colour}`}>{item.value}</span>
                  <span className="mt-0.5 block text-xs text-gray-500">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap gap-2">
              <label className="relative w-full min-w-0 sm:w-auto sm:flex-1">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input type="search" aria-label="Search" className="input !pl-9" placeholder="Search tasks" value={filters.search} onChange={e => filter('search', e.target.value)} />
              </label>
              <select aria-label="Person" className="input min-w-0 flex-1 sm:w-44 sm:flex-none" value={filters.person} onChange={e => filter('person', e.target.value)}>
                <option value="">Everyone</option>
                <option value="none">Not assigned</option>
                <option value="some">Assigned</option>
                {team.map(member => <option key={member.uid} value={member.uid}>{member.name}</option>)}
              </select>
              <button type="button" aria-expanded={showFilters} className="btn-secondary shrink-0" onClick={() => setShowFilters(open => !open)}>
                <SlidersHorizontal size={16} /> Filters
                {extraCount > 0 && <span className="rounded-full bg-indigo-600 px-1.5 text-xs text-white">{extraCount}</span>}
              </button>
            </div>

            <div className={`card grid-cols-2 gap-3 p-4 lg:grid-cols-4 ${showFilters ? 'grid' : 'hidden'}`}>
              <label>
                <span className="label">Priority</span>
                <select className="input" value={filters.priority} onChange={e => filter('priority', e.target.value)}>
                  <option value="">Any priority</option>
                  {['High', 'Medium', 'Low'].map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
              <label>
                <span className="label">Due date</span>
                <select className="input" value={filters.due} onChange={e => filter('due', e.target.value)}>
                  <option value="">Any due date</option>
                  <option value="now">Due today or late</option>
                  <option value="overdue">Overdue</option>
                  <option value="today">Due today</option>
                  <option value="week">Due in the next 7 days</option>
                  <option value="none">No due date</option>
                </select>
              </label>
              <label>
                <span className="label">Recorded from</span>
                <input type="date" className="input" value={filters.from} max={filters.to || undefined} onChange={e => filter('from', e.target.value)} />
              </label>
              <label>
                <span className="label">Recorded to</span>
                <input type="date" className="input" value={filters.to} min={filters.from || undefined} onChange={e => filter('to', e.target.value)} />
              </label>
            </div>

            {filtering && (
              <p className="flex items-center gap-2 px-1 text-sm text-gray-500">
                Showing {shown.size} of {drafts.length}
                <button type="button" className="font-medium text-indigo-600 hover:underline" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>
              </p>
            )}
          </div>

          {shown.size === 0 && <div className="card p-6 text-center text-sm text-gray-500">No task matches these filters.</div>}
        </>
      )}

      {Array.from(groups, ([batchId, batch]) => (
        // Rows are hidden rather than removed by the filter, so typed changes are kept.
        <section key={batchId} hidden={!batch.some(draft => shown.has(draft.id))} className="card overflow-hidden">
          <header className="flex items-center gap-3 border-b border-gray-100 bg-gray-50/70 px-4 py-3">
            <span className="rounded-lg bg-indigo-100 p-2 text-indigo-600"><Mic size={16} /></span>
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-gray-900">{recordedAt(batch[0].createdAt)}</h2>
              <p className="text-xs text-gray-500">{batch.length} {batch.length === 1 ? 'task' : 'tasks'} from this recording</p>
            </div>
            {batch[0].transcript && (
              <button type="button" aria-expanded={transcriptOf === batchId} className="btn-ghost shrink-0"
                onClick={() => setTranscriptOf(id => (id === batchId ? '' : batchId))}>
                <FileText size={16} /> <span className="sr-only sm:not-sr-only">{transcriptOf === batchId ? 'Hide' : 'Transcript'}</span>
              </button>
            )}
          </header>
          {transcriptOf === batchId && (
            <p className="max-h-60 overflow-y-auto whitespace-pre-wrap border-b border-gray-100 bg-gray-50/70 px-4 py-3 text-sm leading-relaxed text-gray-600">
              {batch[0].transcript}
            </p>
          )}
          <div className="divide-y divide-gray-100">
            {batch.map(draft => (
              <div key={draft.id} hidden={!shown.has(draft.id)}>
                <DraftRow
                  draft={draft} team={team} currentUid={currentUid}
                  open={openId === draft.id} onToggle={() => setOpenId(id => (id === draft.id ? '' : draft.id))}
                  onChange={track}
                  onDone={() => remove(draft.id)} onReload={load}
                />
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const PRIORITY_STYLE = { High: 'bg-red-50 text-red-700', Medium: 'bg-amber-50 text-amber-700', Low: 'bg-gray-100 text-gray-600' };

// One card in the list; opens to the full form. It stays mounted when closed, so typed changes are kept.
function DraftRow({ draft, team, currentUid, open, onToggle, onChange, onDone, onReload }: {
  draft: VoiceDraft;
  team: TeamMember[];
  currentUid: string;
  open: boolean;
  onToggle: () => void;
  onChange: (form: VoiceDraft) => void;
  onDone: () => void;
  onReload: () => Promise<void>;
}) {
  const [form, setForm] = useState(draft);
  const [busy, setBusy] = useState(false);
  useEffect(() => onChange(form), [form, onChange]);
  const recurring = form.category !== 'One Time';
  const set = (field: keyof VoiceDraft, value: string) => setForm(current => ({ ...current, [field]: value }));

  const edits = () => ({
    description: form.description,
    assigneeUid: form.assigneeUid,
    checkerUid: form.checkerUid,
    priority: form.priority,
    category: form.category,
    dueDate: form.dueDate,
    notes: form.notes,
  });

  // Save edits as soon as a field is left, so a closed tab doesn't lose them.
  const save = () => {
    if (draft.status === 'draft' && !busy) patchDraft(draft.id, edits()).catch(err => toast.error(err.message));
  };

  // Choosing a person from the card saves at once: there is no field to leave.
  const assign = (uid: string) => {
    set('assigneeUid', uid);
    patchDraft(draft.id, { assigneeUid: uid }).catch(err => toast.error(err.message));
  };

  async function approve() {
    if (!form.description.trim() || !form.assigneeUid) {
      toast.error('Add the task and choose who will do it');
      return;
    }
    setBusy(true);
    try {
      await patchDraft(draft.id, { ...edits(), status: 'creating' });
      let task: { taskId: string };
      try {
        task = await request('/api/tasks', 'POST', {
          description: form.description.trim(),
          assignedTo: form.assigneeUid,
          handoffUid: form.checkerUid || currentUid,
          category: form.category,
          priority: recurring ? 'Low' : form.priority,
          startDate: '',
          endDate: form.dueDate,
          notes: form.notes,
          department: '',
        });
      } catch (err) {
        await patchDraft(draft.id, { status: 'draft' });
        throw err;
      }
      await patchDraft(draft.id, { status: 'created', taskId: task.taskId });
      toast.success(`Task ${task.taskId} created`);
      onDone();
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to create task');
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  async function move(status: 'discarded' | 'draft') {
    setBusy(true);
    try {
      await patchDraft(draft.id, { status });
      if (status === 'discarded') onDone();
      else await onReload();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (draft.status === 'creating') {
    return (
      <div className="p-4 space-y-3">
        <p className="text-sm text-gray-900">{draft.description}</p>
        <p className="text-sm text-amber-700">Approval did not finish. Check All Tasks before trying again, so it is not created twice.</p>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => move('draft')}>Not in All Tasks, move back</button>
          <Link href="/admin/tasks" className="btn-ghost">Open All Tasks</Link>
        </div>
      </div>
    );
  }

  const who = team.find(member => member.uid === form.assigneeUid)?.name;
  const due = form.dueDate ? new Date(`${form.dueDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'No due date';

  const late = !!form.dueDate && form.dueDate <= dayKey(new Date());

  return (
    <div className={open ? 'bg-indigo-50/30' : ''}>
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-w-0 flex-1 items-start gap-3 text-left">
          <span aria-hidden className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${who ? 'bg-indigo-100 text-indigo-700' : 'bg-amber-100 text-amber-700'}`}>
            {who ? who.charAt(0).toUpperCase() : <AlertCircle size={18} />}
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block text-sm font-medium leading-snug text-gray-900 ${open ? '' : 'line-clamp-2'}`}>
              {form.description || 'No task text'}
            </span>
            {!open && form.notes && <span className="mt-0.5 block text-xs text-gray-500 line-clamp-1">{form.notes}</span>}
            <span className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${late ? 'bg-red-50 text-red-700' : 'bg-gray-100 text-gray-600'}`}>
                <CalendarDays size={12} /> {due}
              </span>
              <span className={`rounded-full px-2 py-0.5 ${PRIORITY_STYLE[recurring ? 'Low' : form.priority]}`}>
                {recurring ? form.category : form.priority}
              </span>
              {!who && draft.spokenAssignee && <span className="text-amber-700">Heard &quot;{draft.spokenAssignee}&quot;</span>}
            </span>
          </span>
        </button>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 pl-12 sm:flex sm:shrink-0 sm:pl-0">
          <select aria-label="Who will do this" className="input sm:w-40" value={form.assigneeUid} onChange={e => assign(e.target.value)}>
            <option value="">Choose who</option>
            {team.map(member => <option key={member.uid} value={member.uid}>{member.name}</option>)}
          </select>
          <button type="button" className={who && !open ? 'btn-primary' : 'btn-secondary'} onClick={onToggle}>
            {open ? 'Close' : 'Review'}
            <ChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-3 border-t border-gray-100 bg-white p-4">
          <label className="block">
            <span className="label">Task</span>
            <textarea className="input resize-none h-20" value={form.description} onChange={e => set('description', e.target.value)} onBlur={save} />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label>
              <span className="label">Checker</span>
              <select className="input" value={form.checkerUid} onChange={e => set('checkerUid', e.target.value)} onBlur={save}>
                <option value="">Choose a person</option>
                {team.map(member => <option key={member.uid} value={member.uid}>{member.name}</option>)}
              </select>
            </label>
            <label>
              <span className="label">Repeats</span>
              <select className="input" value={form.category} onChange={e => set('category', e.target.value)} onBlur={save}>
                {['One Time', 'Daily', 'Weekly', 'Monthly'].map(value => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label>
              <span className="label">Priority</span>
              <select className="input" value={recurring ? 'Low' : form.priority} disabled={recurring} onChange={e => set('priority', e.target.value)} onBlur={save}>
                {['High', 'Medium', 'Low'].map(value => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label>
              <span className="label">{recurring ? 'First due date' : 'Due date'}</span>
              <input type="date" className="input" value={form.dueDate} onChange={e => set('dueDate', e.target.value)} onBlur={save} />
            </label>
            <label>
              <span className="label">Notes</span>
              <input className="input" value={form.notes} onChange={e => set('notes', e.target.value)} onBlur={save} />
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary flex-1 justify-center py-3 sm:flex-none sm:py-2" disabled={busy} onClick={approve}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Approve and send
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => move('discarded')}>
              <Trash2 size={16} /> Discard
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
