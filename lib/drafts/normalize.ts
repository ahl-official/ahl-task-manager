// Turns the model's reply into drafts the app can trust. Pure functions, no I/O.

export interface TeamMember {
  uid: string;
  name: string;
}

export interface DraftFields {
  description: string;
  assigneeUid: string;
  spokenAssignee: string;
  checkerUid: string;
  priority: 'High' | 'Medium' | 'Low';
  category: 'One Time' | 'Daily' | 'Weekly' | 'Monthly';
  dueDate: string;
  notes: string;
}

export interface VoiceDraft extends DraftFields {
  id: string;
  batchId: string;
  status: 'draft' | 'creating';
  transcript: string;
  createdAt: string;
}

const PRIORITIES = ['High', 'Medium', 'Low'] as const;
const CATEGORIES = ['One Time', 'Daily', 'Weekly', 'Monthly'] as const;

function text(value: unknown, max: number) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

// Built with RegExp() because the u flag is not allowed in literals at this TS target.
const NOT_NAME_CHARS = new RegExp('[^\\p{L}\\p{M}\\p{N}]+', 'gu');

function nameKey(value: string) {
  return value.toLowerCase().replace(/^user[-_]/, '').replace(NOT_NAME_CHARS, ' ').trim();
}

// Full name first, then first name; only ever a single match. A wrong person is worse
// than a blank one, so anything ambiguous is left for the reviewer to pick.
export function matchMember(spoken: string, team: TeamMember[]): string {
  const wanted = nameKey(spoken);
  if (!wanted) return '';
  const full = team.filter(member => nameKey(member.name) === wanted);
  if (full.length) return full.length === 1 ? full[0].uid : '';
  const first = team.filter(member => nameKey(member.name).split(' ')[0] === wanted);
  return first.length === 1 ? first[0].uid : '';
}

function validDate(value: unknown) {
  const key = text(value, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return '';
  const date = new Date(`${key}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(key) ? key : '';
}

export function parseModelTasks(reply: string): Record<string, unknown>[] {
  const start = reply.indexOf('[');
  const end = reply.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('No task list in the model reply');
  const parsed = JSON.parse(reply.slice(start, end + 1));
  if (!Array.isArray(parsed)) throw new Error('No task list in the model reply');
  return parsed.filter(item => item && typeof item === 'object');
}

export const MAX_DRAFTS = 200;

export function normalizeDrafts(items: Record<string, unknown>[], team: TeamMember[], recorderUid: string): DraftFields[] {
  return items
    .map(item => {
      const spokenAssignee = text(item.assignee, 80);
      return {
        description: text(item.description, 2000),
        assigneeUid: matchMember(spokenAssignee, team),
        spokenAssignee,
        checkerUid: matchMember(text(item.checker, 80), team) || recorderUid,
        priority: PRIORITIES.find(p => p === item.priority) ?? 'Medium',
        category: CATEGORIES.find(c => c === item.category) ?? 'One Time',
        dueDate: validDate(item.dueDate),
        notes: text(item.notes, 2000),
      };
    })
    .filter(draft => draft.description)
    .slice(0, MAX_DRAFTS);
}
