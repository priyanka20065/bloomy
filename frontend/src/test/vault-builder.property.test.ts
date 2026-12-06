// Feature: phase-8-medical-care, Property 10: Vault builder output has valid, unique file references
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  VAULT_CATEGORIES,
  VAULT_LIMITS,
  buildVaultItem,
  type VaultItemData,
} from '../lib/vault'

type JsonPrimitive = null | boolean | number | string
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NAMED_FIELD_ERROR_RE = /^(?:date|title|category|provider|notes|tags|favorite|archived|fileIds)\b/
const OUTPUT_FIELDS = new Set([
  'title',
  'category',
  'provider',
  'notes',
  'tags',
  'favorite',
  'archived',
  'fileIds',
])

const textCharacterArb = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_',
)
const boundedTextArb = (minimum: number, maximum: number): fc.Arbitrary<string> =>
  fc.array(textCharacterArb, { minLength: minimum, maxLength: maximum }).map((characters) => characters.join(''))
const surroundingWhitespaceArb = fc.constantFrom('', ' ', '  ', '\t')
const wrappedTextArb = (minimum: number, maximum: number): fc.Arbitrary<string> =>
  fc.tuple(surroundingWhitespaceArb, boundedTextArb(minimum, maximum), surroundingWhitespaceArb)
    .map(([before, text, after]) => `${before}${text}${after}`)

const jsonPrimitiveArb: fc.Arbitrary<JsonPrimitive> = fc.oneof(
  fc.constant(null),
  fc.boolean(),
  fc.integer({ min: -10_000, max: 10_000 }),
  fc.string({ maxLength: 220 }),
)
const jsonValueArb = fc.oneof(
  jsonPrimitiveArb,
  fc.array(jsonPrimitiveArb, { maxLength: 14 }),
  fc.dictionary(fc.constantFrom('a', 'b', 'nested', 'value'), jsonPrimitiveArb, { maxKeys: 4 }),
) as fc.Arbitrary<JsonValue>

const isLeapYear = (year: number): boolean => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
const daysInMonth = (year: number, month: number): number => {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}
const validDocumentDate = (value: JsonValue): boolean => {
  if (value === null) return true
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}
const pad2 = (value: number): string => String(value).padStart(2, '0')
const validDocumentDateArb = fc.tuple(
  fc.integer({ min: 1900, max: 2100 }),
  fc.integer({ min: 1, max: 12 }),
  fc.integer({ min: 1, max: 31 }),
).filter(([year, month, day]) => day <= daysInMonth(year, month))
  .map(([year, month, day]) => `${year}-${pad2(month)}-${pad2(day)}`)
const validDocumentDateOrNullArb = fc.oneof(fc.constant(null), validDocumentDateArb)

const validOptionalTextArb = (limit: number): fc.Arbitrary<string | null> => fc.oneof(
  fc.constant(null),
  fc.constant(''),
  fc.constant('   '),
  boundedTextArb(0, Math.min(limit, 80)),
  fc.constant('x'.repeat(limit)),
)
const validTagArb = wrappedTextArb(1, VAULT_LIMITS.tag)
const validTagsArb = fc.uniqueArray(validTagArb, {
  minLength: 0,
  maxLength: VAULT_LIMITS.tags,
  selector: (tag) => tag.trim(),
})
const validFileIdsArb = fc.uniqueArray(fc.uuid(), {
  minLength: 1,
  maxLength: VAULT_LIMITS.fileIds,
  selector: (id) => id.toLowerCase(),
})

const validDraftArb: fc.Arbitrary<Record<string, JsonValue>> = fc.record({
  title: wrappedTextArb(1, VAULT_LIMITS.title),
  category: fc.constantFrom(...VAULT_CATEGORIES),
  provider: validOptionalTextArb(VAULT_LIMITS.provider),
  notes: validOptionalTextArb(VAULT_LIMITS.notes),
  tags: fc.option(validTagsArb, { nil: null }),
  favorite: fc.boolean(),
  archived: fc.boolean(),
  fileIds: validFileIdsArb,
  ignored: jsonValueArb,
}).map(({ provider, notes, tags, ...required }) => {
  const draft: Record<string, JsonValue> = required
  if (provider !== null) draft.provider = provider
  if (notes !== null) draft.notes = notes
  if (tags !== null) draft.tags = tags
  return draft
})

const draftKeyArb = fc.constantFrom(
  'title',
  'category',
  'provider',
  'notes',
  'tags',
  'favorite',
  'archived',
  'fileIds',
  'unknown',
)
const arbitraryJsonDraftArb = fc.dictionary(draftKeyArb, jsonValueArb, { maxKeys: 9 })
const jsonDocumentDateArb = fc.oneof(
  fc.constant(null),
  validDocumentDateArb,
  fc.constantFrom('', '2025-02-29', '2026-13-01', '2026-1-01', 'not-a-date'),
  jsonValueArb,
)
const jsonLikeCaseArb = fc.oneof(
  fc.record({ draft: arbitraryJsonDraftArb, documentDate: jsonDocumentDateArb }),
  fc.record({ draft: validDraftArb, documentDate: validDocumentDateOrNullArb }),
)

const duplicateFileIdsArb = fc.tuple(fc.uuid(), fc.boolean())
  .map(([id, varyCase]) => [id, varyCase ? id.toUpperCase() : id])
