// Feature: phase-8-medical-care, Property 11: Vault search, filters, and sorts are stable
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  VAULT_CATEGORIES,
  VAULT_SORTS,
  filterAndSortVault,
  type ISODate,
  type VaultItem,
  type VaultQuery,
  type VaultSort,
} from '../lib/vault'

const DAY_MS = 24 * 60 * 60 * 1_000
const MINUTE_MS = 60 * 1_000
const LOWERCASE_LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
const SEARCH_TOKEN_LETTERS = [...'qwxz']

const wordArb = fc.array(fc.constantFrom(...LOWERCASE_LETTERS), {
  minLength: 1,
  maxLength: 12,
}).map((characters) => characters.join(''))

const phraseArb = fc.tuple(wordArb, fc.option(wordArb, { nil: null }))
  .map(([first, second]) => second === null ? first : `${first} ${second}`)

const isoDateFromDay = (day: number): ISODate =>
  new Date(Date.UTC(2020, 0, 1) + day * DAY_MS).toISOString().slice(0, 10) as ISODate

const isoDateArb = fc.integer({ min: -3_650, max: 3_650 }).map(isoDateFromDay)
const instantArb = fc.tuple(
  fc.integer({ min: -2_000, max: 2_000 }),
  fc.integer({ min: 0, max: 1_439 }),
).map(([day, minute]) => new Date(Date.UTC(2020, 0, 1) + day * DAY_MS + minute * MINUTE_MS).toISOString())

const tagsArb = fc.uniqueArray(phraseArb, { maxLength: 5 })
const fileIdsArb = fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 3 })

const vaultItemArb: fc.Arbitrary<VaultItem> = fc.record({
  id: fc.uuid(),
  title: phraseArb,
  category: fc.constantFrom(...VAULT_CATEGORIES),
  provider: fc.option(phraseArb, { nil: null }),
  notes: fc.option(phraseArb, { nil: null }),
  tags: fc.option(tagsArb, { nil: null }),
  favorite: fc.boolean(),
  archived: fc.boolean(),
  fileIds: fileIdsArb,
  date: fc.option(isoDateArb, { nil: null }),
  clientId: fc.option(fc.uuid(), { nil: null }),
  createdAt: instantArb,
}).map(({ provider, notes, tags, ...generated }) => {
  const item: VaultItem = {
    ...generated,
    updatedAt: generated.createdAt,
  }
  if (provider !== null) item.provider = provider
  if (notes !== null) item.notes = notes
  if (tags !== null) item.tags = tags
  return item
})

