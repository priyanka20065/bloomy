// Feature: phase-9-assistant-planner, Property 6: Memory builder satisfies the memory contract
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  buildMemory,
  contextMemories,
  MEMORY_CATEGORIES,
  orderMemories,
  searchMemories,
  type Memory,
  type MemoryData,
} from '../lib/memory'

const RUNS = { numRuns: 200 }

// ---------------------------------------------------------------------------------------------
// Independent mirror of the backend CompanionRules.memory contract (not imported from src/lib).
// ---------------------------------------------------------------------------------------------
const CONTRACT = {
  maxText: 1000,
  maxTags: 12,
  maxTag: 30,
  categories: new Set<string>(['preference', 'routine', 'reminder', 'fact', 'other']),
  flags: ['pinned', 'archived', 'useAsContext'] as const,
}
type Field = 'text' | 'category' | 'tags' | 'pinned' | 'archived' | 'useAsContext'

/** Returns the list of contract violations in an accepted payload (empty = the backend accepts it). */
function contractViolations(data: Record<string, unknown>): string[] {
  const problems: string[] = []
  const text = data.text
  if (typeof text !== 'string') problems.push('text not a string')
  else {
    if (text !== text.trim()) problems.push('text not trimmed')
    if (text.length < 1 || text.length > CONTRACT.maxText) problems.push('text length')
  }
  const category = data.category
  if (category !== undefined && category !== null) {
    if (typeof category !== 'string' || !CONTRACT.categories.has(category)) problems.push('category')
  }
  const tags = data.tags
  if (tags !== undefined && tags !== null) {
    if (!Array.isArray(tags) || tags.length > CONTRACT.maxTags) problems.push('tags list')
    else {
      const seen = new Set<string>()
      for (const tag of tags as unknown[]) {
        if (typeof tag !== 'string') { problems.push('tag type'); continue }
        if (tag !== tag.trim()) problems.push('tag not trimmed')
        if (tag.length < 1 || tag.length > CONTRACT.maxTag) problems.push('tag length')
        if (seen.has(tag)) problems.push('tag repeated')
        seen.add(tag)
      }
    }
  }
  for (const flag of CONTRACT.flags) {
    if (!Object.prototype.hasOwnProperty.call(data, flag)) problems.push(`${flag} missing`)
    else if (typeof data[flag] !== 'boolean') problems.push(`${flag} not boolean`)
  }
  return problems
}

const absent = (value: unknown) => value === undefined || value === null

/** Independent oracle: which draft fields hold a value the builder must reject. */
function invalidFields(draft: Record<string, unknown>): Set<Field> {
  const bad = new Set<Field>()
  const text = draft.text
  if (typeof text !== 'string' || text.trim().length < 1 || text.trim().length > CONTRACT.maxText) bad.add('text')
  const category = draft.category
  if (!absent(category) && !(typeof category === 'string' && CONTRACT.categories.has(category))) bad.add('category')
  const tags = draft.tags
  if (!absent(tags)) {
    if (!Array.isArray(tags)) bad.add('tags')
    else {
      const entriesOk = tags.every(
        (t) => typeof t === 'string' && t.trim().length >= 1 && t.trim().length <= CONTRACT.maxTag,
      )
      if (!entriesOk) bad.add('tags')
      else if (new Set(tags.map((t: string) => t.trim().toLowerCase())).size > CONTRACT.maxTags) bad.add('tags')
    }
  }
  for (const flag of CONTRACT.flags) {
    if (draft[flag] !== undefined && typeof draft[flag] !== 'boolean') bad.add(flag)
  }
  return bad
}

/** Expected canonical tags: trimmed, case-insensitive de-duplication, first spelling kept. */
function expectedTags(tags: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of tags) {
    const tag = raw.trim()
    if (seen.has(tag.toLowerCase())) continue
    seen.add(tag.toLowerCase())
    out.push(tag)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Draft generators: a mix of valid and invalid values for every documented field.
// ---------------------------------------------------------------------------------------------
const padArb = fc.constantFrom('', ' ', '  ', '\t', '\n ', ' \t ')
const padded = (core: fc.Arbitrary<string>) =>
  fc.tuple(padArb, core, padArb).map(([before, middle, after]) => before + middle + after)

const textArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: padded(fc.string({ minLength: 1, maxLength: 60 })) },
  { weight: 2, arbitrary: padded(fc.integer({ min: 995, max: 1005 }).map((n) => 'm'.repeat(n))) },
  { weight: 1, arbitrary: fc.constantFrom('', '   ', '\n\t') },
  { weight: 1, arbitrary: fc.constantFrom<unknown>(undefined, null, 42, true, ['text'], { text: 'x' }) },
)

const categoryArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom<unknown>(...MEMORY_CATEGORIES) },
  { weight: 2, arbitrary: fc.constantFrom<unknown>(undefined, null) },
  { weight: 1, arbitrary: fc.constantFrom<unknown>('Preference', 'misc', '', ' fact', 3, false) },
)

const TAG_WORDS = [
  'sleep', 'water', 'mom', 'meds', 'gym', 'diet', 'work', 'cat', 'tea', 'yoga',
  'walk', 'books', 'music', 'garden', 'school', 'friends', 'doctor', 'pharmacy',
]
const caseVariant = (word: string, mode: number) =>
  mode === 0 ? word : mode === 1 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)
const validTagArb = padded(
  fc.tuple(fc.constantFrom(...TAG_WORDS), fc.integer({ min: 0, max: 2 })).map(([w, m]) => caseVariant(w, m)),
)
const invalidTagArb = fc.constantFrom<unknown>('', '   ', 't'.repeat(31), ` ${'u'.repeat(31)} `, 7, null)
const tagEntryArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 15, arbitrary: validTagArb },
  { weight: 1, arbitrary: padded(fc.integer({ min: 29, max: 31 }).map((n) => 'k'.repeat(n))) },
  { weight: 1, arbitrary: invalidTagArb },
)
const tagsArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: fc.array(tagEntryArb, { maxLength: 18 }) },
  { weight: 2, arbitrary: fc.constantFrom<unknown>(undefined, null) },
  { weight: 1, arbitrary: fc.constantFrom<unknown>('sleep', 5, { 0: 'a' }) },
)

const flagArb: fc.Arbitrary<unknown> = fc.oneof(
  { weight: 6, arbitrary: fc.boolean() },
  { weight: 2, arbitrary: fc.constant(undefined) },
  { weight: 1, arbitrary: fc.constantFrom<unknown>(null, 'true', 0, 1) },
)

const draftArb = fc.record(
  {
    text: textArb,
    category: categoryArb,
    tags: tagsArb,
    pinned: flagArb,
    archived: flagArb,
    useAsContext: flagArb,
    note: fc.oneof(fc.string({ maxLength: 10 }), fc.integer(), fc.constant({ nested: true })),
  },
  { requiredKeys: [] },
) as fc.Arbitrary<Record<string, unknown>>

describe('Property 6: Memory builder satisfies the memory contract', () => {
  it('accepts exactly the valid drafts and their output satisfies the backend contract', () => {
    fc.assert(
      fc.property(draftArb, (draft) => {
        const snapshot = structuredClone(draft)
        const result = buildMemory(draft as unknown as Partial<MemoryData>)
        expect(draft).toEqual(snapshot) // input is not mutated
        const bad = invalidFields(draft)

        if (bad.size > 0) {
          // Never silently drops an invalid value to make the input pass; the error names a bad field.
          expect('error' in result).toBe(true)
          if (!('error' in result)) return
          const named = /^(text|category|tags|pinned|archived|useAsContext)\b/.exec(result.error)
          expect(named).not.toBeNull()
          expect(bad.has(named![1] as Field)).toBe(true)
          return
        }

        expect('data' in result).toBe(true)
        if (!('data' in result)) return
        const data = result.data as Record<string, unknown>
        expect(contractViolations(data)).toEqual([])
        // Text is stored verbatim apart from trimming.
        expect(data.text).toBe((draft.text as string).trim())
        // Category is kept when valid and omitted when absent.
        if (typeof draft.category === 'string') expect(data.category).toBe(draft.category)
        else expect(data.category).toBeUndefined()
        // Tags are trimmed and case-insensitively de-duplicated, first spelling wins.
        if (Array.isArray(draft.tags)) expect(data.tags).toEqual(expectedTags(draft.tags as string[]))
        else expect(data.tags).toBeUndefined()
        // Missing flags default to false; provided flags are kept.
        for (const flag of CONTRACT.flags) expect(data[flag]).toBe(draft[flag] ?? false)
        // Unknown keys are preserved.
        if ('note' in draft) expect(data.note).toEqual(draft.note)
      }),
      RUNS,
    )
  })
})

// Feature: phase-9-assistant-planner, Property 7: Memory projections are complete, ordered, and context-correct
const INSTANTS = [
  '2024-12-31T23:59:59Z',
  '2025-01-01T00:00:00Z',
  '2025-01-01T08:30:00Z',
  '2025-02-14T12:00:00Z',
  '2025-06-01T00:00:00Z',
  '2025-06-01T00:00:01Z',
]
const SEARCH_WORDS = ['Sleep early', 'drink WATER', 'call mom', 'take meds', 'gym day', 'oat milk', 'tea time']

