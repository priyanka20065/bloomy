import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  JOURNAL_KINDS,
  MAX_GRATITUDE_ITEM,
  MAX_GRATITUDE_ITEMS,
  MAX_GRATITUDE_TEXT,
  MAX_JOURNAL_TEXT,
  MAX_TITLE,
  journalClientId,
  journalPreview,
  prepareJournal,
  searchJournal,
  type JournalEntry,
} from '../lib/journal'

const RUNS = { numRuns: 150 }
const ws = fc.stringMatching(/^[ \t\n]{0,6}$/)
const dateArb = fc.integer({ min: 0, max: 400 }).map((n) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10))

describe('journal builders', () => {
  it('client ids are deterministic per kind and date', () => {
    expect(journalClientId('journal', '2025-06-30')).toBe('journal-2025-06-30')
    expect(journalClientId('gratitude', '2025-06-30')).toBe('gratitude-2025-06-30')
    expect(JOURNAL_KINDS).toEqual(['journal', 'gratitude'])
  })
  it('examples', () => {
    expect(prepareJournal('journal', { title: ' Hi ', text: ' words ' })).toEqual({ data: { kind: 'journal', title: 'Hi', text: 'words' } })
    expect(prepareJournal('gratitude', { items: [' sun ', '', '  '] })).toEqual({ data: { kind: 'gratitude', items: ['sun'] } })
    expect('error' in prepareJournal('journal', { text: 'x'.repeat(MAX_JOURNAL_TEXT + 1) })).toBe(true)
    expect('data' in prepareJournal('journal', { text: 'x'.repeat(MAX_JOURNAL_TEXT) })).toBe(true)
    expect('error' in prepareJournal('journal', { text: 'a', title: 'x'.repeat(MAX_TITLE + 1) })).toBe(true)
    expect('error' in prepareJournal('gratitude', { items: ['a', 'b', 'c', 'd', 'e', 'f'] })).toBe(true)
    expect('error' in prepareJournal('gratitude', { items: ['x'.repeat(MAX_GRATITUDE_ITEM + 1)] })).toBe(true)
    expect('error' in prepareJournal('gratitude', { items: ['a'], text: 'x'.repeat(MAX_GRATITUDE_TEXT + 1) })).toBe(true)
  })
  it('property: whitespace-only journal text is rejected', () => {
    fc.assert(fc.property(ws, ws, (text, title) => { expect('error' in prepareJournal('journal', { text, title })).toBe(true) }), RUNS)
  })
  it('property: whitespace-only gratitude items are rejected', () => {
    fc.assert(fc.property(fc.array(ws, { maxLength: 8 }), (items) => { expect('error' in prepareJournal('gratitude', { items })).toBe(true) }), RUNS)
  })
  it('property: accepted journal payloads satisfy the contract', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 10100 }), fc.string({ maxLength: 140 }), (text, title) => {
        const r = prepareJournal('journal', { text, title })
        if ('error' in r) return
        expect(r.data.kind).toBe('journal')
        expect(r.data.text!.length).toBeGreaterThanOrEqual(1)
        expect(r.data.text!.length).toBeLessThanOrEqual(MAX_JOURNAL_TEXT)
        expect(r.data.text).toBe(r.data.text!.trim())
        if (r.data.title !== undefined) {
          expect(r.data.title.length).toBeGreaterThan(0)
          expect(r.data.title.length).toBeLessThanOrEqual(MAX_TITLE)
        }
        expect(r.data.items).toBeUndefined()
      }),
      RUNS,
    )
  })
  it('property: accepted gratitude payloads have 1-5 trimmed items and bounded text', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 230 }), { maxLength: 8 }), fc.string({ maxLength: 2100 }), (items, text) => {
        const r = prepareJournal('gratitude', { items, text })
        if ('error' in r) return
        const it = r.data.items!
        expect(it.length).toBeGreaterThanOrEqual(1)
        expect(it.length).toBeLessThanOrEqual(MAX_GRATITUDE_ITEMS)
        for (const s of it) {
          expect(s).toBe(s.trim())
          expect(s.length).toBeGreaterThanOrEqual(1)
          expect(s.length).toBeLessThanOrEqual(MAX_GRATITUDE_ITEM)
        }
        if (r.data.text !== undefined) expect(r.data.text.length).toBeLessThanOrEqual(MAX_GRATITUDE_TEXT)
      }),
      RUNS,
    )
  })
  it('property: valid inputs are always accepted', () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-z]{1,50}$/), { minLength: 1, maxLength: 5 }), (items) => {
        expect('data' in prepareJournal('gratitude', { items })).toBe(true)
      }),
      RUNS,
    )
    fc.assert(fc.property(fc.stringMatching(/^[a-z]{1,200}$/), (text) => { expect('data' in prepareJournal('journal', { text })).toBe(true) }), RUNS)
  })
  it('preview is bounded', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 400 }), fc.integer({ min: 2, max: 120 }), (text, max) => {
        expect(journalPreview({ kind: 'journal', text }, max).length).toBeLessThanOrEqual(max)
      }),
      RUNS,
    )
  })
})

describe('searchJournal', () => {
  const entries: JournalEntry[] = [
    { id: '1', date: '2025-06-01', kind: 'journal', title: 'Walk', text: 'Sunny Park day' },
    { id: '2', date: '2025-06-03', kind: 'gratitude', items: ['Warm TEA', 'friends'] },
    { id: '3', date: '2025-06-02', kind: 'journal', text: 'nothing here' },
  ]
  it('is case-insensitive, newest first, and blank matches nothing', () => {
    expect(searchJournal(entries, 'park').map((e) => e.id)).toEqual(['1'])
    expect(searchJournal(entries, 'tea').map((e) => e.id)).toEqual(['2'])
    expect(searchJournal(entries, 'n').map((e) => e.id)).toEqual(['2', '3', '1'])
    expect(searchJournal(entries, '   ')).toEqual([])
  })
  it('property: finds an embedded substring in any case', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-zA-Z ]{0,20}$/), fc.stringMatching(/^[a-zA-Z]{1,10}$/), fc.stringMatching(/^[a-zA-Z ]{0,20}$/), fc.boolean(), (a, q, b, upper) => {
        const e: JournalEntry = { id: 'x', date: '2025-01-01', kind: 'journal', text: a + q + b }
        const query = upper ? q.toUpperCase() : q.toLowerCase()
        expect(searchJournal([e], query)).toHaveLength(1)
      }),
      RUNS,
    )
  })
  it('property: never returns an entry that does not contain the query', () => {
    const entryArb = fc.record({
      id: fc.uuid(),
      date: dateArb,
      kind: fc.constantFrom(...JOURNAL_KINDS),
      title: fc.option(fc.string({ maxLength: 20 }), { nil: undefined }),
      text: fc.option(fc.string({ maxLength: 60 }), { nil: undefined }),
      items: fc.option(fc.array(fc.string({ maxLength: 20 }), { maxLength: 5 }), { nil: undefined }),
    })
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 15 }), fc.string({ maxLength: 4 }).filter((s) => !/[\r\n]/.test(s)), (list, query) => {
        const out = searchJournal(list as JournalEntry[], query)
        const q = query.trim().toLowerCase()
        for (const e of out) {
          const fields = [e.title ?? '', e.text ?? '', ...(e.items ?? [])].map((s) => s.toLowerCase())
          expect(fields.some((f) => f.includes(q))).toBe(true)
        }
        for (let i = 1; i < out.length; i++) expect(out[i - 1].date >= out[i].date).toBe(true)
        if (!q) expect(out).toEqual([])
      }),
      RUNS,
    )
  })
})
