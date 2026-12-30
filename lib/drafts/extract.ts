import { ASSEMBLYAI_LLM_URL, assemblyFetch } from '@/lib/assemblyai';
import { indiaTodayKey } from '@/lib/utils/indiaDate';
import { normalizeDrafts, parseModelTasks, type DraftFields, type TeamMember } from './normalize';

// AssemblyAI accounts differ in which models they may use; this one is served by AssemblyAI itself.
const EXTRACTION_MODEL = 'gemma-4-31b';

// Long meetings are split so each request stays well inside the model's context window.
const CHUNK_CHARS = 6000;

export function splitTranscript(text: string, size = CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > size) {
    // Cut after a sentence (Latin or Devanagari), else at a space.
    const window = rest.slice(0, size);
    let cut = Math.max(...['. ', '? ', '! ', '\u0964'].map(mark => window.lastIndexOf(mark)));
    if (cut < size / 2) cut = window.lastIndexOf(' ');
    if (cut < size / 2) cut = size - 1;
    chunks.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

const MEETING_RULES = [
  'This is part of a long meeting, not dictation. List only work that someone was actually told or agreed to do.',
  'Ignore discussion, opinions, ideas and past work. If a decision was changed later, keep only the final one.',
];

// Models miscount weekdays, so list the dates instead of asking them to work it out.
function comingDays(today: string) {
  return Array.from({ length: 14 }, (_, i) => {
    const day = new Date(`${today}T12:00:00Z`);
    day.setUTCDate(day.getUTCDate() + i + 1);
    return `${day.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })} = ${day.toISOString().slice(0, 10)}`;
  }).join(', ');
}

async function askModel(text: string, team: TeamMember[], meeting: boolean): Promise<Record<string, unknown>[]> {
  const today = indiaTodayKey();
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });

    const result = await assemblyFetch(ASSEMBLYAI_LLM_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: EXTRACTION_MODEL,
        messages: [
          {
            role: 'system',
            content: 'You turn a manager\'s spoken instructions (English, Hindi, Marathi or a mix of them) into a list of tasks. Reply with a JSON array only.',
          },
          {
            role: 'user',
            content: [
              `Today is ${weekday}, ${today} (India).`,
              `Coming days, use this to turn a weekday into a date: ${comingDays(today)}`,
              `Team members: ${team.map(member => member.name).join(', ')}`,
              '',
              ...(meeting ? [...MEETING_RULES, ''] : []),
              'The transcript may be written in Devanagari, including English words and names spelled by sound.',
              'Split it into separate tasks: every different piece of work is its own object.',
              '',
              'Return one object per task, with these keys:',
              '- description: what must be done, in clear simple English',
              '- assignee: who must do it. Use the exact team member name when you are sure who is meant, otherwise the name as spoken, or "" if no one was named',
              '- checker: who should check it, only if said, otherwise ""',
              '- priority: "High", "Medium" or "Low"; "Medium" unless urgency was expressed',
              '- category: "One Time", "Daily", "Weekly" or "Monthly"',
              '- dueDate: YYYY-MM-DD, only if a date or deadline was said, otherwise ""',
              '- notes: other details said about this task, otherwise ""',
              '',
              'If several people are given the same work, make one task for each.',
              'Do not add tasks or details that were not spoken. If there are no tasks, reply [].',
              'Never copy the subject of one task into another. English words written in Devanagari may be slightly off (for example लेट्स can mean "leads"); use the closest sales or office word.',
              '',
              'Transcript:',
              text,
            ].join('\n'),
          },
        ],
        max_tokens: 4000,
        temperature: 0,
      }),
    });

    const items = parseModelTasks(String(result?.choices?.[0]?.message?.content ?? ''));
  // A deadline in the past is a model mistake: leave it blank for the reviewer.
  return items.map(item => (String(item.dueDate ?? '') < today ? { ...item, dueDate: '' } : item));
}

// Throws if any part fails, so that the caller can retry the whole recording later.
export async function extractMeetingDrafts(text: string, team: TeamMember[], recorderUid: string): Promise<DraftFields[]> {
  const chunks = splitTranscript(text);
  const items: Record<string, unknown>[] = [];
  for (let i = 0; i < chunks.length; i += 4) {
    const results = await Promise.all(chunks.slice(i, i + 4).map(chunk => askModel(chunk, team, true)));
    items.push(...results.flat());
  }
  const seen = new Set<string>();
  return normalizeDrafts(items, team, recorderUid).filter(draft => {
    const key = `${draft.assigneeUid || draft.spokenAssignee}|${draft.description}`.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function extractDrafts(
  transcript: { text: string },
  team: TeamMember[],
  recorderUid: string,
): Promise<DraftFields[]> {
  try {
    const drafts = normalizeDrafts(await askModel(transcript.text, team, false), team, recorderUid);
    if (drafts.length) return drafts;
  } catch (err) {
    console.error('Draft task extraction failed', err);
  }

  // Never lose a recording: keep what was said as a single draft to edit by hand.
  return normalizeDrafts(
    [{ description: transcript.text, notes: 'Tasks could not be separated automatically. Please edit.' }],
    team,
    recorderUid,
  );
}
