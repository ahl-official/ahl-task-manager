'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, Loader2, Mic, Trash2 } from 'lucide-react';
import type { TeamMember, VoiceDraft } from '@/lib/drafts/normalize';

async function request(url: string, method: string, body: unknown) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({ success: false, error: `Request failed (${res.status})` }));
  if (!data.success) throw new Error(data.error);
  return data.data;
}

const patchDraft = (id: string, body: unknown) => request(`/api/drafts/${encodeURIComponent(id)}`, 'PATCH', body);

export default function DraftsClient({ team, currentUid }: { team: TeamMember[]; currentUid: string }) {
  const [drafts, setDrafts] = useState<VoiceDraft[] | null>(null);
  const [loadError, setLoadError] = useState('');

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

  return (
    <div className="p-4 sm:p-6 max-w-2xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Voice Drafts</h1>
          <p className="mt-0.5 text-sm text-gray-500">Nothing is assigned or sent until you approve it</p>
        </div>
        <Link href="/record" className="btn-primary"><Mic size={16} /> Record</Link>
      </div>

      {loadError && (
        <div className="card p-4 text-sm text-red-600">
          {loadError} <button type="button" className="btn-ghost" onClick={() => void load()}>Try again</button>
        </div>
      )}
      {!drafts && !loadError && <Loader2 className="animate-spin text-gray-400" />}
      {drafts?.length === 0 && <div className="card p-6 text-sm text-gray-500">No drafts waiting.</div>}

      {drafts?.map(draft => (
        <DraftCard key={draft.id} draft={draft} team={team} currentUid={currentUid} onDone={() => remove(draft.id)} onReload={load} />
      ))}
    </div>
  );
}

function DraftCard({ draft, team, currentUid, onDone, onReload }: {
  draft: VoiceDraft;
  team: TeamMember[];
  currentUid: string;
  onDone: () => void;
  onReload: () => Promise<void>;
}) {
  const [form, setForm] = useState(draft);
  const [busy, setBusy] = useState(false);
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
      <div className="card p-4 space-y-3">
        <p className="text-sm text-gray-900">{draft.description}</p>
        <p className="text-sm text-amber-700">Approval did not finish. Check All Tasks before trying again, so it is not created twice.</p>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => move('draft')}>Not in All Tasks, move back</button>
          <Link href="/admin/tasks" className="btn-ghost">Open All Tasks</Link>
        </div>
      </div>
    );
  }

  const person = (label: string, field: 'assigneeUid' | 'checkerUid') => (
    <label>
      <span className="label">{label}</span>
      <select className="input" value={form[field]} onChange={e => set(field, e.target.value)} onBlur={save}>
        <option value="">Choose a person</option>
        {team.map(member => <option key={member.uid} value={member.uid}>{member.name}</option>)}
      </select>
    </label>
  );

  return (
    <div className="card p-4 space-y-3">
      <label className="block">
        <span className="label">Task</span>
        <textarea className="input resize-none h-20" value={form.description} onChange={e => set('description', e.target.value)} onBlur={save} />
      </label>

      {!form.assigneeUid && draft.spokenAssignee && (
        <p className="text-xs text-amber-700">Heard &quot;{draft.spokenAssignee}&quot;, but could not tell who that is. Please choose.</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {person('Who', 'assigneeUid')}
        {person('Checker', 'checkerUid')}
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

      <details className="text-xs text-gray-500">
        <summary className="cursor-pointer">What was said</summary>
        <p className="mt-1 whitespace-pre-wrap">{draft.transcript}</p>
      </details>

      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={approve}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Approve and send
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => move('discarded')}>
          <Trash2 size={16} /> Discard
        </button>
      </div>
    </div>
  );
}
