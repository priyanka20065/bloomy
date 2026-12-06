// Feature: phase-8-medical-care, Property 8: Medical History projections are complete, filtered, and stably ordered
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  ALLERGY_SEVERITIES,
  HISTORY_KINDS,
  HISTORY_SOURCES,
  HISTORY_STATUSES,
  filterMedicalHistory,
  groupMedicalCategories,
  historySummaries,
  sortMedicalTimeline,
  type HistoryKind,
  type HistoryQuery,
  type MedicalHistoryRecord,
  type ISODate,
} from '../lib/medicalHistory'

const DAY_MS = 24 * 60 * 60 * 1_000
const MINUTE_MS = 60 * 1_000
const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
const SEARCH_TOKEN_LETTERS = [...'qwxz']

const wordArb = fc.array(fc.constantFrom(...LETTERS), {
  minLength: 1,
  maxLength: 12,
}).map((characters) => characters.join(''))

const phraseArb = fc.tuple(wordArb, fc.option(wordArb, { nil: null }))
  .map(([first, second]) => second === null ? first : `${first} ${second}`)

const isoDateFromDay = (day: number): ISODate =>
  new Date(Date.UTC(2000, 0, 1) + day * DAY_MS).toISOString().slice(0, 10) as ISODate

const isoDateArb: fc.Arbitrary<ISODate> = fc.integer({ min: -5_000, max: 5_000 })
  .map(isoDateFromDay)

const instantArb = fc.tuple(
  fc.integer({ min: -5_000, max: 5_000 }),
  fc.integer({ min: 0, max: 1_439 }),
).map(([day, minute]) =>
  new Date(Date.UTC(2020, 0, 1) + day * DAY_MS + minute * MINUTE_MS).toISOString())

const tagsArb = fc.uniqueArray(phraseArb, {
  maxLength: 6,
  selector: (tag) => tag,
})

interface TemporalFields {
  date: ISODate | null
  year?: number
  dateUncertain?: boolean
}

const temporalArb: fc.Arbitrary<TemporalFields> = fc.oneof(
  fc.tuple(isoDateArb, fc.constantFrom(undefined, false, true))
    .map(([date, dateUncertain]): TemporalFields => ({
      date,
      ...(dateUncertain === undefined ? {} : { dateUncertain }),
    })),
  fc.tuple(
    fc.integer({ min: 1000, max: 2099 }),
    fc.constantFrom(undefined, false, true),
  ).map(([year, dateUncertain]): TemporalFields => ({
    date: null,
    year,
    ...(dateUncertain === undefined ? {} : { dateUncertain }),
  })),
  fc.constantFrom(undefined, false).map((dateUncertain): TemporalFields => ({
    date: null,
    ...(dateUncertain === undefined ? {} : { dateUncertain }),
  })),
)

const historyRecordArb: fc.Arbitrary<MedicalHistoryRecord> = fc.record({
  id: fc.uuid(),
  kind: fc.constantFrom(...HISTORY_KINDS),
  title: phraseArb,
  status: fc.option(fc.constantFrom(...HISTORY_STATUSES), { nil: null }),
  temporal: temporalArb,
  clinician: fc.option(phraseArb, { nil: null }),
  place: fc.option(phraseArb, { nil: null }),
  notes: fc.option(phraseArb, { nil: null }),
  tags: fc.option(tagsArb, { nil: null }),
  archived: fc.boolean(),
  source: fc.constantFrom(...HISTORY_SOURCES),
  reaction: fc.option(phraseArb, { nil: null }),
  severity: fc.option(fc.constantFrom(...ALLERGY_SEVERITIES), { nil: null }),
  clientId: fc.option(fc.uuid(), { nil: null }),
  createdAt: instantArb,
  updatedAt: instantArb,
}).map((generated) => {
  const item: MedicalHistoryRecord = {
    id: generated.id,
    kind: generated.kind,
    title: generated.title,
    archived: generated.archived,
    source: generated.source,
    date: generated.temporal.date,
    clientId: generated.clientId,
    createdAt: generated.createdAt,
    updatedAt: generated.updatedAt,
  }

  if (generated.status !== null) item.status = generated.status
  if (generated.temporal.year !== undefined) item.year = generated.temporal.year
  if (generated.temporal.dateUncertain !== undefined) {
    item.dateUncertain = generated.temporal.dateUncertain
  }
  if (generated.clinician !== null) item.clinician = generated.clinician
  if (generated.place !== null) item.place = generated.place
  if (generated.notes !== null) item.notes = generated.notes
  if (generated.tags !== null) item.tags = [...generated.tags]
  if (generated.kind === 'allergy') {
    if (generated.reaction !== null) item.reaction = generated.reaction
    if (generated.severity !== null) item.severity = generated.severity
  }

  return item
})