const memoryArb: fc.Arbitrary<Memory> = fc
  .record({
    id: fc.string({ minLength: 1, maxLength: 4 }),
    createdAt: fc.constantFrom(...INSTANTS),
    updatedAt: fc.oneof(fc.constantFrom(...INSTANTS), fc.constant('')),
    text: fc.oneof(fc.constantFrom(...SEARCH_WORDS), fc.string({ minLength: 1, maxLength: 12 })),
    tags: fc.option(fc.array(fc.constantFrom(...TAG_WORDS.map((w) => caseVariant(w, 2))), { maxLength: 3 }), {
      nil: undefined,
    }),
    pinned: fc.boolean(),
    archived: fc.boolean(),
    useAsContext: fc.boolean(),
  })
  .map((m) => {
    const memory: Memory = { ...m, date: null, clientId: null }
    if (memory.tags === undefined) delete memory.tags
    return memory
  })

const memoriesArb = fc.uniqueArray(memoryArb, { selector: (m) => m.id, maxLength: 40 })

const queryArb = fc.oneof(
  fc.constantFrom('', '   ', '\t'),
  padded(fc.constantFrom('sleep', 'WATER', 'Mom', 'me', 'gym', 'Tea', 'oat', 'zzz', 'a', 'Yoga')),
  fc.string({ maxLength: 3 }),
)

const limitArb = fc.oneof(
  fc.constant(undefined),
  fc.integer({ min: -5, max: 30 }),
  fc.double({ min: -2, max: 25, noNaN: true }),
)

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const timeOf = (m: Memory) => m.updatedAt || m.createdAt
const newestFirst = (a: Memory, b: Memory) => cmp(timeOf(b), timeOf(a)) || cmp(a.id, b.id)
const displayOrder = (a: Memory, b: Memory) => (a.pinned === b.pinned ? 0 : a.pinned ? -1 : 1) || newestFirst(a, b)
const ids = (items: Memory[]) => items.map((m) => m.id)

const matches = (m: Memory, query: string): boolean => {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return m.text.toLowerCase().includes(needle) || (m.tags ?? []).some((t) => t.toLowerCase().includes(needle))
}

describe('Property 7: Memory projections are complete, ordered, and context-correct', () => {
  it('orderMemories is an ordered, idempotent permutation of the non-archived memories', () => {
    fc.assert(
      fc.property(memoriesArb, (items) => {
        const snapshot = structuredClone(items)
        const ordered = orderMemories(items)
        expect(items).toEqual(snapshot)
        const active = items.filter((m) => !m.archived)
        expect([...ids(ordered)].sort()).toEqual([...ids(active)].sort())
        expect(ordered.every((m) => !m.archived)).toBe(true)
        for (let i = 1; i < ordered.length; i++) {
          expect(displayOrder(ordered[i - 1], ordered[i])).toBeLessThan(0)
        }
        expect(ids(orderMemories(ordered))).toEqual(ids(ordered))
      }),
      RUNS,
    )
  })

  it('searchMemories returns exactly the matching non-archived memories in display order', () => {
    fc.assert(
      fc.property(memoriesArb, queryArb, (items, query) => {
        const expected = items.filter((m) => !m.archived && matches(m, query)).sort(displayOrder)
        expect(ids(searchMemories(items, query))).toEqual(ids(expected))
      }),
      RUNS,
    )
  })

  it('contextMemories returns only eligible memories, newest first, capped at the clamped limit', () => {
    fc.assert(
      fc.property(memoriesArb, limitArb, (items, limit) => {
        const result = limit === undefined ? contextMemories(items) : contextMemories(items, limit)
        const eligible = items.filter((m) => m.archived === false && m.useAsContext === true)
        const cap = limit === undefined ? 20 : Math.max(0, Math.min(20, Math.floor(limit)))

        expect(result.length).toBe(Math.min(eligible.length, cap))
        expect(result.every((m) => m.archived === false && m.useAsContext === true)).toBe(true)
        const eligibleIds = new Set(ids(eligible))
        expect(result.every((m) => eligibleIds.has(m.id))).toBe(true)
        for (let i = 1; i < result.length; i++) {
          expect(newestFirst(result[i - 1], result[i])).toBeLessThan(0)
        }
        // The chosen memories are the newest eligible ones.
        expect(ids(result)).toEqual(ids([...eligible].sort(newestFirst).slice(0, cap)))
      }),
      RUNS,
    )
  })
})
