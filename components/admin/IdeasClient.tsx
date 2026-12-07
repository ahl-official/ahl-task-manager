'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Settings as SettingsIcon } from 'lucide-react';
import { toast } from 'sonner';
import { cn, formatDate } from '@/lib/utils';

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
  people: IdeaPerson[];
  createdByName: string | null;
  status: 'Open' | 'Dead Requested' | 'Dead';
  deadRemark: string | null;
  createdAt: string;
}

type ActiveUser = { uid: string; name: string; department: string };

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
}: {
  users: ActiveUser[];
  isAdmin: boolean;
  role?: string;
  myDepartment?: string;
}) {
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<(typeof TABS)[number]>('All');
  const [showSettings, setShowSettings] = useState(false);
  const isIntern = role === 'intern';

  async function load() {
    setLoading(true);
    try {
      const qs = tab === 'All' ? '' : `?status=${encodeURIComponent(tab)}`;
      const res = await fetch(`/api/ideas${qs}`);
      const data = await res.json();
      if (!data.success) throw new Error(data.error);
      setIdeas(data.data);
    } catch (err: any) {
      toast.error(err.message || 'Failed to load ideas');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tab]);

  async function patch(id: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/ideas/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error);
  }

  async function handleReassign(idea: Idea) {
    const current = idea.people.map(p => p.name).filter(Boolean).join(', ');
    const pick = window.prompt(
      `Who should be tagged on ${idea.id}? Comma-separated names, from:\n${users.map(u => u.name).join(', ')}`,
      current,
    );
    if (pick == null) return;
    const names = pick.split(',').map(s => s.trim()).filter(Boolean);
    const matched = names.map(n => users.find(u => u.name.toLowerCase() === n.toLowerCase())).filter(Boolean) as ActiveUser[];
    if (names.length && matched.length === 0) { toast.error('No active user matched those names'); return; }
    const people = matched.map(u => ({ uid: u.uid, name: u.name, wa: null, note: null, department: u.department, taskCreated: false, linkedTaskId: null }));
    try {
      await patch(idea.id, { action: 'assign', people });
      toast.success('Reassigned');
      load();
    } catch (err: any) { toast.error(err.message || 'Failed to reassign'); }
  }

  async function handleMarkDead(idea: Idea) {
    const remark = window.prompt(`Why is "${idea.id}" dead? (goes to admin for approval)`);
    if (!remark) return;
    try {
      await patch(idea.id, { action: 'request_dead', remark });
      toast.success('Dead request sent for admin approval');
      load();
    } catch (err: any) { toast.error(err.message || 'Failed to request dead'); }
  }

  async function handleDecideDead(idea: Idea, decision: 'approve' | 'reject') {
    try {
      await patch(idea.id, { action: 'decide_dead', decision });
      toast.success(decision === 'approve' ? 'Marked Dead' : 'Reopened');
      load();
    } catch (err: any) { toast.error(err.message || 'Failed to decide'); }
  }

  async function handleCreateTask(idea: Idea, person: IdeaPerson, personIndex: number) {
    const defaultName = person.name || '';
    const pick = window.prompt(
      `Create task for ${idea.id}.\nAssign to (type a name, blank = ${defaultName || 'pick one'}):`,
      defaultName,
    );
    if (pick == null) return;
    const matched = pick.trim()
      ? users.find(u => u.name.toLowerCase() === pick.trim().toLowerCase())
      : users.find(u => u.uid === person.uid);
    if (!matched) { toast.error('No active user with that exact name'); return; }

    try {
      const createRes = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          description: idea.content,
          assignedTo: matched.uid,
          assignedToName: matched.name,
          category: 'One Time',
          priority: 'Medium',
          notes: `From Idea List (${idea.id})`,
          ideaId: idea.id,
          ideaPersonIndex: personIndex,
        }),
      });
      const created = await createRes.json();
      if (!created.success) throw new Error(created.error);
      const taskId = created.data.taskId;
      toast.success(`Created ${taskId} for ${matched.name}`);
      load();
    } catch (err: any) {
      toast.error(err.message || 'Failed to create task');
    }
  }

  const rows = useMemo(() => ideas, [ideas]);

  function canCreateTaskFor(person: IdeaPerson): boolean {
    if (isAdmin) return true;
    if (isIntern) return false;
    return !!myDepartment && person.department === myDepartment;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex gap-1.5">
          {TABS.map(t => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn('rounded-full px-3 py-1 text-xs font-medium border', tab === t ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-600 border-gray-200')}
            >
              {t}
            </button>
          ))}
        </div>
        {isAdmin && (
          <button onClick={() => setShowSettings(s => !s)} className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
            <SettingsIcon size={14} /> Settings
          </button>
        )}
      </div>

      {showSettings && isAdmin && <IdeaSettingsPanel onClose={() => setShowSettings(false)} />}

      {loading ? (
        <div className="flex items-center justify-center py-16 text-gray-400"><Loader2 className="animate-spin" /></div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-200 py-16 text-center text-sm text-gray-400">No ideas here yet</div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="min-w-full divide-y divide-gray-100 text-sm">
            <thead className="bg-gray-50 text-left text-xs font-medium uppercase text-gray-500">
              <tr>
                <th className="px-4 py-2">Idea</th>
                <th className="px-4 py-2">Tagged people / departments</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Date</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map(idea => {
                const anyTaskCreated = idea.people.some(p => p.taskCreated);
                return (
                  <tr key={idea.id} className="align-top">
                    <td className="px-4 py-3 max-w-md">
                      <div className="font-mono text-[11px] text-gray-400">{idea.id}</div>
                      <div className="whitespace-pre-wrap text-gray-800">{idea.content}</div>
                      {idea.createdByName && <div className="mt-1 text-[11px] text-gray-400">via WhatsApp — {idea.createdByName}</div>}
                      {idea.deadRemark && <div className="mt-1 text-[11px] text-amber-700">Dead remark: {idea.deadRemark}</div>}
                    </td>
                    <td className="px-4 py-3 space-y-2">
                      {idea.people.length === 0 && <span className="text-gray-400">Unassigned</span>}
                      {idea.people.map((p, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <div>
                            <div className="font-medium text-gray-800">
                              {p.name ? `${p.name}${p.note ? ` (${p.note})` : ''}` : <span className="text-gray-400">Unassigned{p.wa ? ` (${p.wa})` : ''}</span>}
                            </div>
                            <div className="text-[11px] text-gray-500">{p.department}</div>
                            {p.linkedTaskId && <div className="text-[11px] text-green-700">→ {p.linkedTaskId}</div>}
                          </div>
                          {!p.taskCreated && idea.status === 'Open' && canCreateTaskFor(p) && (
                            <button onClick={() => handleCreateTask(idea, p, idx)} className="text-green-700 hover:underline text-[11px] whitespace-nowrap">Create Task</button>
                          )}
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3">
                      <span className={cn('badge text-[10px]', STATUS_COLORS[idea.status])}>{idea.status}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-500">{formatDate(idea.createdAt)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-1 text-xs">
                        {(isAdmin || role === 'leader') && idea.status === 'Open' && (
                          <button onClick={() => handleReassign(idea)} className="text-brand-600 hover:underline text-left">Reassign</button>
                        )}
                        {idea.status === 'Open' && !anyTaskCreated && (
                          <button onClick={() => handleMarkDead(idea)} className="text-amber-700 hover:underline text-left">Mark Dead</button>
                        )}
                        {isAdmin && idea.status === 'Dead Requested' && (
                          <>
                            <button onClick={() => handleDecideDead(idea, 'approve')} className="text-gray-700 hover:underline text-left">Approve Dead</button>
                            <button onClick={() => handleDecideDead(idea, 'reject')} className="text-gray-700 hover:underline text-left">Reopen</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function IdeaSettingsPanel({ onClose }: { onClose: () => void }) {
  const [loaded, setLoaded] = useState(false);
  const [groupIds, setGroupIds] = useState('');
  const [wahaSession, setWahaSession] = useState('processC');
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/ideas/settings').then(r => r.json()).then(res => {
      if (res.success) {
        setGroupIds((res.data.allowedGroupIds || []).join(', '));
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
          allowedGroupIds: groupIds.split(',').map(s => s.trim()).filter(Boolean),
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

  if (!loaded) return <div className="rounded-lg border border-gray-200 p-4 text-sm text-gray-400">Loading settings…</div>;

  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
      <div>
        <label className="text-xs font-medium text-gray-600">Allowed WhatsApp group ID(s), comma-separated</label>
        <input value={groupIds} onChange={e => setGroupIds(e.target.value)} placeholder="120363198199965148@g.us" className="mt-1 w-full rounded-md border border-gray-200 px-3 py-1.5 text-sm" />
      </div>
      <div>
        <label className="text-xs font-medium text-gray-600">WAHA session to listen on</label>
        <input value={wahaSession} onChange={e => setWahaSession(e.target.value)} className="mt-1 w-full rounded-md border border-gray-200 px-3 py-1.5 text-sm" />
        <p className="mt-1 text-[11px] text-gray-400">Swap this to test with a different number before pointing it at the real one.</p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Enabled
      </label>
      <div className="flex gap-2">
        <button onClick={save} disabled={saving} className="rounded-md bg-gray-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button onClick={onClose} className="rounded-md border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-600">Close</button>
      </div>
    </div>
  );
}