const vaultItemsArb = fc.uniqueArray(vaultItemArb, {
  minLength: 1,
  maxLength: 24,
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

const dateBoundsArb: fc.Arbitrary<Pick<VaultQuery, 'from' | 'to'>> = fc.tuple(
  isoDateArb,
  isoDateArb,
  fc.constantFrom('none', 'from', 'to', 'both'),
).map(([first, second, mode]) => {
  const from = first <= second ? first : second
  const to = first <= second ? second : first
  if (mode === 'from') return { from, to: null }
  if (mode === 'to') return { from: null, to }
  if (mode === 'both') return { from, to }
  return { from: null, to: null }
})

const queryForItemsArb = (items: readonly VaultItem[]): fc.Arbitrary<VaultQuery> => {
  const searchableValues = items.flatMap((item) => [
    item.title,
    item.provider ?? '',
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

  return fc.tuple(
    fc.record({
      text: textArb,
      categories: fc.uniqueArray(fc.constantFrom(...VAULT_CATEGORIES), {
        maxLength: VAULT_CATEGORIES.length,
      }),
      favorite: fc.option(fc.boolean(), { nil: null }),
      archived: fc.option(fc.boolean(), { nil: null }),
      tag: tagArb,
      sort: fc.constantFrom(...VAULT_SORTS),
    }),
    dateBoundsArb,
  ).map(([query, bounds]) => ({ ...query, ...bounds }))
}

const vaultCaseArb = vaultItemsArb.chain((items) =>
  queryForItemsArb(items).map((query) => ({ items, query })))

const normalizeText = (value: string): string => value.trim().toLowerCase()

const matchesQuery = (item: VaultItem, query: VaultQuery): boolean => {
  const search = normalizeText(query.text)
  if (search !== '') {
    const declaredFields = [item.title, item.provider ?? '', item.notes ?? '', ...(item.tags ?? [])]
    if (!declaredFields.some((value) => value.toLowerCase().includes(search))) return false
  }

  if (query.categories.length > 0 && !query.categories.includes(item.category)) return false
  if (query.favorite !== null && item.favorite !== query.favorite) return false
  if (query.archived !== null && item.archived !== query.archived) return false
  if (query.tag !== null && !(item.tags ?? []).includes(query.tag)) return false

  if (query.from !== null || query.to !== null) {
    if (item.date === null) return false
    if (query.from !== null && item.date < query.from) return false
    if (query.to !== null && item.date > query.to) return false
  }

  return true
}

const compareText = (left: string, right: string): number => left.localeCompare(right)
const compareIds = (left: VaultItem, right: VaultItem): number => compareText(left.id, right.id)

const compareCreatedNewest = (left: VaultItem, right: VaultItem): number =>
  compareText(right.createdAt, left.createdAt) || compareIds(left, right)

const compareDocumentDates = (left: VaultItem, right: VaultItem, newestFirst: boolean): number => {
  if (left.date === null) return right.date === null ? compareIds(left, right) : 1
  if (right.date === null) return -1
  const dateOrder = compareText(left.date, right.date)
  return (newestFirst ? -dateOrder : dateOrder) || compareIds(left, right)
}

const compareByRule = (left: VaultItem, right: VaultItem, sort: VaultSort): number => {
  if (sort === 'document_newest') return compareDocumentDates(left, right, true)
  if (sort === 'document_oldest') return compareDocumentDates(left, right, false)
  if (sort === 'created_newest') return compareCreatedNewest(left, right)
  return (
    compareText(normalizeText(left.title), normalizeText(right.title)) ||
    compareCreatedNewest(left, right)
  )
}

const expectedProjection = (items: readonly VaultItem[], query: VaultQuery): VaultItem[] =>
  items.filter((item) => matchesQuery(item, query)).slice()
    .sort((left, right) => compareByRule(left, right, query.sort))

const cloneItem = (item: VaultItem): VaultItem => ({
  ...item,
  fileIds: [...item.fileIds],
  ...(item.tags === undefined ? {} : { tags: [...item.tags] }),
})

const cloneQuery = (query: VaultQuery): VaultQuery => ({
  ...query,
  categories: [...query.categories],
})

const ids = (items: readonly VaultItem[]): string[] => items.map((item) => item.id)

const inactiveQuery = (sort: VaultSort, text = ''): VaultQuery => ({
  text,
  categories: [],
  favorite: null,
  archived: null,
  tag: null,
  from: null,
  to: null,
  sort,
})

const clearDeclaredSearchFields = (item: VaultItem): VaultItem => {
  const cleared = cloneItem(item)
  cleared.title = 'plain document'
  delete cleared.provider
  delete cleared.notes
  delete cleared.tags
  return cleared
}

const searchCaseArb = fc.tuple(
  vaultItemArb,
  fc.uuid(),
  fc.uuid(),
  fc.array(fc.constantFrom(...SEARCH_TOKEN_LETTERS), { minLength: 6, maxLength: 10 })
    .map((characters) => characters.join('')),
).filter(([item, decoyId]) => item.id !== decoyId)

interface ComparatorCase {
  items: VaultItem[]
  earlyDate: ISODate
  middleCreatedAt: string
  normalizedTitle: string
}

const comparatorCaseArb: fc.Arbitrary<ComparatorCase> = fc.record({
  ids: fc.uniqueArray(fc.uuid(), { minLength: 9, maxLength: 9 }),
  day: fc.integer({ min: -1_000, max: 1_000 }),
  title: fc.array(fc.constantFrom(...SEARCH_TOKEN_LETTERS), { minLength: 2, maxLength: 10 })
    .map((characters) => characters.join('')),
  rotation: fc.integer({ min: 0, max: 8 }),
  reverse: fc.boolean(),
}).map(({ ids: generatedIds, day, title, rotation, reverse }) => {
  const earlyDate = isoDateFromDay(day)
  const laterDate = isoDateFromDay(day + 10)
  const oldCreatedAt = new Date(Date.UTC(2020, 0, 1) + day * DAY_MS).toISOString()
  const middleCreatedAt = new Date(Date.UTC(2020, 0, 1) + (day + 1) * DAY_MS).toISOString()
  const newCreatedAt = new Date(Date.UTC(2020, 0, 1) + (day + 2) * DAY_MS).toISOString()

  const item = (
    index: number,
    itemTitle: string,
    date: ISODate | null,
    createdAt: string,
  ): VaultItem => ({
    id: generatedIds[index],
    title: itemTitle,
    category: VAULT_CATEGORIES[index % VAULT_CATEGORIES.length],
    favorite: index % 2 === 0,
    archived: index % 3 === 0,
    fileIds: [generatedIds[index]],
    date,
    clientId: null,
    createdAt,
    updatedAt: createdAt,
  })

  const generated = [
    item(0, 'alpha', earlyDate, oldCreatedAt),
    item(1, 'beta', earlyDate, middleCreatedAt),
    item(2, 'gamma', laterDate, newCreatedAt),
    item(3, 'delta', null, oldCreatedAt),
    item(4, 'epsilon', null, middleCreatedAt),
    item(5, title, earlyDate, newCreatedAt),
    item(6, title.toUpperCase(), earlyDate, middleCreatedAt),
    item(7, `${title[0].toUpperCase()}${title.slice(1)}`, laterDate, middleCreatedAt),
    item(8, 'omega', laterDate, newCreatedAt),
  ]
  const rotated = [...generated.slice(rotation), ...generated.slice(0, rotation)]

  return {
    items: reverse ? rotated.reverse() : rotated,
    earlyDate,
    middleCreatedAt,
    normalizedTitle: title,
  }
})

const expectIdsSorted = (values: readonly VaultItem[]): void => {
  expect(ids(values)).toEqual(ids(values).slice().sort(compareText))
}

// **Validates: Requirements 11.14, 11.15, 11.16**
describe('Property 11: Vault search, filters, and sorts are stable', () => {
  it('returns exactly the conjunctive matches without mutation and is order-idempotent', () => {
    fc.assert(
      fc.property(vaultCaseArb, ({ items, query }) => {
        const itemsBefore = items.map(cloneItem)
        const queryBefore = cloneQuery(query)
        const expected = expectedProjection(items, query)
        const actual = filterAndSortVault(items, query)

        expect(ids(actual)).toEqual(ids(expected))
        expect(new Set(ids(actual))).toEqual(new Set(items.filter((item) => matchesQuery(item, query)).map((item) => item.id)))
        expect(actual).toHaveLength(expected.length)
        actual.forEach((item) => expect(items.find((candidate) => candidate.id === item.id)).toBe(item))

        const repeatedFromInput = filterAndSortVault(items, query)
        const repeatedFromProjection = filterAndSortVault(actual, query)
        expect(ids(repeatedFromInput)).toEqual(ids(actual))
        expect(ids(repeatedFromProjection)).toEqual(ids(actual))
        repeatedFromProjection.forEach((item, index) => expect(item).toBe(actual[index]))

        expect(items).toEqual(itemsBefore)
        expect(query).toEqual(queryBefore)
      }),
      { numRuns: 200, seed: 13_050_011 },
    )
  })

  it('searches every declared text field case-insensitively and ignores undeclared metadata', () => {
    fc.assert(
      fc.property(searchCaseArb, ([generated, decoyId, decoyFileId, token]) => {
        const variants = [token.toLowerCase(), token.toUpperCase(), mixedCase(token)]
        const fields = ['title', 'provider', 'notes', 'tag'] as const

        for (const field of fields) {
          const target = clearDeclaredSearchFields(generated)
          if (field === 'title') target.title = `before ${token} after`
          if (field === 'provider') target.provider = `before ${token} after`
          if (field === 'notes') target.notes = `before ${token} after`
          if (field === 'tag') target.tags = [`before ${token} after`]

          const decoy = clearDeclaredSearchFields({
            ...generated,
            id: decoyId,
            fileIds: [decoyFileId],
            clientId: `client-${token}`,
          })

          for (const variant of variants) {
            const result = filterAndSortVault([decoy, target], inactiveQuery('title', `  ${variant}  `))
            expect(result).toEqual([target])
            expect(result[0]).toBe(target)
          }
        }
      }),
      { numRuns: 125, seed: 13_050_012 },
    )
  })

  it('applies every comparator, every final id tie-breaker, and undated-last placement', () => {
    fc.assert(
      fc.property(comparatorCaseArb, ({ items, earlyDate, middleCreatedAt, normalizedTitle }) => {
        for (const sort of VAULT_SORTS) {
          const query = inactiveQuery(sort)
          const expected = items.slice().sort((left, right) => compareByRule(left, right, sort))
          const actual = filterAndSortVault(items, query)

          expect(ids(actual)).toEqual(ids(expected))
          for (let index = 1; index < actual.length; index += 1) {
            expect(compareByRule(actual[index - 1], actual[index], sort)).toBeLessThan(0)
          }
          expect(ids(filterAndSortVault(actual, query))).toEqual(ids(actual))

          if (sort === 'document_newest' || sort === 'document_oldest') {
            const firstUndated = actual.findIndex((item) => item.date === null)
            expect(firstUndated).toBeGreaterThan(0)
            expect(actual.slice(0, firstUndated).every((item) => item.date !== null)).toBe(true)
            expect(actual.slice(firstUndated).every((item) => item.date === null)).toBe(true)
            expectIdsSorted(actual.filter((item) => item.date === earlyDate))
            expectIdsSorted(actual.filter((item) => item.date === null))
          }
        }

        const created = filterAndSortVault(items, inactiveQuery('created_newest'))
        expectIdsSorted(created.filter((item) => item.createdAt === middleCreatedAt))

        const byTitle = filterAndSortVault(items, inactiveQuery('title'))
        const equalTitles = byTitle.filter((item) => normalizeText(item.title) === normalizedTitle)
        expect(equalTitles[0].createdAt > equalTitles[1].createdAt).toBe(true)
        expectIdsSorted(equalTitles.filter((item) => item.createdAt === middleCreatedAt))
      }),
      { numRuns: 125, seed: 13_050_013 },
    )
  })
})
