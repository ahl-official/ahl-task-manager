import { ASSEMBLYAI_LLM_URL, assemblyFetch } from '@/lib/assemblyai';
import { indiaTodayKey } from '@/lib/utils/indiaDate';
import { normalizeDrafts, parseModelTasks, type DraftFields, type TeamMember } from './normalize';

export async function extractDrafts(
  transcript: { transcriptId: string; text: string },
  team: TeamMember[],
  recorderUid: string,
): Promise<DraftFields[]> {
  const today = indiaTodayKey();
  const weekday = new Date(`${today}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });

  try {
    const result = await assemblyFetch(ASSEMBLYAI_LLM_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        transcript_id: transcript.transcriptId,
        messages: [
          {
            role: 'system',
            content: 'You turn a manager\'s spoken instructions (English, Hindi, Marathi or a mix of them) into a list of tasks. Reply with a JSON array only.',
          },
          {
            role: 'user',
            content: [
              `Today is ${weekday}, ${today} (India).`,
              `Team members: ${team.map(member => member.name).join(', ')}`,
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
              '',
              '{{ transcript }}',
            ].join('\n'),
          },
        ],
        max_tokens: 4000,
        temperature: 0,
      }),
    });

    const reply = String(result?.choices?.[0]?.message?.content ?? '');
    const drafts = normalizeDrafts(parseModelTasks(reply), team, recorderUid);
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
