type MentionedPerson = { name?: string | null };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Keep the idea's work text while removing WhatsApp @mentions from task descriptions. */
export function ideaTaskDescription(content: string, people: MentionedPerson[]): string {
  let description = String(content || '');
  for (const name of people.map(person => person.name?.trim()).filter((value): value is string => Boolean(value))) {
    description = description.replace(new RegExp(`(^|\\s)@${escapeRegExp(name)}(?:@(?:lid|c\\.us|s\\.whatsapp\\.net))?(?=\\s|$|[,.;:!?])`, 'gi'), '$1');
  }
  return description
    .replace(/(^|\s)@\+?\d{5,}(?:@(?:lid|c\.us|s\.whatsapp\.net))?(?=\s|$|[,.;:!?])/gi, '$1')
    .replace(/(^|\s)@[^\s@,.;:!?]+(?: [^\s@,.;:!?]+)*@(?:lid|c\.us|s\.whatsapp\.net)(?=\s|$|[,.;:!?])/gi, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/^[,.;:!?\s]+|[,.;:!?\s]+$/g, '')
    .trim();
}
