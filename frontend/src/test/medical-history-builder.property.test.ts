// Feature: phase-8-medical-care, Property 7: Medical History builders satisfy the conditional contract
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  ALLERGY_SEVERITIES,
  HISTORY_KINDS,
  HISTORY_LIMITS,
  HISTORY_SOURCES,
  HISTORY_STATUSES,
  buildMedicalHistory,
  type MedicalHistoryData,
} from '../lib/medicalHistory'

type JsonPrimitive = null | boolean | number | string
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue }
type JsonDraft = { [key: string]: JsonValue }

interface HistoryCase {
  draft: JsonDraft
  date: JsonValue
}

interface NamedInvalidCase extends HistoryCase {
  field: string
}

const FIXED_LOCAL_NOW = new Date(2026, 2, 12, 12, 0, 0)
const FIXED_LOCAL_DAY = '2026-03-12'
const FIXED_LOCAL_YEAR = 2026
const NON_ALLERGY_KINDS = [
  'condition',
  'procedure',
  'surgery',
  'hospitalization',
  'vaccination',
  'injury',
  'family_history',
  'other',
] as const
const NAMED_FIELD_ERROR_RE = /^(?:kind|title|status|date|year|dateUncertain|clinician|place|notes|tags|archived|source|reaction|severity)\b/
const OUTPUT_FIELDS = new Set([
  'kind',
  'title',
  'status',
  'year',
  'dateUncertain',
  'clinician',
  'place',
  'notes',
  'tags',
  'archived',
  'source',
  'reaction',
  'severity',
])

const textCharacterArb = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_',
)
const boundedTextArb = (minimum: number, maximum: number): fc.Arbitrary<string> =>
  fc.array(textCharacterArb, { minLength: minimum, maxLength: maximum })
    .map((characters) => characters.join(''))
const surroundingWhitespaceArb = fc.constantFrom('', ' ', '  ', '\t')
const wrappedTextArb = (minimum: number, maximum: number): fc.Arbitrary<string> =>
  fc.tuple(surroundingWhitespaceArb, boundedTextArb(minimum, maximum), surroundingWhitespaceArb)
    .map(([before, text, after]) => `${before}${text}${after}`)
const validTrimmedOptionalTextArb = (limit: number): fc.Arbitrary<string> => fc.oneof(
  fc.constant(''),
  fc.constant('   '),
  boundedTextArb(0, Math.min(limit, 80)),
  wrappedTextArb(1, Math.min(limit, 80)),
  fc.constant('x'.repeat(limit)),
)
const validPreservedTextArb = (limit: number): fc.Arbitrary<string> => fc.oneof(
  fc.constant(''),
  fc.constant('  preserved spacing  '),
  boundedTextArb(0, Math.min(limit, 80)),
  fc.constant('x'.repeat(limit)),
)

const jsonPrimitiveArb: fc.Arbitrary<JsonPrimitive> = fc.oneof(
  fc.constant(null),
  fc.boolean(),
  fc.integer({ min: -10_000, max: 10_000 }),
  fc.string({ maxLength: 220 }),
)
const jsonValueArb = fc.oneof(
  jsonPrimitiveArb,
  fc.array(jsonPrimitiveArb, { maxLength: 16 }),
  fc.dictionary(fc.constantFrom('a', 'b', 'nested', 'value'), jsonPrimitiveArb, { maxKeys: 4 }),
) as fc.Arbitrary<JsonValue>

const isLeapYear = (year: number): boolean =>
  year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
const daysInMonth = (year: number, month: number): number => {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}
const pad2 = (value: number): string => String(value).padStart(2, '0')
const strictLocalDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}
const dateArb = (minimumYear: number, maximumYear: number): fc.Arbitrary<string> =>
  fc.tuple(
    fc.integer({ min: minimumYear, max: maximumYear }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 31 }),
  ).filter(([year, month, day]) => day <= daysInMonth(year, month))
    .map(([year, month, day]) => `${year}-${pad2(month)}-${pad2(day)}`)
const nonFutureDateArb = dateArb(1000, FIXED_LOCAL_YEAR)
  .filter((date) => date <= FIXED_LOCAL_DAY)
const futureDateArb = dateArb(FIXED_LOCAL_YEAR, FIXED_LOCAL_YEAR + 2)
  .filter((date) => date > FIXED_LOCAL_DAY)

const optionalBooleanArb = fc.option(fc.boolean(), { nil: null })
const validTemporalArb = fc.oneof(
  fc.record({ date: nonFutureDateArb, dateUncertain: optionalBooleanArb })
    .map(({ date, dateUncertain }) => ({ date, year: null, dateUncertain })),
  fc.record({
    year: fc.integer({ min: HISTORY_LIMITS.yearMin, max: FIXED_LOCAL_YEAR }),
    dateUncertain: optionalBooleanArb,
  }).map(({ year, dateUncertain }) => ({ date: null, year, dateUncertain })),
  fc.constantFrom(
    { date: null, year: null, dateUncertain: null },
    { date: null, year: null, dateUncertain: false },
  ),
)