const historyRecordsArb = fc.uniqueArray(historyRecordArb, {
  minLength: 0,
  maxLength: 28,
  selector: (item) => item.id,
})

const mixedCase = (value: string): string => [...value]
  .map((character, index) => index % 2 === 0 ? character.toUpperCase() : character.toLowerCase())
  .join('')

const freeSearchTextArb = fc.oneof(
  fc.constant(''),
  fc.constant('   '),
  phraseArb,
  phraseArb.map((value) => value.toUpperCase()),
  phraseArb.map((value) => `  ${mixedCase(value)}  `),
)

const queryForItemsArb = (items: readonly MedicalHistoryRecord[]): fc.Arbitrary<HistoryQuery> => {
  const searchableValues = items.flatMap((item) => [
    item.title,
    item.clinician ?? '',
    item.place ?? '',
    item.notes ?? '',
    ...(item.tags ?? []),
  ]).filter((value) => value.length > 0)
  const availableTags = items.flatMap((item) => item.tags ?? [])

  const textArb = searchableValues.length === 0
    ? freeSearchTextArb
    : fc.oneof(
        freeSearchTextArb,
        fc.constantFrom(...searchableValues).map((value) => ` ${mixedCase(value)} `),
      )
  const tagArb = availableTags.length === 0
    ? fc.oneof(fc.constant(null), phraseArb)
    : fc.oneof(fc.constant(null), phraseArb, fc.constantFrom(...availableTags))

  return fc.record({
    text: textArb,
    kind: fc.oneof(fc.constant(null), fc.constantFrom(...HISTORY_KINDS)),
    status: fc.oneof(fc.constant(null), fc.constantFrom(...HISTORY_STATUSES)),
    archived: fc.option(fc.boolean(), { nil: null }),
    tag: tagArb,
  })
}

const projectionCaseArb = historyRecordsArb.chain((items) =>
  queryForItemsArb(items).map((query) => ({ items, query })))

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const timelineYear = (item: MedicalHistoryRecord): number | null => {
  if (item.date !== null) return Number(item.date.slice(0, 4))
  return item.year ?? null
}

const compareTimeline = (left: MedicalHistoryRecord, right: MedicalHistoryRecord): number => {
  const leftYear = timelineYear(left)
  const rightYear = timelineYear(right)

  if (leftYear === null || rightYear === null) {
    if (leftYear === null && rightYear !== null) return 1
    if (leftYear !== null && rightYear === null) return -1
  } else {
    if (leftYear !== rightYear) return rightYear - leftYear

    const leftHasExactDate = left.date !== null
    const rightHasExactDate = right.date !== null
    if (leftHasExactDate !== rightHasExactDate) return leftHasExactDate ? -1 : 1
    if (left.date !== null && right.date !== null) {
      const dateOrder = compareText(right.date, left.date)
      if (dateOrder !== 0) return dateOrder
    }
  }

  return compareText(right.createdAt, left.createdAt) || compareText(left.id, right.id)
}

const matchesQuery = (item: MedicalHistoryRecord, query: HistoryQuery): boolean => {
  if (query.kind !== null && item.kind !== query.kind) return false
  if (query.status !== null && item.status !== query.status) return false
  if (query.archived !== null && item.archived !== query.archived) return false
  if (query.tag !== null && !(item.tags ?? []).includes(query.tag)) return false

  const search = query.text.trim().toLowerCase()
  if (search === '') return true
  return [
    item.title,
    item.clinician ?? '',
    item.place ?? '',
    item.notes ?? '',
    ...(item.tags ?? []),
  ].some((value) => value.toLowerCase().includes(search))
}

