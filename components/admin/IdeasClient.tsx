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
  const [selectedPeople, setSelectedPeople] = useState<Record<string, number[]>>({});
  const [creatingIdeaId, setCreatingIdeaId] = useState<string | null>(null);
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
              description: idea.content,
              assignedTo: person.uid,
              category: 'One Time',
              priority: 'Medium',
              notes: `From Idea List (${idea.id})`,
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

  const rows = useMemo(() => ideas, [ideas]);

  function canCreateTaskFor(person: IdeaPerson): boolean {
    if (isIntern) return false;
    if (!person.uid || !users.some(user => user.uid === person.uid)) return false;
    if (isAdmin) return true;
    return !!myDepartment && person.department === myDepartment;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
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
        <>
          {/* Mobile Card View */}
          <div className="md:hidden space-y-3">
            {rows.map(idea => {
              const anyTaskCreated = idea.people.some(p => p.taskCreated);
              return (
                <div key={`m-${idea.id}`} className="card p-4 space-y-3 border border-gray-200 bg-white">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-brand-600">{idea.id}</span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-gray-400">{formatDate(idea.createdAt)}</span>
                      <span className={cn('badge text-[10px]', STATUS_COLORS[idea.status])}>{idea.status}</span>
                    </div>
                  </div>

                  <div>
                    <p className="whitespace-pre-wrap text-sm font-medium text-gray-900 leading-snug">{idea.content}</p>
                    {idea.createdByName && <p className="mt-1 text-[11px] text-gray-400">via WhatsApp — {idea.createdByName}</p>}
                    {idea.deadRemark && <p className="mt-1 text-[11px] text-amber-700">Dead remark: {idea.deadRemark}</p>}
                  </div>

                  <div className="border-t border-gray-100 pt-2.5 space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">Tagged People</p>
                    {idea.people.length === 0 ? (
                      <span className="inline-block text-xs text-gray-400">Unassigned</span>
                    ) : (
                      <div className="space-y-2">
                        {idea.people.map((p, idx) => (
                          <div key={idx} className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 px-2.5 py-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-gray-800 truncate">
                                {p.name ? `${p.name}${p.note ? ` (${p.note})` : ''}` : <span className="text-gray-400">Unassigned{p.wa ? ` (${p.wa})` : ''}</span>}
                              </div>
                              <div className="text-[11px] text-gray-500">{p.department}</div>
                              {p.linkedTaskId && <div className="text-[11px] font-medium text-green-700">→ {p.linkedTaskId}</div>}
                            </div>
                            {!p.taskCreated && idea.status === 'Open' && canCreateTaskFor(p) && (
                              <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-green-700 shrink-0">
                                <input
                                  type="checkbox"
                                  checked={(selectedPeople[idea.id] || []).includes(idx)}
                                  onChange={() => toggleSelectedPerson(idea.id, idx)}
                                  disabled={creatingIdeaId === idea.id}
                                />
                                Select
                              </label>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    {!isIntern && idea.status === 'Open' && (selectedPeople[idea.id] || []).length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleCreateTasks(idea)}
                        disabled={creatingIdeaId === idea.id}
                        className="w-full rounded-lg bg-green-700 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
                      >
                        {creatingIdeaId === idea.id ? 'Creating tasks…' : `Create ${selectedPeople[idea.id].length} task${selectedPeople[idea.id].length === 1 ? '' : 's'}`}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2.5 text-xs">
                    {(isAdmin || role === 'leader') && idea.status === 'Open' && (
                      <button onClick={() => handleReassign(idea)} className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-1.5 font-medium text-brand-700">Reassign</button>
                    )}
                    {idea.status === 'Open' && !anyTaskCreated && (
                      <button onClick={() => handleMarkDead(idea)} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 font-medium text-amber-800">Mark Dead</button>
                    )}
                    {isAdmin && idea.status === 'Dead Requested' && (
                      <>
                        <button onClick={() => handleDecideDead(idea, 'approve')} className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 font-medium text-gray-800">Approve Dead</button>
                        <button onClick={() => handleDecideDead(idea, 'reject')} className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 font-medium text-gray-700">Reopen</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block card overflow-hidden p-0 border border-gray-200 bg-white shadow-xs">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-100 text-sm">
                <thead className="bg-gray-50 text-left text-xs font-semibold uppercase tracking-wider text-gray-500">
                  <tr>
                    <th className="px-4 py-3">Idea</th>
                    <th className="px-4 py-3">Tagged people / departments</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {rows.map(idea => {
                    const anyTaskCreated = idea.people.some(p => p.taskCreated);
                    return (
                      <tr key={idea.id} className="align-top hover:bg-gray-50/60 transition-colors">
                        <td className="px-4 py-3.5 max-w-md">
                          <div className="font-mono text-[11px] font-medium text-brand-600">{idea.id}</div>
                          <div className="mt-0.5 whitespace-pre-wrap text-gray-900 font-medium">{idea.content}</div>
                          {idea.createdByName && <div className="mt-1 text-[11px] text-gray-400">via WhatsApp — {idea.createdByName}</div>}
                          {idea.deadRemark && <div className="mt-1 text-[11px] text-amber-700">Dead remark: {idea.deadRemark}</div>}
                        </td>
                        <td className="px-4 py-3.5 space-y-2">
                          {idea.people.length === 0 && <span className="text-xs text-gray-400">Unassigned</span>}
                          {idea.people.map((p, idx) => (
                            <div key={idx} className="flex items-center gap-2 rounded-lg bg-gray-50/80 px-2.5 py-1.5">
                              <div>
                                <div className="font-medium text-gray-800">
                                  {p.name ? `${p.name}${p.note ? ` (${p.note})` : ''}` : <span className="text-gray-400">Unassigned{p.wa ? ` (${p.wa})` : ''}</span>}
                                </div>
                                <div className="text-[11px] text-gray-500">{p.department}</div>
                                {p.linkedTaskId && <div className="text-[11px] font-medium text-green-700">→ {p.linkedTaskId}</div>}
                              </div>
                              {!p.taskCreated && idea.status === 'Open' && canCreateTaskFor(p) && (
                                <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-green-700">
                                  <input
                                    type="checkbox"
                                    checked={(selectedPeople[idea.id] || []).includes(idx)}
                                    onChange={() => toggleSelectedPerson(idea.id, idx)}
                                    disabled={creatingIdeaId === idea.id}
                                  />
                                  Select
                                </label>
                              )}
                            </div>
                          ))}
                          {!isIntern && idea.status === 'Open' && (selectedPeople[idea.id] || []).length > 0 && (
                            <button
                              type="button"
                              onClick={() => handleCreateTasks(idea)}
                              disabled={creatingIdeaId === idea.id}
                              className="rounded-md bg-green-700 px-2.5 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                            >
                              {creatingIdeaId === idea.id ? 'Creating tasks…' : `Create ${selectedPeople[idea.id].length} task${selectedPeople[idea.id].length === 1 ? '' : 's'}`}
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className={cn('badge text-[10px]', STATUS_COLORS[idea.status])}>{idea.status}</span>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-gray-500 whitespace-nowrap">{formatDate(idea.createdAt)}</td>
                        <td className="px-4 py-3.5 text-right">
                          <div className="inline-flex flex-col items-end gap-1.5 text-xs">
                            {(isAdmin || role === 'leader') && idea.status === 'Open' && (
                              <button onClick={() => handleReassign(idea)} className="rounded-md border border-brand-200 bg-brand-50 px-2.5 py-1 font-medium text-brand-700 hover:bg-brand-100">Reassign</button>
                            )}
                            {idea.status === 'Open' && !anyTaskCreated && (
                              <button onClick={() => handleMarkDead(idea)} className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 font-medium text-amber-800 hover:bg-amber-100">Mark Dead</button>
                            )}
                            {isAdmin && idea.status === 'Dead Requested' && (
                              <>
                                <button onClick={() => handleDecideDead(idea, 'approve')} className="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-100">Approve Dead</button>
                                <button onClick={() => handleDecideDead(idea, 'reject')} className="rounded-md border border-gray-200 bg-white px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50">Reopen</button>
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
          </div>
        </>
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