const tooManyFileIdsArb = fc.uniqueArray(fc.uuid(), {
  minLength: VAULT_LIMITS.fileIds + 1,
  maxLength: VAULT_LIMITS.fileIds + 1,
  selector: (id) => id.toLowerCase(),
})
const invalidFileIdsArb = fc.oneof(
  fc.constant([]),
  duplicateFileIdsArb,
  tooManyFileIdsArb,
  fc.uuid().map((id) => [id.slice(0, -1)]),
  fc.uuid().map((id) => [id, 'not-a-uuid']),
  fc.constant([null]),
  fc.constant([17]),
  fc.constant(null),
  fc.constant('not-an-array'),
) as fc.Arbitrary<JsonValue>
const invalidFileCaseArb = fc.record({
  draft: validDraftArb,
  documentDate: validDocumentDateOrNullArb,
  fileIds: invalidFileIdsArb,
}).map(({ draft, documentDate, fileIds }) => ({
  draft: { ...draft, fileIds },
  documentDate,
}))

const cloneJson = <T extends JsonValue>(value: T): T =>
  JSON.parse(JSON.stringify(value)) as T

const assertStaticContract = (data: VaultItemData, documentDate: JsonValue): void => {
  expect(validDocumentDate(documentDate)).toBe(true)
  expect(data.title).toBe(data.title.trim())
  expect(data.title.length).toBeGreaterThanOrEqual(1)
  expect(data.title.length).toBeLessThanOrEqual(VAULT_LIMITS.title)
  expect(VAULT_CATEGORIES).toContain(data.category)
  expect(typeof data.favorite).toBe('boolean')
  expect(typeof data.archived).toBe('boolean')
  expect(Object.keys(data).every((field) => OUTPUT_FIELDS.has(field))).toBe(true)

  if (data.provider !== undefined) {
    expect(typeof data.provider).toBe('string')
    expect(data.provider.trim().length).toBeGreaterThan(0)
    expect(data.provider.length).toBeLessThanOrEqual(VAULT_LIMITS.provider)
  }
  if (data.notes !== undefined) {
    expect(typeof data.notes).toBe('string')
    expect(data.notes.trim().length).toBeGreaterThan(0)
    expect(data.notes.length).toBeLessThanOrEqual(VAULT_LIMITS.notes)
  }
  if (data.tags !== undefined) {
    expect(Array.isArray(data.tags)).toBe(true)
    expect(data.tags.length).toBeLessThanOrEqual(VAULT_LIMITS.tags)
    expect(new Set(data.tags).size).toBe(data.tags.length)
    for (const tag of data.tags) {
      expect(tag).toBe(tag.trim())
      expect(tag.length).toBeGreaterThanOrEqual(1)
      expect(tag.length).toBeLessThanOrEqual(VAULT_LIMITS.tag)
    }
  }

  expect(Array.isArray(data.fileIds)).toBe(true)
  expect(data.fileIds.length).toBeGreaterThanOrEqual(1)
  expect(data.fileIds.length).toBeLessThanOrEqual(VAULT_LIMITS.fileIds)
  expect(data.fileIds.every((id) => typeof id === 'string' && UUID_RE.test(id))).toBe(true)
  expect(new Set(data.fileIds.map((id) => id.toLowerCase())).size).toBe(data.fileIds.length)
}

const expectedValidData = (draft: Record<string, JsonValue>): VaultItemData => {
  const data: VaultItemData = {
    title: (draft.title as string).trim(),
    category: draft.category as VaultItemData['category'],
    favorite: draft.favorite as boolean,
    archived: draft.archived as boolean,
    fileIds: [...draft.fileIds as string[]],
  }
  if (typeof draft.provider === 'string' && draft.provider.trim()) data.provider = draft.provider
  if (typeof draft.notes === 'string' && draft.notes.trim()) data.notes = draft.notes
  if (Array.isArray(draft.tags) && draft.tags.length > 0) data.tags = (draft.tags as string[]).map((tag) => tag.trim())
  return data
}

// **Validates: Requirements 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 12.4**
describe('Property 10: Vault builder output has valid, unique file references', () => {
  it('returns a complete valid contract or a named error without mutating inputs', () => {
    fc.assert(
      fc.property(jsonLikeCaseArb, ({ draft, documentDate }) => {
        const draftBefore = cloneJson(draft)
        const dateBefore = cloneJson(documentDate)
        const result = buildVaultItem(
          draft as unknown as Partial<VaultItemData>,
          documentDate as unknown as string | null,
        )

        expect(draft).toEqual(draftBefore)
        expect(documentDate).toEqual(dateBefore)

        if (!validDocumentDate(documentDate)) {
          expect(result).toHaveProperty('error')
          if ('error' in result) expect(result.error).toMatch(/^date\b/)
        } else if ('error' in result) {
          expect(result.error).toMatch(NAMED_FIELD_ERROR_RE)
        } else {
          assertStaticContract(result.data, documentDate)
        }
      }),
      { numRuns: 200, seed: 13_040_010 },
    )

    fc.assert(
      fc.property(validDraftArb, validDocumentDateOrNullArb, (draft, documentDate) => {
        const draftBefore = cloneJson(draft)
        const result = buildVaultItem(draft as unknown as Partial<VaultItemData>, documentDate)

        expect(draft).toEqual(draftBefore)
        expect(result).not.toHaveProperty('error')
        if ('error' in result) throw new Error(result.error)
        assertStaticContract(result.data, documentDate)
        expect(result.data).toEqual(expectedValidData(draft))
      }),
      { numRuns: 125, seed: 13_040_011 },
    )

    fc.assert(
      fc.property(invalidFileCaseArb, ({ draft, documentDate }) => {
        const draftBefore = cloneJson(draft)
        const result = buildVaultItem(draft as unknown as Partial<VaultItemData>, documentDate)

        expect(draft).toEqual(draftBefore)
        expect(result).toHaveProperty('error')
        if ('error' in result) expect(result.error).toMatch(/^fileIds\b/)
      }),
      { numRuns: 125, seed: 13_040_012 },
    )
  })
})
