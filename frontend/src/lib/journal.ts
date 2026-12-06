/**
 * Journal and gratitude entries (record type journal_entry, one per day per kind). Pure helpers; no I/O.
 * Exports: JOURNAL_KINDS, JournalKind, MAX_JOURNAL_TEXT, MAX_GRATITUDE_TEXT, MAX_TITLE, MAX_GRATITUDE_ITEMS, MAX_GRATITUDE_ITEM,
 * JournalData, JournalEntry, journalClientId, prepareJournal, searchJournal, journalPreview.
 */
export const JOURNAL_KINDS = ['journal', 'gratitude'] as const
export type JournalKind = (typeof JOURNAL_KINDS)[number]
export const MAX_JOURNAL_TEXT = 10000
export const MAX_GRATITUDE_TEXT = 2000
export const MAX_TITLE = 120
export const MAX_GRATITUDE_ITEMS = 5
export const MAX_GRATITUDE_ITEM = 200

export interface JournalData extends Record<string, unknown> {
  kind: JournalKind
  title?: string
  text?: string
  items?: string[]
}
export interface JournalEntry extends JournalData {
  id: string
  date: string
}
/** Deterministic id so two devices cannot create two entries for the same day and kind. */
export const journalClientId = (kind: JournalKind, date: string): string => `${kind}-${date}`

/** Trimmed, contract-shaped data, or an error string when it cannot be saved. */
export function prepareJournal(kind: JournalKind, input: { title?: string; text?: string; items?: string[] }): { data: JournalData } | { error: string } {
  const title = (input.title ?? '').trim()
  if (title.length > MAX_TITLE) return { error: `Title can be at most ${MAX_TITLE} characters` }
  const text = (input.text ?? '').trim()
  const base: JournalData = { kind, ...(title ? { title } : {}) }
  if (kind === 'journal') {
    if (!text) return { error: 'Write a few words first' }
    if (text.length > MAX_JOURNAL_TEXT) return { error: `Entries can be at most ${MAX_JOURNAL_TEXT.toLocaleString()} characters` }
    return { data: { ...base, text } }
  }
  const items = (input.items ?? []).map((i) => i.trim()).filter(Boolean)
  if (items.length < 1) return { error: 'Add at least one thing you are grateful for' }
  if (items.length > MAX_GRATITUDE_ITEMS) return { error: `Up to ${MAX_GRATITUDE_ITEMS} items` }
  if (items.some((i) => i.length > MAX_GRATITUDE_ITEM)) return { error: `Each item can be at most ${MAX_GRATITUDE_ITEM} characters` }
  if (text.length > MAX_GRATITUDE_TEXT) return { error: `Extra notes can be at most ${MAX_GRATITUDE_TEXT.toLocaleString()} characters` }
  return { data: { ...base, items, ...(text ? { text } : {}) } }
}

const haystack = (e: JournalData): string => [e.title ?? '', e.text ?? '', ...(Array.isArray(e.items) ? e.items : [])].join('\n').toLowerCase()
/** Case-insensitive search over title, text and gratitude items. Newest first. A blank query matches nothing. */
export function searchJournal(entries: readonly JournalEntry[], query: string): JournalEntry[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  return entries.filter((e) => haystack(e).includes(q)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
}
export function journalPreview(e: JournalData, max = 90): string {
  const s = (e.kind === 'gratitude' ? (e.items ?? []).join(', ') : (e.text ?? '')).replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
