import { describe, expect, it } from 'vitest'
import {
  buildMemory,
  contextMemories,
  MAX_CONTEXT_MEMORIES,
  MAX_MEMORY_CHARS,
  MAX_MEMORY_TAGS,
  MAX_MEMORY_TAG_CHARS,
  orderMemories,
  searchMemories,
  type Memory,
  type MemoryData,
} from '../lib/memory'

const mem = (id: string, overrides: Partial<Memory> = {}): Memory => ({
  id,
  date: null,
  clientId: null,
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
  text: `memory ${id}`,
  pinned: false,
  archived: false,
  useAsContext: false,
  ...overrides,
})

const ok = (input: Partial<MemoryData>): MemoryData => {
  const result = buildMemory(input)
  if ('error' in result) throw new Error(`unexpected error: ${result.error}`)
  return result.data
}

const err = (input: Partial<MemoryData>): string => {
  const result = buildMemory(input)
  if (!('error' in result)) throw new Error('expected an error')
  return result.error
}

const ids = (items: Memory[]): string[] => items.map((item) => item.id)

describe('buildMemory', () => {
  it('trims text and accepts the 1 and 1000 character boundaries', () => {
    expect(ok({ text: '  likes tea  ' }).text).toBe('likes tea')
    expect(ok({ text: 'a' }).text).toBe('a')
    expect(ok({ text: 'x'.repeat(MAX_MEMORY_CHARS) }).text).toHaveLength(MAX_MEMORY_CHARS)
    expect(ok({ text: `  ${'x'.repeat(MAX_MEMORY_CHARS)}  ` }).text).toHaveLength(MAX_MEMORY_CHARS)
  })

  it('rejects missing, blank, non-text and over-long text with a text error', () => {
    expect(err({})).toMatch(/text/)
    expect(err({ text: '   ' })).toMatch(/text/)
    expect(err({ text: 42 as unknown as string })).toMatch(/text/)
    expect(err({ text: 'x'.repeat(MAX_MEMORY_CHARS + 1) })).toMatch(/text/)
  })

  it('defaults flags to false and keeps explicit booleans', () => {
    const data = ok({ text: 'hello' })
    expect(data).toMatchObject({ pinned: false, archived: false, useAsContext: false })
    expect(data.category).toBeUndefined()
    expect(data.tags).toBeUndefined()
    expect(ok({ text: 'hello', pinned: true, useAsContext: true })).toMatchObject({
      pinned: true,
      archived: false,
      useAsContext: true,
    })
  })

  it('rejects non-boolean flags naming the field', () => {
    expect(err({ text: 'a', pinned: 'yes' as unknown as boolean })).toMatch(/pinned/)
    expect(err({ text: 'a', archived: 1 as unknown as boolean })).toMatch(/archived/)
    expect(err({ text: 'a', useAsContext: null as unknown as boolean })).toMatch(/useAsContext/)
  })

  it('accepts known categories, treats null as absent, and rejects unknown ones', () => {
    expect(ok({ text: 'a', category: 'routine' }).category).toBe('routine')
    expect(ok({ text: 'a', category: null as unknown as undefined }).category).toBeUndefined()
    expect(err({ text: 'a', category: 'Routine' as unknown as 'routine' })).toMatch(/category/)
  })

  it('trims tags and de-duplicates case-insensitively keeping the first spelling', () => {
    expect(ok({ text: 'a', tags: [' Tea ', 'tea', 'TEA', 'morning'] }).tags).toEqual([
      'Tea',
      'morning',
    ])
  })

  it('enforces tag length and count boundaries', () => {
    const maxTag = 't'.repeat(MAX_MEMORY_TAG_CHARS)
    expect(ok({ text: 'a', tags: [maxTag] }).tags).toEqual([maxTag])
    expect(err({ text: 'a', tags: [`${maxTag}t`] })).toMatch(/tags/)
    expect(err({ text: 'a', tags: ['  '] })).toMatch(/tags/)
    expect(err({ text: 'a', tags: 'tea' as unknown as string[] })).toMatch(/tags/)

    const twelve = Array.from({ length: MAX_MEMORY_TAGS }, (_, i) => `tag${i}`)
    expect(ok({ text: 'a', tags: twelve }).tags).toHaveLength(MAX_MEMORY_TAGS)
    expect(err({ text: 'a', tags: [...twelve, 'extra'] })).toMatch(/tags/)
    // Duplicates collapse before the count check, so 13 entries with one repeat are accepted.
    expect(ok({ text: 'a', tags: [...twelve, 'TAG0'] }).tags).toHaveLength(MAX_MEMORY_TAGS)
  })

  it('preserves unknown keys', () => {
    const data = ok({ text: 'a', source: 'chat', extra: { n: 1 } } as Partial<MemoryData>)
    expect(data.source).toBe('chat')
    expect(data.extra).toEqual({ n: 1 })
  })
})