const validTagArb = wrappedTextArb(1, HISTORY_LIMITS.tag)
const validTagsArb = fc.uniqueArray(validTagArb, {
  minLength: 0,
  maxLength: HISTORY_LIMITS.tags,
  selector: (tag) => tag.trim(),
})

const validCaseArb: fc.Arbitrary<HistoryCase> = fc.tuple(
  fc.record({
    kind: fc.oneof(fc.constant('allergy' as const), fc.constantFrom(...HISTORY_KINDS)),
    title: wrappedTextArb(1, HISTORY_LIMITS.title),
    status: fc.option(fc.constantFrom(...HISTORY_STATUSES), { nil: null }),
    clinician: fc.option(validTrimmedOptionalTextArb(HISTORY_LIMITS.clinician), { nil: null }),
    place: fc.option(validTrimmedOptionalTextArb(HISTORY_LIMITS.place), { nil: null }),
    notes: fc.option(validPreservedTextArb(HISTORY_LIMITS.notes), { nil: null }),
    tags: fc.option(validTagsArb, { nil: null }),
    archived: fc.option(fc.boolean(), { nil: null }),
    source: fc.option(fc.constantFrom(...HISTORY_SOURCES), { nil: null }),
    reaction: fc.option(validPreservedTextArb(HISTORY_LIMITS.reaction), { nil: null }),
    severity: fc.option(fc.constantFrom(...ALLERGY_SEVERITIES), { nil: null }),
    ignored: jsonValueArb,
  }),
  validTemporalArb,
).map(([generated, temporal]) => {
  const draft: JsonDraft = {
    kind: generated.kind,
    title: generated.title,
    ignored: generated.ignored,
  }
  if (generated.status !== null) draft.status = generated.status
  if (generated.clinician !== null) draft.clinician = generated.clinician
  if (generated.place !== null) draft.place = generated.place
  if (generated.notes !== null) draft.notes = generated.notes
  if (generated.tags !== null) draft.tags = generated.tags
  if (generated.archived !== null) draft.archived = generated.archived
  if (generated.source !== null) draft.source = generated.source
  if (temporal.year !== null) draft.year = temporal.year
  if (temporal.dateUncertain !== null) draft.dateUncertain = temporal.dateUncertain
  if (generated.kind === 'allergy') {
    if (generated.reaction !== null) draft.reaction = generated.reaction
    if (generated.severity !== null) draft.severity = generated.severity
  }
  return { draft, date: temporal.date }
})

const draftKeyArb = fc.constantFrom(
  'kind',
  'title',
  'status',
  'year',
  'dateUncertain',
  'clinician',
  'place',
  'notes',
  'tags',
  'archived',
  'source',
  'reaction',
  'severity',
  'ignored',
)
const arbitraryJsonDraftArb = fc.dictionary(draftKeyArb, jsonValueArb, { maxKeys: 14 })
const jsonDateArb = fc.oneof(
  fc.constant(null),
  nonFutureDateArb,
  futureDateArb,
  fc.constantFrom('', '2025-02-29', '2026-13-01', '2026-1-01', 'not-a-date'),
  jsonValueArb,
)
const jsonLikeCaseArb: fc.Arbitrary<HistoryCase> = fc.oneof(
  fc.record({ draft: arbitraryJsonDraftArb, date: jsonDateArb }),
  validCaseArb,
)

const invalidSourceArb: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.constant(null),
  fc.constant('manual'),
  fc.boolean(),
  fc.integer(),
  fc.constant([]),
)
const invalidBooleanArb: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.constant(null),
  fc.constant('false'),
  fc.integer(),
  fc.constant([]),
  fc.constant({ value: true }),
)
const invalidDateUncertainArb: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.constant('yes'),
  fc.integer(),
  fc.constant([]),
  fc.constant({ value: true }),
)
const invalidReactionArb: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.boolean(),
  fc.integer(),
  fc.constant([]),
  fc.constant({ value: 'rash' }),
  fc.constant('x'.repeat(HISTORY_LIMITS.reaction + 1)),
)
const invalidSeverityArb: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.constant('critical'),
  fc.boolean(),
  fc.integer(),
  fc.constant([]),
)

