import { cfApi, hasCloudflareApi } from '@/lib/cloudflare/api';
import { adminGetUserByWa } from '@/lib/firebase/users';
import { resolveLidToPhone, sendReaction, sendGroupText } from '@/lib/waha';

interface IdeaSettings {
  allowedGroupIds: string[];
  wahaSession: string;
  enabled: boolean;
}

interface IdeaPerson {
  uid: string | null;
  name: string | null;
  wa: string | null;
  note: string | null;
  department: string;
}

async function getIdeaSettings(): Promise<IdeaSettings> {
  try {
    return await cfApi<IdeaSettings>('/idea-settings');
  } catch {
    return { allowedGroupIds: [], wahaSession: 'processC', enabled: false };
  }
}

async function resolveMentionToPhone(raw: string, waSession?: string): Promise<string | null> {
  const id = String(raw || '').trim();
  if (!id) return null;
  if (id.endsWith('@lid')) return resolveLidToPhone(id, waSession);
  const digits = id.replace('@c.us', '').replace('@s.whatsapp.net', '').replace(/\D/g, '');
  return digits || null;
}

/** One tagged phone number → one idea "person" entry. Unknown/deactivated stays
 * Unassigned with the number shown — never guessed from a display name. */
async function resolvePerson(mentionId: string, waSession?: string): Promise<IdeaPerson | null> {
  const phone = await resolveMentionToPhone(mentionId, waSession);
  if (!phone) return null;
  const user = await adminGetUserByWa(phone);
  if (user && user.isActive !== false) {
    return { uid: user.uid, name: user.name, wa: phone, note: null, department: user.department || 'Unassigned' };
  }
  return { uid: null, name: null, wa: phone, note: user ? 'Inactive' : null, department: 'Unassigned' };
}

const IDEA_COMMAND = /(?:^|\s)\/idea(?:\s|$)/i;

export async function handleIdeaGroupMessage(params: { groupId: string; message: any; waSession?: string }): Promise<void> {
  const { groupId, message } = params;
  if (!hasCloudflareApi()) return;

  const settings = await getIdeaSettings();
  if (!settings.enabled) return;
  if (!settings.allowedGroupIds.includes(groupId)) return;
  if (settings.wahaSession && params.waSession && settings.wahaSession !== params.waSession) return;

  const rawBody = String(message.body ?? message.text?.body ?? message.content ?? '');
  const caption = String(message.caption ?? message._data?.caption ?? '');
  const fullText = rawBody || caption;
  if (!IDEA_COMMAND.test(fullText)) return;

  let ideaText = fullText.replace(IDEA_COMMAND, ' ').trim();
  if (!ideaText) {
    const quoted = message._data?.quotedMsg?.body ?? message.quotedMsg?.body ?? '';
    ideaText = String(quoted).trim();
  }

  const waMessageId = String(message.id?._serialized ?? message.id ?? message._data?.id?._serialized ?? '');
  if (!waMessageId) return;

  if (!ideaText) {
    await sendGroupText(
      groupId,
      '❌ Could not find any idea text — write it after /idea, or reply to a message with /idea.',
      params.waSession,
    ).catch(() => {});
    return;
  }

  const effectiveSession = settings.wahaSession || params.waSession;

  // Sender (actual author within the group, not the group's own id)
  const rawAuthor = String(message.author ?? message.participant ?? message._data?.author ?? '').trim();
  const createdByPhone = await resolveMentionToPhone(rawAuthor, effectiveSession);
  const createdByUser = createdByPhone ? await adminGetUserByWa(createdByPhone) : null;

  // Every @mention becomes its own person on the idea — each sees it in their own
  // department's Idea List, and each gets their own task created independently.
  const mentionedIds: string[] = Array.isArray(message.mentionedIds)
    ? message.mentionedIds
    : Array.isArray(message._data?.mentionedJidList)
      ? message._data.mentionedJidList
      : [];

  const people: IdeaPerson[] = [];
  const seenWa = new Set<string>();
  for (const mentionId of mentionedIds) {
    const person = await resolvePerson(String(mentionId), effectiveSession);
    if (!person) continue;
    if (person.wa && seenWa.has(person.wa)) continue;
    if (person.wa) seenWa.add(person.wa);
    people.push(person);
  }
  // No tag at all → genuinely unassigned, per your call: never guess a person or department.

  await cfApi<{ id: string; duplicate?: boolean }>('/ideas', {
    method: 'POST',
    body: JSON.stringify({
      waMessageId,
      groupId,
      content: ideaText,
      people,
      createdByWa: createdByPhone || rawAuthor || null,
      createdByName: createdByUser?.name || message.notifyName || message._data?.notifyName || null,
    }),
  });

  // Acknowledge quietly: react on the original message; only fall back to a
  // visible ✅ reply if the reaction itself fails.
  const reacted = await sendReaction(waMessageId, '👍', params.waSession);
  if (!reacted) {
    await sendGroupText(groupId, '✅', params.waSession).catch(() => {});
  }
}