describe('orderMemories', () => {
  it('drops archived items and orders pinned, newest update, then id', () => {
    const items = [
      mem('c', { updatedAt: '2025-03-01T00:00:00Z' }),
      mem('b', { updatedAt: '2025-03-01T00:00:00Z' }),
      mem('old-pin', { pinned: true, updatedAt: '2024-01-01T00:00:00Z' }),
      mem('new', { updatedAt: '2025-04-01T00:00:00Z' }),
      mem('gone', { archived: true, pinned: true, updatedAt: '2026-01-01T00:00:00Z' }),
      mem('fallback', { updatedAt: '', createdAt: '2025-03-15T00:00:00Z' }),
    ]
    expect(ids(orderMemories(items))).toEqual(['old-pin', 'new', 'fallback', 'b', 'c'])
    expect(ids(items)[0]).toBe('c')
  })
})

describe('searchMemories', () => {
  const items = [
    mem('1', { text: 'Prefers Green Tea', updatedAt: '2025-01-02T00:00:00Z' }),
    mem('2', { text: 'Walks at noon', tags: ['Exercise'], updatedAt: '2025-01-03T00:00:00Z' }),
    mem('3', { text: 'green smoothie', archived: true }),
    mem('4', { text: 'Dentist', tags: ['health'], pinned: true }),
  ]

  it('matches text or tags case-insensitively, excluding archived, in order', () => {
    expect(ids(searchMemories(items, 'GREEN'))).toEqual(['1'])
    expect(ids(searchMemories(items, '  exer '))).toEqual(['2'])
    expect(ids(searchMemories(items, 'e'))).toEqual(['4', '2', '1'])
    expect(searchMemories(items, 'nothing-here')).toEqual([])
  })

  it('returns every non-archived memory in order for a blank query', () => {
    expect(ids(searchMemories(items, ''))).toEqual(['4', '2', '1'])
    expect(ids(searchMemories(items, '   '))).toEqual(['4', '2', '1'])
  })
})

describe('contextMemories', () => {
  it('selects only non-archived useAsContext memories, newest first, ignoring pinning', () => {
    const items = [
      mem('a', { useAsContext: true, updatedAt: '2025-01-01T00:00:00Z' }),
      mem('b', { useAsContext: true, pinned: true, updatedAt: '2024-01-01T00:00:00Z' }),
      mem('c', { useAsContext: true, updatedAt: '2025-06-01T00:00:00Z' }),
      mem('d', { useAsContext: false, updatedAt: '2026-01-01T00:00:00Z' }),
      mem('e', { useAsContext: true, archived: true, updatedAt: '2026-01-01T00:00:00Z' }),
      mem('f', { useAsContext: true, updatedAt: '2025-01-01T00:00:00Z' }),
    ]
    expect(ids(contextMemories(items))).toEqual(['c', 'a', 'f', 'b'])
  })

  it('caps at 20 by default and clamps the limit to 0..20', () => {
    const items = Array.from({ length: 25 }, (_, i) =>
      mem(`m${String(i).padStart(2, '0')}`, {
        useAsContext: true,
        updatedAt: `2025-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`,
      }),
    )
    const all = contextMemories(items)
    expect(all).toHaveLength(MAX_CONTEXT_MEMORIES)
    expect(all[0].id).toBe('m24')
    expect(contextMemories(items, 100)).toHaveLength(MAX_CONTEXT_MEMORIES)
    expect(ids(contextMemories(items, 3))).toEqual(['m24', 'm23', 'm22'])
    expect(contextMemories(items, 0)).toEqual([])
    expect(contextMemories(items, -5)).toEqual([])
  })
})
