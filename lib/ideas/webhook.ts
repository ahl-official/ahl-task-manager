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
  if (id.endsWith('@c.us') || id.endsWith('@s.whatsapp.net')) {
    const digits = id.replace('@c.us', '').replace('@s.whatsapp.net', '').replace(/\D/g, '');
    return digits || null;
  }
  const digits = id.replace(/\D/g, '');
  if (!digits) return null;
  // Bare numeric token from text (e.g. "@168951329857550"): LIDs are typically 14+ digits;
  // also fall back to LID lookup if direct phone lookup doesn't match any user.
  if (digits.length >= 14) {
    const fromLid = await resolveLidToPhone(`${digits}@lid`, waSession);
    if (fromLid) return fromLid;
  }
  const directUser = await adminGetUserByWa(digits);
  if (directUser) return digits;
  return (await resolveLidToPhone(`${digits}@lid`, waSession)) || digits;
}

/** One tagged phone number → one idea "person" entry. Unknown/deactivated stays
 * Unassigned with the number shown — never guessed from a display name. */
async function resolvePerson(mentionId: string, waSession?: string): Promise<{ person: IdeaPerson; rawDigits: string } | null> {
  const rawDigits = String(mentionId || '').replace('@lid', '').replace('@c.us', '').replace('@s.whatsapp.net', '').replace(/\D/g, '');
  const phone = await resolveMentionToPhone(mentionId, waSession);
  if (!phone) return null;
  const user = await adminGetUserByWa(phone);
  if (user && user.isActive !== false) {
    return {
      rawDigits,
      person: { uid: user.uid, name: user.name, wa: phone, note: null, department: user.department || 'Unassigned' },
    };
  }
  return {
    rawDigits,
    person: { uid: null, name: null, wa: phone, note: user ? 'Inactive' : null, department: 'Unassigned' },
  };
}

const IDEA_COMMAND = /^\s*\/idea(?:\s|$)/i;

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

  // Every outbound WAHA call below (acks, error replies, reactions) must use this —
  // not the raw params.waSession — so they go out through whichever session the
  // feature is actually configured for, even if the webhook payload omits it.
  const effectiveSession = settings.wahaSession || params.waSession;

  // WAHA's standard webhook shape flags media via hasMedia + a media object carrying
  // a URL (and, depending on engine, the mimetype/filename alongside it). Checked
  // defensively across the field-name variants this codebase already uses elsewhere
  // for the same reason (WAHA's exact payload shape differs slightly per engine) —
  // not verified against a real media message yet, so test this with a real image
  // before relying on it.
  const hasMedia = Boolean(message.hasMedia || message._data?.isMedia || message.media || message._data?.media);
  const mediaUrl: string | null = hasMedia
    ? String(message.media?.url || message._data?.media?.url || message.mediaUrl || '') || null
    : null;
  const mediaMimetype: string | null = hasMedia
    ? String(message.media?.mimetype || message._data?.media?.mimetype || message.mimetype || '') || null
    : null;

  if (!ideaText) {
    if (mediaUrl) {
      // An image/file with /idea as the caption and nothing else is a valid idea —
      // the attachment *is* the idea, don't reject it as "no text".
      ideaText = '📎 Attachment';
    } else {
      await sendGroupText(
        groupId,
        '❌ Could not find any idea text — write it after /idea, or reply to a message with /idea.',
        effectiveSession,
      ).catch(() => {});
      return;
    }
  }

  // Sender (actual author within the group, not the group's own id)
  const rawAuthor = String(
    message.author ??
    message.participant ??
    message._data?.author ??
    message._data?.Info?.Sender ??
    '',
  ).trim();
  const createdByPhone = await resolveMentionToPhone(rawAuthor, effectiveSession);
  const createdByUser = createdByPhone ? await adminGetUserByWa(createdByPhone) : null;

  // Collect @mentions across WAHA engines (WEBJS, NOWEB, GOWS) + inline @digits fallback.
  const rawMentionSources = [
    message.mentionedIds,
    message._data?.mentionedJidList,
    message._data?.Message?.extendedTextMessage?.contextInfo?.mentionedJid,
    message._data?.contextInfo?.mentionedJid,
    message.contextInfo?.mentionedJid,
  ];
  const mentionedSet = new Set<string>();
  for (const src of rawMentionSources) {
    if (Array.isArray(src)) {
      for (const item of src) {
        const val = String(item || '').trim();
        if (val) mentionedSet.add(val);
      }
    }
  }
  if (mentionedSet.size === 0) {
    const inlineRe = /@(\d{10,20})\b/g;
    let m: RegExpExecArray | null;
    while ((m = inlineRe.exec(fullText)) !== null) {
      if (m[1]) mentionedSet.add(m[1]);
    }
  }

  const people: IdeaPerson[] = [];
  const seenWa = new Set<string>();
  for (const mentionId of Array.from(mentionedSet)) {
    const resolved = await resolvePerson(String(mentionId), effectiveSession);
    if (!resolved) continue;
    const { person, rawDigits } = resolved;
    if (person.name && rawDigits) {
      ideaText = ideaText.replace(new RegExp(`@${rawDigits}(?:@(?:lid|c\\.us|s\\.whatsapp\\.net))?\\b`, 'gi'), `@${person.name}`);
    }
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
      mediaUrl,
      mediaMimetype,
      people,
      createdByWa: createdByPhone || rawAuthor || null,
      createdByName: createdByUser?.name || message.notifyName || message._data?.notifyName || null,
    }),
  });

  // Acknowledge quietly: react on the original message; only fall back to a
  // visible ✅ reply if the reaction itself fails.
  const reacted = await sendReaction(waMessageId, '👍', effectiveSession);
  if (!reacted) {
    await sendGroupText(groupId, '✅', effectiveSession).catch(() => {});
  }
}