const cloneRecord = (item: MedicalHistoryRecord): MedicalHistoryRecord => ({
  ...item,
  ...(item.tags === undefined ? {} : { tags: [...item.tags] }),
})

const cloneQuery = (query: HistoryQuery): HistoryQuery => ({ ...query })
const ids = (items: readonly MedicalHistoryRecord[]): string[] => items.map((item) => item.id)

const categoryIds = (
  categories: ReadonlyMap<HistoryKind, readonly MedicalHistoryRecord[]>,
): Array<[HistoryKind, string[]]> => [...categories.entries()]
  .map(([kind, items]): [HistoryKind, string[]] => [kind, ids(items)])

const expectSameReferences = (
  actual: readonly MedicalHistoryRecord[],
  expected: readonly MedicalHistoryRecord[],
): void => {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((item, index) => expect(item).toBe(expected[index]))
}

const expectSummaryMembership = (items: readonly MedicalHistoryRecord[]): void => {
  const expectedActiveConditions = items.filter((item) =>
    !item.archived &&
    item.kind === 'condition' &&
    (item.status === 'active' || item.status === 'ongoing'))
  const expectedAllergies = items.filter((item) => !item.archived && item.kind === 'allergy')

  const summaries = historySummaries(items)
  expect(ids(summaries.activeConditions)).toEqual(ids(expectedActiveConditions))
  expect(ids(summaries.allergies)).toEqual(ids(expectedAllergies))
  expectSameReferences(summaries.activeConditions, expectedActiveConditions)
  expectSameReferences(summaries.allergies, expectedAllergies)

  const repeated = historySummaries(items)
  expect(ids(repeated.activeConditions)).toEqual(ids(summaries.activeConditions))
  expect(ids(repeated.allergies)).toEqual(ids(summaries.allergies))
}

const inactiveQuery = (text: string): HistoryQuery => ({
  text,
  kind: null,
  status: null,
  archived: null,
  tag: null,
})

const clearSearchFields = (item: MedicalHistoryRecord): MedicalHistoryRecord => {
  const cleared = cloneRecord(item)
  cleared.title = 'plain history item'
  delete cleared.clinician
  delete cleared.place
  delete cleared.notes
  delete cleared.tags
  return cleared
}

const searchTokenArb = fc.array(fc.constantFrom(...SEARCH_TOKEN_LETTERS), {
  minLength: 6,
  maxLength: 12,
}).map((characters) => characters.join(''))

const searchCaseArb = fc.tuple(historyRecordArb, fc.uuid(), searchTokenArb)
  .filter(([item, decoyId]) => item.id !== decoyId)

interface TimelineCase {
  items: MedicalHistoryRecord[]
  nextExactId: string
  nextYearOnlyId: string
  lateExactId: string
  earlyExactId: string
  sameDate: ISODate
  sameNewestId: string
  sameOldestId: string
  sameCreatedAt: string
  sameCreatedIds: string[]
  undatedNewestId: string
  undatedOldestId: string
  undatedCreatedAt: string
  undatedCreatedIds: string[]
}

const timelineRecord = (
  id: string,
  createdAt: string,
  temporal: { date: ISODate | null; year?: number },
): MedicalHistoryRecord => ({
  id,
  kind: 'other',
  title: `Timeline ${id}`,
  status: 'unknown',
  archived: false,
  source: 'user_entered',
  date: temporal.date,
  ...(temporal.year === undefined ? {} : { year: temporal.year }),
  clientId: null,
  createdAt,
  updatedAt: createdAt,
})