const invalidRelationshipMatrixArb: fc.Arbitrary<NamedInvalidCase[]> = fc.record({
  title: wrappedTextArb(1, HISTORY_LIMITS.title),
  nonAllergyKind: fc.constantFrom(...NON_ALLERGY_KINDS),
  date: nonFutureDateArb,
  year: fc.integer({ min: HISTORY_LIMITS.yearMin, max: FIXED_LOCAL_YEAR }),
  futureDate: futureDateArb,
  invalidSource: invalidSourceArb,
  invalidArchived: invalidBooleanArb,
  invalidDateUncertain: invalidDateUncertainArb,
  invalidReaction: invalidReactionArb,
  invalidSeverity: invalidSeverityArb,
}).map((generated) => {
  const nonAllergy = (): JsonDraft => ({
    kind: generated.nonAllergyKind,
    title: generated.title,
    archived: false,
    source: 'user_entered',
  })
  const allergy = (): JsonDraft => ({
    kind: 'allergy',
    title: generated.title,
    archived: false,
    source: 'profile_import',
  })

  return [
    { draft: { ...nonAllergy(), reaction: 'rash' }, date: null, field: 'reaction' },
    { draft: { ...nonAllergy(), severity: 'mild' }, date: null, field: 'severity' },
    { draft: { ...allergy(), reaction: generated.invalidReaction }, date: null, field: 'reaction' },
    { draft: { ...allergy(), severity: generated.invalidSeverity }, date: null, field: 'severity' },
    { draft: { ...nonAllergy(), year: generated.year }, date: generated.date, field: 'year' },
    { draft: nonAllergy(), date: generated.futureDate, field: 'date' },
    { draft: { ...nonAllergy(), year: FIXED_LOCAL_YEAR + 1 }, date: null, field: 'year' },
    { draft: { ...nonAllergy(), dateUncertain: true }, date: null, field: 'dateUncertain' },
    {
      draft: { ...nonAllergy(), dateUncertain: generated.invalidDateUncertain },
      date: null,
      field: 'dateUncertain',
    },
    { draft: { ...nonAllergy(), tags: ['same', '  same  '] }, date: null, field: 'tags' },
    {
      draft: { ...nonAllergy(), tags: Array.from({ length: HISTORY_LIMITS.tags + 1 }, (_, index) => `tag-${index}`) },
      date: null,
      field: 'tags',
    },
    { draft: { ...nonAllergy(), tags: [''] }, date: null, field: 'tags' },
    { draft: { ...nonAllergy(), tags: ['x'.repeat(HISTORY_LIMITS.tag + 1)] }, date: null, field: 'tags' },
    { draft: { ...nonAllergy(), tags: [17] }, date: null, field: 'tags' },
    { draft: { ...nonAllergy(), tags: 'not-a-list' }, date: null, field: 'tags' },
    { draft: { ...nonAllergy(), source: generated.invalidSource }, date: null, field: 'source' },
    { draft: { ...nonAllergy(), archived: generated.invalidArchived }, date: null, field: 'archived' },
  ]
})

const cloneJson = <T extends JsonValue>(value: T): T =>
  JSON.parse(JSON.stringify(value)) as T

const assertStaticContract = (data: MedicalHistoryData, date: string | null): void => {
  expect(date === null || (strictLocalDate(date) && date <= FIXED_LOCAL_DAY)).toBe(true)
  expect(HISTORY_KINDS).toContain(data.kind)
  expect(typeof data.title).toBe('string')
  expect(data.title).toBe(data.title.trim())
  expect(data.title.length).toBeGreaterThanOrEqual(1)
  expect(data.title.length).toBeLessThanOrEqual(HISTORY_LIMITS.title)
  expect(typeof data.archived).toBe('boolean')
  expect(HISTORY_SOURCES).toContain(data.source)
  expect(Object.keys(data).every((field) => OUTPUT_FIELDS.has(field))).toBe(true)

  if (data.status !== undefined) expect(HISTORY_STATUSES).toContain(data.status)
  if (data.year !== undefined) {
    expect(Number.isInteger(data.year)).toBe(true)
    expect(data.year).toBeGreaterThanOrEqual(HISTORY_LIMITS.yearMin)
    expect(data.year).toBeLessThanOrEqual(FIXED_LOCAL_YEAR)
    expect(date).toBeNull()
  }
  if (data.dateUncertain !== undefined) {
    expect(typeof data.dateUncertain).toBe('boolean')
    if (data.dateUncertain) expect(date !== null || data.year !== undefined).toBe(true)
  }

  for (const [field, limit] of [
    ['clinician', HISTORY_LIMITS.clinician],
    ['place', HISTORY_LIMITS.place],
  ] as const) {
    const value = data[field]
    if (value !== undefined) {
      expect(typeof value).toBe('string')
      expect(value).toBe(value.trim())
      expect(value.length).toBeLessThanOrEqual(limit)
    }
  }

  if (data.notes !== undefined) {
    expect(typeof data.notes).toBe('string')
    expect(data.notes.length).toBeLessThanOrEqual(HISTORY_LIMITS.notes)
  }
  if (data.tags !== undefined) {
    expect(Array.isArray(data.tags)).toBe(true)
    expect(data.tags.length).toBeLessThanOrEqual(HISTORY_LIMITS.tags)
    expect(new Set(data.tags).size).toBe(data.tags.length)
    for (const tag of data.tags) {
      expect(tag).toBe(tag.trim())
      expect(tag.length).toBeGreaterThanOrEqual(1)
      expect(tag.length).toBeLessThanOrEqual(HISTORY_LIMITS.tag)
    }
  }

  if (data.kind !== 'allergy') {
    expect(data).not.toHaveProperty('reaction')
    expect(data).not.toHaveProperty('severity')
  } else {
    if (data.reaction !== undefined) {
      expect(typeof data.reaction).toBe('string')
      expect(data.reaction.length).toBeLessThanOrEqual(HISTORY_LIMITS.reaction)
    }
    if (data.severity !== undefined) expect(ALLERGY_SEVERITIES).toContain(data.severity)
  }
}

