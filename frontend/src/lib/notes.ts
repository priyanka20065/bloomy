/**
 * Notes (Phase 7). Pure logic for the `note` record type: validation against the server contract,
 * sorting, search, tag counts, checklist helpers. No React, no network.
 */
import { slugifyTag } from './mood'

export const NOTE_KINDS = ['text', 'checklist'] as const
export type NoteKind = (typeof NOTE_KINDS)[number]
export const NOTE_COLORS = ['cream', 'peach', 'lavender', 'mist', 'sage', 'blush'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]
/** Tailwind background classes; all six names exist in tailwind.config.js. */
export const NOTE_COLOR_CLASS: Record<NoteColor, string> = {
  cream: 'bg-cream',
  peach: 'bg-peach',
  lavender: 'bg-lavender',
  mist: 'bg-mist',
  sage: 'bg-sage',
  blush: 'bg-blush',
}
export const NOTE_LIMITS = { title: 120, body: 20000, items: 100, itemText: 200, tags: 12, attachments: 10 } as const

export interface ChecklistItem {
  text: string
  done?: boolean
}
export interface NoteData extends Record<string, unknown> {
  kind: NoteKind
  title?: string
  body?: string
  items?: ChecklistItem[]
  color?: NoteColor
  pinned?: boolean
  archived?: boolean
  tags?: string[]
  attachments?: string[]
}
export interface Note extends NoteData {
  id: string
  date: string | null
  createdAt?: string
  updatedAt?: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Validates a note payload against the server contract: the cleaned data, or an error the user can read. */
export function buildNote(input: Partial<NoteData> & { kind?: unknown }): { data: NoteData } | { error: string } {
  const kind = input.kind
  if (!(NOTE_KINDS as readonly unknown[]).includes(kind)) return { error: 'Choose a note type: text or checklist' }
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (title.length > NOTE_LIMITS.title) return { error: `Titles can be at most ${NOTE_LIMITS.title} characters` }
  const body = typeof input.body === 'string' ? input.body.trim() : ''
  if (body.length > NOTE_LIMITS.body) return { error: 'Notes can be at most 20,000 characters' }

  const items: ChecklistItem[] = []
  for (const raw of Array.isArray(input.items) ? input.items : []) {
    const text = typeof raw?.text === 'string' ? raw.text.trim() : ''
    if (!text) continue
    if (text.length > NOTE_LIMITS.itemText) return { error: `Each item can be at most ${NOTE_LIMITS.itemText} characters` }
    items.push(raw.done === true ? { text, done: true } : { text })
  }
  if (items.length > NOTE_LIMITS.items) return { error: `A checklist can have at most ${NOTE_LIMITS.items} items` }
  if (!title && !body && items.length === 0) return { error: 'Add a title, some text or a checklist item' }

  const data: NoteData = { kind: kind as NoteKind }
  if (title) data.title = title
  if (body) data.body = body
  if (items.length) data.items = items
  if (input.color && (NOTE_COLORS as readonly string[]).includes(input.color)) data.color = input.color
  if (input.pinned === true) data.pinned = true
  if (input.archived === true) data.archived = true
  const tags = [...new Set((Array.isArray(input.tags) ? input.tags : []).map((t) => slugifyTag(String(t))).filter(Boolean))].slice(0, NOTE_LIMITS.tags)
  if (tags.length) data.tags = tags
  const attachments = [
    ...new Set((Array.isArray(input.attachments) ? input.attachments : []).filter((a): a is string => typeof a === 'string' && UUID_RE.test(a))),
  ].slice(0, NOTE_LIMITS.attachments)
  if (attachments.length) data.attachments = attachments
  return { data }
}

const desc = (a: string, b: string) => (a === b ? 0 : a < b ? 1 : -1)

/** Pinned first, then most recently changed, then newest date. */
export function sortNotes<T extends Note>(notes: readonly T[]): T[] {
  return [...notes].sort(
    (a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      desc(a.updatedAt || a.createdAt || '', b.updatedAt || b.createdAt || '') ||
      desc(a.date ?? '', b.date ?? ''),
  )
}

/** Case-insensitive search over title, text, item texts and tags. `archived` (default false) picks archived or active notes. */
export function searchNotes<T extends Note>(notes: readonly T[], query: string, opts: { tag?: string | null; archived?: boolean } = {}): T[] {
  const q = query.trim().toLowerCase()
  const wantArchived = opts.archived === true
  return notes.filter((n) => {
    if (!!n.archived !== wantArchived) return false
    if (opts.tag && !(n.tags ?? []).includes(opts.tag)) return false
    if (!q) return true
    const hay = [n.title ?? '', n.body ?? '', ...(n.items ?? []).map((i) => i.text), ...(n.tags ?? [])]
    return hay.some((s) => s.toLowerCase().includes(q))
  })
}

/** Tags of active notes, most used first, then alphabetical. */
export function tagCounts(notes: readonly Note[]): { tag: string; count: number }[] {
  const m = new Map<string, number>()
  for (const n of notes) {
    if (n.archived) continue
    for (const t of new Set(n.tags ?? [])) m.set(t, (m.get(t) ?? 0) + 1)
  }
  return [...m].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
}

export function checklistProgress(items: readonly ChecklistItem[] = []): { done: number; total: number } {
  return { done: items.filter((i) => i.done).length, total: items.length }
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, Math.max(0, max - 1)).trimEnd()}…` : s)

/** One-line preview: text notes show the body, checklists the first open items. */
export function notePreview(note: Pick<Note, 'kind' | 'body' | 'items'>, max = 160): string {
  if (note.kind === 'checklist') {
    const items = note.items ?? []
    const open = items.filter((i) => !i.done)
    return cut((open.length ? open : items).map((i) => i.text).join(' · '), max)
  }
  return cut((note.body ?? '').replace(/\s+/g, ' ').trim(), max)
}

/** One item per non-blank line. A leading "- ", "* " or "[ ] " is dropped; "[x] " marks the item done. */
export function textToItems(body: string): ChecklistItem[] {
  const out: ChecklistItem[] = []
  for (const line of body.split(/\r?\n/)) {
    const m = /^(?:[-*]\s+)?(?:\[([ xX])\]\s+)?([\s\S]*)$/.exec(line.trim())
    const text = (m?.[2] ?? '').trim()
    if (!text) continue
    out.push(m?.[1] && m[1] !== ' ' ? { text, done: true } : { text })
  }
  return out
}

export function itemsToText(items: readonly ChecklistItem[]): string {
  return items.map((i) => (i.done ? `[x] ${i.text}` : i.text)).join('\n')
}