const timelineCaseArb: fc.Arbitrary<TimelineCase> = fc.record({
  generatedIds: fc.uniqueArray(fc.uuid(), { minLength: 13, maxLength: 13 }),
  baseYear: fc.integer({ min: 1000, max: 2098 }),
  rotation: fc.integer({ min: 0, max: 12 }),
  reverse: fc.boolean(),
}).map(({ generatedIds, baseYear, rotation, reverse }) => {
  const nextDate = `${baseYear + 1}-01-01` as ISODate
  const lateDate = `${baseYear}-12-31` as ISODate
  const sameDate = `${baseYear}-06-15` as ISODate
  const earlyDate = `${baseYear}-01-01` as ISODate
  const oldest = '2020-01-01T00:00:00.000Z'
  const middle = '2021-01-01T00:00:00.000Z'
  const newest = '2022-01-01T00:00:00.000Z'

  const generated = [
    timelineRecord(generatedIds[0], oldest, { date: nextDate }),
    timelineRecord(generatedIds[1], newest, { date: null, year: baseYear + 1 }),
    timelineRecord(generatedIds[2], oldest, { date: lateDate }),
    timelineRecord(generatedIds[3], newest, { date: sameDate }),
    timelineRecord(generatedIds[4], middle, { date: sameDate }),
    timelineRecord(generatedIds[5], middle, { date: sameDate }),
    timelineRecord(generatedIds[6], oldest, { date: sameDate }),
    timelineRecord(generatedIds[7], newest, { date: earlyDate }),
    timelineRecord(generatedIds[8], newest, { date: null, year: baseYear }),
    timelineRecord(generatedIds[9], newest, { date: null }),
    timelineRecord(generatedIds[10], middle, { date: null }),
    timelineRecord(generatedIds[11], middle, { date: null }),
    timelineRecord(generatedIds[12], oldest, { date: null }),
  ]
  const rotated = [...generated.slice(rotation), ...generated.slice(0, rotation)]
  const items = reverse ? rotated.reverse() : rotated

  return {
    items,
    nextExactId: generatedIds[0],
    nextYearOnlyId: generatedIds[1],
    lateExactId: generatedIds[2],
    earlyExactId: generatedIds[7],
    sameDate,
    sameNewestId: generatedIds[3],
    sameOldestId: generatedIds[6],
    sameCreatedAt: middle,
    sameCreatedIds: [generatedIds[4], generatedIds[5]],
    undatedNewestId: generatedIds[9],
    undatedOldestId: generatedIds[12],
    undatedCreatedAt: middle,
    undatedCreatedIds: [generatedIds[10], generatedIds[11]],
  }
})