const assertCanonicalOutput = (
  data: MedicalHistoryData,
  date: string | null,
  generated: HistoryCase,
): void => {
  const { draft } = generated
  expect(date).toBe(generated.date)
  expect(data.kind).toBe(draft.kind)
  expect(data.title).toBe((draft.title as string).trim())
  expect(data.archived).toBe('archived' in draft ? draft.archived : false)
  expect(data.source).toBe('source' in draft ? draft.source : 'user_entered')
  expect(data).not.toHaveProperty('ignored')

  for (const field of ['status', 'year', 'dateUncertain', 'notes', 'reaction', 'severity'] as const) {
    if (field in draft) expect(data[field]).toBe(draft[field])
    else expect(data).not.toHaveProperty(field)
  }
  for (const field of ['clinician', 'place'] as const) {
    if (field in draft) expect(data[field]).toBe((draft[field] as string).trim())
    else expect(data).not.toHaveProperty(field)
  }
  if ('tags' in draft) {
    expect(data.tags).toEqual((draft.tags as string[]).map((tag) => tag.trim()))
  } else {
    expect(data).not.toHaveProperty('tags')
  }
}

// **Validates: Requirements 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12, 7.13, 7.14, 7.15, 7.16, 7.17, 7.18, 12.4**
describe('Property 7: Medical History builders satisfy the conditional contract', () => {
  it('returns complete valid data or a relevant field error without mutating inputs', () => {
    fc.assert(
      fc.property(jsonLikeCaseArb, (generated) => {
        const draftBefore = cloneJson(generated.draft)
        const dateBefore = cloneJson(generated.date)
        const nowBefore = FIXED_LOCAL_NOW.getTime()
        const result = buildMedicalHistory(
          generated.draft as unknown as Partial<MedicalHistoryData>,
          generated.date as unknown as string | null,
          FIXED_LOCAL_NOW,
        )

        expect(generated.draft).toEqual(draftBefore)
        expect(generated.date).toEqual(dateBefore)
        expect(FIXED_LOCAL_NOW.getTime()).toBe(nowBefore)

        if ('error' in result) {
          expect(result.error).toMatch(NAMED_FIELD_ERROR_RE)
        } else {
          assertStaticContract(result.data, result.date)
        }
      }),
      { numRuns: 200, seed: 18_080_006 },
    )

    fc.assert(
      fc.property(validCaseArb, (generated) => {
        const draftBefore = cloneJson(generated.draft)
        const result = buildMedicalHistory(
          generated.draft as unknown as Partial<MedicalHistoryData>,
          generated.date as string | null,
          FIXED_LOCAL_NOW,
        )

        expect(generated.draft).toEqual(draftBefore)
        expect(result).not.toHaveProperty('error')
        if ('error' in result) throw new Error(result.error)
        assertStaticContract(result.data, result.date)
        assertCanonicalOutput(result.data, result.date, generated)
      }),
      { numRuns: 125, seed: 18_080_007 },
    )

    fc.assert(
      fc.property(invalidRelationshipMatrixArb, (cases) => {
        for (const generated of cases) {
          const draftBefore = cloneJson(generated.draft)
          const result = buildMedicalHistory(
            generated.draft as unknown as Partial<MedicalHistoryData>,
            generated.date as unknown as string | null,
            FIXED_LOCAL_NOW,
          )

          expect(generated.draft).toEqual(draftBefore)
          expect(result).toHaveProperty('error')
          if ('error' in result) {
            expect(result.error).toMatch(new RegExp(`^${generated.field}\\b`))
          }
        }
      }),
      { numRuns: 100, seed: 18_080_008 },
    )
    // Three property runs (425 cases total) in one test; slow under full-suite load.
  }, 20_000)
})
