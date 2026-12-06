import fc from 'fast-check'
import {
  buildNote,
  checklistProgress,
  itemsToText,
  NOTE_COLORS,
  NOTE_COLOR_CLASS,
  notePreview,
  searchNotes,
  sortNotes,
  tagCounts,
  textToItems,
  type Note,
} from '../lib/notes'

const note = (o: Partial<Note> = {}): Note => ({ id: 'n', date: '2025-06-01', kind: 'text', title: 't', ...o })
const ok = (r: ReturnType<typeof buildNote>) => {
  if ('error' in r) throw new Error(r.error)
  return r.data
}
const UUID = '11111111-2222-3333-4444-555555555555'

describe('buildNote', () => {
  it('trims and drops empty optional fields', () => {
    expect(ok(buildNote({ kind: 'text', title: '  Hi ', body: ' x \n', items: [], pinned: false, archived: false }))).toEqual({ kind: 'text', title: 'Hi', body: 'x' })
  })
  it('rejects an empty note and an unknown kind', () => {
    expect(buildNote({ kind: 'text', title: '  ', body: '' })).toEqual({ error: 'Add a title, some text or a checklist item' })
    expect(buildNote({ kind: 'text', items: [{ text: '  ' }] })).toHaveProperty('error')
    expect(buildNote({ kind: 'drawing' as never })).toHaveProperty('error')
    expect(buildNote({})).toHaveProperty('error')
  })
  it('enforces limits with readable messages', () => {
    expect(buildNote({ kind: 'text', title: 'a'.repeat(121) })).toEqual({ error: 'Titles can be at most 120 characters' })
    expect(buildNote({ kind: 'text', body: 'a'.repeat(20001) })).toEqual({ error: 'Notes can be at most 20,000 characters' })
    expect(buildNote({ kind: 'checklist', items: Array.from({ length: 101 }, (_, i) => ({ text: `i${i}` })) })).toEqual({ error: 'A checklist can have at most 100 items' })
    expect(buildNote({ kind: 'checklist', items: [{ text: 'a'.repeat(201) }] })).toEqual({ error: 'Each item can be at most 200 characters' })
    expect(ok(buildNote({ kind: 'text', title: 'a'.repeat(120) })).title).toHaveLength(120)
  })
  it('cleans tags, color, attachments and flags', () => {
    const d = ok(
      buildNote({
        kind: 'checklist',
        items: [{ text: ' milk ', done: true }, { text: 'eggs', done: false }, { text: '' }],
        tags: ['Self Care', 'self-care', '!!', 'work'],
        color: 'peach',
        pinned: true,
        attachments: [UUID, UUID, 'nope'],
      }),
    )
    expect(d).toEqual({ kind: 'checklist', items: [{ text: 'milk', done: true }, { text: 'eggs' }], tags: ['self-care', 'work'], color: 'peach', pinned: true, attachments: [UUID] })
    expect(ok(buildNote({ kind: 'text', title: 'x', color: 'red' as never })).color).toBeUndefined()
  })
  it('caps tags at 12 and attachments at 10', () => {
    const d = ok(
      buildNote({
        kind: 'text',
        title: 'x',
        tags: Array.from({ length: 20 }, (_, i) => `t${i}`),
        attachments: Array.from({ length: 15 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`),
      }),
    )
    expect(d.tags).toHaveLength(12)
    expect(d.attachments).toHaveLength(10)
  })
  it('every successful result satisfies the server contract', () => {
    const item = fc.record({ text: fc.string({ maxLength: 260 }), done: fc.option(fc.boolean(), { nil: undefined }) })
    fc.assert(
      fc.property(
        fc.record({
          kind: fc.constantFrom('text', 'checklist', 'x'),
          title: fc.option(fc.string({ maxLength: 150 }), { nil: undefined }),
          body: fc.option(fc.string({ maxLength: 300 }), { nil: undefined }),
          items: fc.option(fc.array(item, { maxLength: 120 }), { nil: undefined }),
          color: fc.option(fc.constantFrom(...NOTE_COLORS, 'red'), { nil: undefined }),
          pinned: fc.option(fc.boolean(), { nil: undefined }),
          archived: fc.option(fc.boolean(), { nil: undefined }),
          tags: fc.option(fc.array(fc.string({ maxLength: 40 }), { maxLength: 20 }), { nil: undefined }),
          attachments: fc.option(fc.array(fc.oneof(fc.uuid(), fc.string({ maxLength: 10 })), { maxLength: 15 }), { nil: undefined }),
        }),
        (input) => {
          const r = buildNote(input as never)
          if ('error' in r) return typeof r.error === 'string' && r.error.length > 0
          const d = r.data
          expect(['text', 'checklist']).toContain(d.kind)
          if (d.title !== undefined) expect(d.title.length > 0 && d.title.length <= 120 && d.title === d.title.trim()).toBe(true)
          if (d.body !== undefined) expect(d.body.length > 0 && d.body.length <= 20000 && d.body === d.body.trim()).toBe(true)
          expect(!!d.title || !!d.body || (d.items?.length ?? 0) > 0).toBe(true)
          expect(d.items?.length ?? 0).toBeLessThanOrEqual(100)
          for (const i of d.items ?? []) {
            expect(i.text.length >= 1 && i.text.length <= 200 && i.text === i.text.trim()).toBe(true)
            expect(i.done === undefined || i.done === true).toBe(true)
          }
          if (d.color !== undefined) expect(NOTE_COLORS).toContain(d.color)
          expect(d.pinned === undefined || d.pinned === true).toBe(true)
          expect(d.archived === undefined || d.archived === true).toBe(true)
          expect(d.tags?.length ?? 0).toBeLessThanOrEqual(12)
          expect(new Set(d.tags).size).toBe(d.tags?.length ?? 0)
          for (const t of d.tags ?? []) expect(t).toMatch(/^[a-z][a-z0-9_-]{0,29}$/)
          expect(d.attachments?.length ?? 0).toBeLessThanOrEqual(10)
          expect(new Set(d.attachments).size).toBe(d.attachments?.length ?? 0)
          for (const a of d.attachments ?? []) expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
          return true
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('sortNotes', () => {
  it('puts pinned first, then newest change, then newest date', () => {
    const a = note({ id: 'a', updatedAt: '2025-06-03' })
    const b = note({ id: 'b', updatedAt: '2025-06-05' })
    const c = note({ id: 'c', pinned: true, updatedAt: '2025-01-01' })
    const d = note({ id: 'd', createdAt: '2025-06-04' })
    const e = note({ id: 'e', date: '2025-07-01' })
    const f = note({ id: 'f', date: '2025-06-02' })
    expect(sortNotes([a, b, c, d, f, e]).map((n) => n.id)).toEqual(['c', 'b', 'd', 'a', 'e', 'f'])
  })
  it('does not mutate its input', () => {
    const list = [note({ id: 'a' }), note({ id: 'b', pinned: true })]
    sortNotes(list)
    expect(list[0].id).toBe('a')
  })
})

describe('searchNotes', () => {
  const list = [
    note({ id: '1', title: 'Groceries', kind: 'checklist', items: [{ text: 'Oat Milk' }], tags: ['home'] }),
    note({ id: '2', title: 'Doctor', body: 'Ask about IRON levels', tags: ['health', 'home'] }),
    note({ id: '3', title: 'Old', archived: true, tags: ['home'] }),
  ]
  const ids = (r: Note[]) => r.map((n) => n.id)
  it('matches title, body, items and tags case-insensitively', () => {
    expect(ids(searchNotes(list, 'groc'))).toEqual(['1'])
    expect(ids(searchNotes(list, 'iron'))).toEqual(['2'])
    expect(ids(searchNotes(list, 'OAT'))).toEqual(['1'])
    expect(ids(searchNotes(list, 'health'))).toEqual(['2'])
    expect(ids(searchNotes(list, '  '))).toEqual(['1', '2'])
  })
  it('filters by tag and archive state', () => {
    expect(ids(searchNotes(list, '', { tag: 'home' }))).toEqual(['1', '2'])
    expect(ids(searchNotes(list, '', { tag: 'health' }))).toEqual(['2'])
    expect(ids(searchNotes(list, '', { archived: true }))).toEqual(['3'])
    expect(ids(searchNotes(list, 'old', { archived: true, tag: 'home' }))).toEqual(['3'])
  })
})

describe('tagCounts, checklistProgress, notePreview', () => {
  it('counts tags of active notes, most used first then alphabetical', () => {
    const list = [note({ tags: ['b', 'a'] }), note({ tags: ['b'] }), note({ tags: ['z', 'b'], archived: true }), note({ tags: ['c'] })]
    expect(tagCounts(list)).toEqual([{ tag: 'b', count: 2 }, { tag: 'a', count: 1 }, { tag: 'c', count: 1 }])
  })
  it('counts checklist progress', () => {
    expect(checklistProgress()).toEqual({ done: 0, total: 0 })
    expect(checklistProgress([{ text: 'a', done: true }, { text: 'b' }])).toEqual({ done: 1, total: 2 })
  })
  it('previews text and checklist notes', () => {
    expect(notePreview({ kind: 'text', body: 'one\n\n  two   three' })).toBe('one two three')
    expect(notePreview({ kind: 'text', body: 'abcdefghij' }, 5)).toBe('abcd…')
    expect(notePreview({ kind: 'text', body: 'x'.repeat(500) })).toHaveLength(160)
    expect(notePreview({ kind: 'checklist', items: [{ text: 'a', done: true }, { text: 'b' }, { text: 'c' }] })).toBe('b · c')
    expect(notePreview({ kind: 'checklist', items: [{ text: 'a', done: true }] })).toBe('a')
    expect(notePreview({ kind: 'checklist' })).toBe('')
  })
})

describe('textToItems / itemsToText', () => {
  it('parses bullets and checkboxes', () => {
    expect(textToItems('- milk\n* eggs\n[ ] bread\n[X] jam\n\n  plain  \r\n- [x] both')).toEqual([
      { text: 'milk' },
      { text: 'eggs' },
      { text: 'bread' },
      { text: 'jam', done: true },
      { text: 'plain' },
      { text: 'both', done: true },
    ])
  })
  it('round-trips', () => {
    const text = fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9 ,.]{0,30}[a-zA-Z0-9]$/)
    fc.assert(
      fc.property(fc.array(fc.record({ text, done: fc.option(fc.constant(true), { nil: undefined }) }), { maxLength: 10 }), (items) => {
        const clean = items.map((i) => (i.done ? { text: i.text, done: true } : { text: i.text }))
        expect(textToItems(itemsToText(clean))).toEqual(clean)
      }),
    )
  })
})

describe('NOTE_COLOR_CLASS', () => {
  it('has a class for every color', () => {
    for (const c of NOTE_COLORS) expect(NOTE_COLOR_CLASS[c]).toBe(`bg-${c}`)
  })
})