// **Validates: Requirements 8.2, 8.3, 8.4, 8.5, 8.6, 8.7**
describe('Property 8: Medical History projections are complete, filtered, and stably ordered', () => {
  it('projects exact filter, timeline, category, and summary membership without mutation', () => {
    fc.assert(
      fc.property(projectionCaseArb, ({ items, query }) => {
        const itemsBefore = items.map(cloneRecord)
        const queryBefore = cloneQuery(query)
        const expectedFiltered = items.filter((item) => matchesQuery(item, query))

        const filtered = filterMedicalHistory(items, query)
        expect(ids(filtered)).toEqual(ids(expectedFiltered))
        expectSameReferences(filtered, expectedFiltered)
        expect(new Set(ids(filtered)).size).toBe(filtered.length)
        expect(ids(filterMedicalHistory(items, query))).toEqual(ids(filtered))
        expect(ids(filterMedicalHistory(filtered, query))).toEqual(ids(filtered))

        const expectedTimeline = expectedFiltered.slice().sort(compareTimeline)
        const timeline = sortMedicalTimeline(filtered)
        expect(ids(timeline)).toEqual(ids(expectedTimeline))
        expectSameReferences(timeline, expectedTimeline)
        expect(new Set(ids(timeline))).toEqual(new Set(ids(expectedFiltered)))
        expect(timeline).toHaveLength(expectedFiltered.length)
        expect(ids(sortMedicalTimeline(items.filter((item) => matchesQuery(item, query)))))
          .toEqual(ids(timeline))
        expect(ids(sortMedicalTimeline(timeline))).toEqual(ids(timeline))

        const categories = groupMedicalCategories(filtered)
        const expectedCategoryKinds = HISTORY_KINDS.filter((kind) =>
          expectedFiltered.some((item) => !item.archived && item.kind === kind))
        expect([...categories.keys()]).toEqual(expectedCategoryKinds)

        for (const kind of expectedCategoryKinds) {
          const expectedGroup = expectedFiltered
            .filter((item) => !item.archived && item.kind === kind)
            .slice()
            .sort(compareTimeline)
          const actualGroup = categories.get(kind) ?? []
          expect(ids(actualGroup)).toEqual(ids(expectedGroup))
          expectSameReferences(actualGroup, expectedGroup)
        }

        const flattenedCategories = [...categories.values()].flatMap((group) => [...group])
        const expectedGrouped = expectedFiltered.filter((item) => !item.archived)
        expect(flattenedCategories).toHaveLength(expectedGrouped.length)
        expect(new Set(ids(flattenedCategories)).size).toBe(flattenedCategories.length)
        expect(ids(flattenedCategories).slice().sort(compareText))
          .toEqual(ids(expectedGrouped).slice().sort(compareText))
        expect(categoryIds(groupMedicalCategories(filtered))).toEqual(categoryIds(categories))
        expect(categoryIds(groupMedicalCategories(flattenedCategories))).toEqual(categoryIds(categories))

        expectSummaryMembership(items)
        expectSummaryMembership(filtered)
        expect(items).toEqual(itemsBefore)
        expect(query).toEqual(queryBefore)
      }),
      { numRuns: 200, seed: 13_020_008 },
    )
  })

  it('searches every declared field case-insensitively', () => {
    fc.assert(
      fc.property(searchCaseArb, ([generated, decoyId, token]) => {
        const fields = ['title', 'clinician', 'place', 'notes', 'tag'] as const
        const variants = [token.toLowerCase(), token.toUpperCase(), mixedCase(token)]

        for (const field of fields) {
          const target = clearSearchFields(generated)
          if (field === 'title') target.title = `before ${token} after`
          if (field === 'clinician') target.clinician = `before ${token} after`
          if (field === 'place') target.place = `before ${token} after`
          if (field === 'notes') target.notes = `before ${token} after`
          if (field === 'tag') target.tags = [`before ${token} after`]

          const decoy = clearSearchFields({ ...generated, id: decoyId })
          const targetBefore = cloneRecord(target)
          const decoyBefore = cloneRecord(decoy)

          for (const variant of variants) {
            const result = filterMedicalHistory(
              [decoy, target],
              inactiveQuery(`  ${variant}  `),
            )
            expect(result).toEqual([target])
            expect(result[0]).toBe(target)
          }

          expect(target).toEqual(targetBefore)
          expect(decoy).toEqual(decoyBefore)
        }
      }),
      { numRuns: 125, seed: 13_020_009 },
    )
  })

  it('applies chronology, exact-date, creation-time, id, and undated tie-breakers', () => {
    fc.assert(
      fc.property(timelineCaseArb, (generated) => {
        const itemsBefore = generated.items.map(cloneRecord)
        const expected = generated.items.slice().sort(compareTimeline)
        const actual = sortMedicalTimeline(generated.items)

        expect(ids(actual)).toEqual(ids(expected))
        expectSameReferences(actual, expected)
        for (let index = 1; index < actual.length; index += 1) {
          expect(compareTimeline(actual[index - 1], actual[index])).toBeLessThan(0)
        }

        const position = (id: string): number => actual.findIndex((item) => item.id === id)
        expect(position(generated.nextExactId)).toBeLessThan(position(generated.nextYearOnlyId))
        expect(position(generated.lateExactId)).toBeLessThan(position(generated.earlyExactId))
        expect(position(generated.sameNewestId)).toBeLessThan(position(generated.sameOldestId))
        expect(position(generated.undatedNewestId)).toBeLessThan(position(generated.undatedOldestId))

        expect(ids(actual.filter((item) =>
          item.date === generated.sameDate && item.createdAt === generated.sameCreatedAt)))
          .toEqual(generated.sameCreatedIds.slice().sort(compareText))
        expect(ids(actual.filter((item) =>
          item.date === null &&
          item.year === undefined &&
          item.createdAt === generated.undatedCreatedAt)))
          .toEqual(generated.undatedCreatedIds.slice().sort(compareText))

        const firstUndated = actual.findIndex((item) => timelineYear(item) === null)
        expect(firstUndated).toBeGreaterThan(0)
        expect(actual.slice(0, firstUndated).every((item) => timelineYear(item) !== null)).toBe(true)
        expect(actual.slice(firstUndated).every((item) => timelineYear(item) === null)).toBe(true)

        expect(ids(sortMedicalTimeline(actual))).toEqual(ids(actual))
        expect(ids(sortMedicalTimeline(generated.items.map(cloneRecord)))).toEqual(ids(actual))
        expect(generated.items).toEqual(itemsBefore)
      }),
      { numRuns: 125, seed: 13_020_010 },
    )
  })
})
