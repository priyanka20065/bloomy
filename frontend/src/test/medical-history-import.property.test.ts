// Feature: phase-8-medical-care, Property 9: Medical History import is normalized, idempotent, and non-destructive
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  HISTORY_IMPORT_CLIENT_ID_LIMIT,
  HISTORY_KINDS,
  HISTORY_LIMITS,
  HISTORY_SOURCES,
  HISTORY_STATUSES,
  historyImportResponseMatches,
  planHistoryImport,
  resolveHistoryImportResponse,
  type HistoryImportCandidate,
  type HistoryImportKind,
  type HistoryImportProfile,
  type MedicalHistoryData,
  type MedicalHistoryRecord,
} from '../lib/medicalHistory'

const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
const BASE_TITLES = [
  'asthma',
  'eczema',
  'migraine',
  'peanut allergy',
  'pollen allergy',
  'type 2 diabetes',
] as const
const WHITESPACE = [' ', '  ', '\t', '\n', ' \t '] as const
const WRAPPERS = ['', ' ', '  ', '\t', '\n'] as const
const IMPORT_KINDS = ['condition', 'allergy'] as const
const COLLISION_MODES = [
  'wrong_type',
  'wrong_kind',
  'wrong_title',
  'missing_data',
  'non_text_title',
] as const

type ProfileField = 'conditions' | 'allergies'
type ExpectedBucket = 'created' | 'matched' | 'skipped' | 'invalid'
type CollisionMode = (typeof COLLISION_MODES)[number]

interface ExpectedEntry {
  coordinate: string
  profileField: ProfileField
  sourceIndex: number
  kind: HistoryImportKind
  bucket: ExpectedBucket
  title?: string
  normalizedTitle?: string
  recordId?: string
  invalidReason?: 'not_text' | 'blank' | 'too_long'
}

const wordArb = fc.array(fc.constantFrom(...LETTERS), {
  minLength: 1,
  maxLength: 12,
}).map((characters) => characters.join(''))

const randomBaseTitleArb = fc.array(wordArb, {
  minLength: 1,
  maxLength: 3,
}).map((words) => words.join(' '))

const baseTitleArb = fc.oneof(
  fc.constantFrom(...BASE_TITLES),
  randomBaseTitleArb,
)

const mixedCase = (value: string): string => [...value]
  .map((character, index) => index % 2 === 0 ? character.toUpperCase() : character)
  .join('')

const styledTitleFor = (baseTitle: string): fc.Arbitrary<string> => fc.record({
  caseStyle: fc.constantFrom('lower', 'upper', 'mixed'),
  separator: fc.constantFrom(...WHITESPACE),
  leading: fc.constantFrom(...WRAPPERS),
  trailing: fc.constantFrom(...WRAPPERS),
}).map(({ caseStyle, separator, leading, trailing }) => {
  const words = baseTitle.split(' ')
  const casedWords = words.map((word) => {
    if (caseStyle === 'upper') return word.toUpperCase()
    if (caseStyle === 'mixed') return mixedCase(word)
    return word
  })
  return `${leading}${casedWords.join(separator)}${trailing}`
})

const validProfileTitleArb = baseTitleArb.chain(styledTitleFor)
const blankTitleArb = fc.array(fc.constantFrom(' ', '\t', '\n', '\r'), {
  minLength: 0,
  maxLength: 10,
}).map((characters) => characters.join(''))
const tooLongTitleArb = fc.integer({
  min: HISTORY_LIMITS.title + 1,
  max: HISTORY_LIMITS.title + 30,
}).map((length) => ` ${'x'.repeat(length)} `)

const nonTextProfileValueArb = fc.oneof(
  fc.constant(null),
  fc.boolean(),
  fc.integer({ min: -100, max: 100 }),
  fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 4 }),
  fc.record({ value: fc.string({ maxLength: 12 }) }),
) as fc.Arbitrary<unknown>

const profileValueArb = fc.oneof(
  validProfileTitleArb,
  validProfileTitleArb,
  validProfileTitleArb,
  blankTitleArb,
  tooLongTitleArb,
  nonTextProfileValueArb,
) as fc.Arbitrary<unknown>

const profileArb: fc.Arbitrary<HistoryImportProfile> = fc.record({
  conditions: fc.array(profileValueArb, { maxLength: 24 }),
  allergies: fc.array(profileValueArb, { maxLength: 24 }),
})

const instantArb = fc.integer({ min: 0, max: 2_000_000_000 })
  .map((seconds) => new Date(seconds * 1_000).toISOString())

const existingRecordArb: fc.Arbitrary<MedicalHistoryRecord> = fc.record({
  id: fc.uuid(),
  kind: fc.constantFrom(...HISTORY_KINDS),
  title: validProfileTitleArb,
  status: fc.constantFrom(...HISTORY_STATUSES),
  archived: fc.boolean(),
  source: fc.constantFrom(...HISTORY_SOURCES),
  clientId: fc.option(fc.uuid(), { nil: null }),
  createdAt: instantArb,
  updatedAt: instantArb,
}).map((generated) => ({
  ...generated,
  title: generated.title.trim(),
  date: null,
  ...(generated.kind === 'allergy' ? { severity: 'unknown' as const } : {}),
}))

const existingRecordsArb = fc.uniqueArray(existingRecordArb, {
  maxLength: 30,
  selector: (record) => record.id,
})

const planningCaseArb = fc.record({
  profile: profileArb,
  existing: existingRecordsArb,
})

const oracleNormalize = (value: string): string =>
  value.trim().replace(/\s+/g, ' ').toLowerCase()

const oracleFnv1a32 = (value: string): string => {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(value)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

const keyFor = (kind: HistoryImportKind, normalizedTitle: string): string =>
  `${kind}\0${normalizedTitle}`

const coordinateFor = (profileField: ProfileField, sourceIndex: number): string =>
  `${profileField}:${sourceIndex}`

const expectedData = (
  kind: HistoryImportKind,
  title: string,
): MedicalHistoryData => kind === 'allergy'
  ? {
      kind,
      title,
      status: 'unknown',
      archived: false,
      source: 'profile_import',
      severity: 'unknown',
    }
  : {
      kind,
      title,
      status: 'unknown',
      archived: false,
      source: 'profile_import',
    }

const expectedPrimaryClientId = (
  kind: HistoryImportKind,
  normalizedTitle: string,
): string => `care-hi:${kind}:${oracleFnv1a32(normalizedTitle)}`

const expectedRetryClientId = (primary: string, canonicalInput: string): string =>
  `${primary}:${oracleFnv1a32(`retry\0${canonicalInput}`)}`

const isImportKind = (kind: string): kind is HistoryImportKind =>
  kind === 'condition' || kind === 'allergy'

const expectedPartition = (
  profile: HistoryImportProfile,
  existing: readonly MedicalHistoryRecord[],
): ExpectedEntry[] => {
  const existingByKey = new Map<string, MedicalHistoryRecord>()
  for (const record of existing) {
    if (!isImportKind(record.kind)) continue
    const normalizedTitle = oracleNormalize(record.title)
    if (normalizedTitle === '') continue
    const key = keyFor(record.kind, normalizedTitle)
    if (!existingByKey.has(key)) existingByKey.set(key, record)
  }

  const expected: ExpectedEntry[] = []
  const seen = new Set<string>()
  const groups = [
    { profileField: 'conditions', kind: 'condition', values: profile.conditions },
    { profileField: 'allergies', kind: 'allergy', values: profile.allergies },
  ] as const

  for (const { profileField, kind, values } of groups) {
    if (!Array.isArray(values)) continue
    for (let sourceIndex = 0; sourceIndex < values.length; sourceIndex += 1) {
      const value: unknown = values[sourceIndex]
      const base = {
        coordinate: coordinateFor(profileField, sourceIndex),
        profileField,
        sourceIndex,
        kind,
      }
      if (typeof value !== 'string') {
        expected.push({ ...base, bucket: 'invalid', invalidReason: 'not_text' })
        continue
      }

      const title = value.trim()
      if (title === '') {
        expected.push({ ...base, bucket: 'invalid', invalidReason: 'blank' })
        continue
      }
      if (title.length > HISTORY_LIMITS.title) {
        expected.push({ ...base, bucket: 'invalid', invalidReason: 'too_long' })
        continue
      }

      const normalizedTitle = oracleNormalize(title)
      const importKey = keyFor(kind, normalizedTitle)
      if (seen.has(importKey)) {
        expected.push({
          ...base,
          bucket: 'skipped',
          title,
          normalizedTitle,
        })
        continue
      }
      seen.add(importKey)

      const existingRecord = existingByKey.get(importKey)
      if (existingRecord !== undefined) {
        expected.push({
          ...base,
          bucket: 'matched',
          title,
          normalizedTitle,
          recordId: existingRecord.id,
        })
      } else {
        expected.push({
          ...base,
          bucket: 'created',
          title,
          normalizedTitle,
        })
      }
    }
  }
  return expected
}

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

const sourceCoordinate = (entry: {
  profileField: ProfileField
  sourceIndex: number
}): string => coordinateFor(entry.profileField, entry.sourceIndex)

const candidateAsRecord = (
  candidate: HistoryImportCandidate,
  index: number,
): MedicalHistoryRecord => ({
  ...candidate.data,
  id: `persisted-${index}-${candidate.clientId}`,
  date: null,
  clientId: candidate.clientId,
  createdAt: '2026-03-12T10:00:00.000Z',
  updatedAt: '2026-03-12T10:00:00.000Z',
  archived: index % 2 === 0,
})

const assertExactCandidate = (
  candidate: HistoryImportCandidate,
  expected: ExpectedEntry,
): void => {
  if (expected.title === undefined || expected.normalizedTitle === undefined) {
    throw new Error('Created oracle entry must include title and normalizedTitle')
  }
  const data = expectedData(expected.kind, expected.title)
  const canonicalInput = JSON.stringify({
    type: 'medical_history',
    date: null,
    data,
  })
  const primary = expectedPrimaryClientId(expected.kind, expected.normalizedTitle)
  const retry = expectedRetryClientId(primary, canonicalInput)

  expect(candidate).toMatchObject({
    profileField: expected.profileField,
    sourceIndex: expected.sourceIndex,
    kind: expected.kind,
    title: expected.title,
    normalizedTitle: expected.normalizedTitle,
    date: null,
    data,
    canonicalInput,
    clientId: primary,
    retryClientId: retry,
  })
  expect(candidate.data).toStrictEqual(data)
  expect(candidate.clientId.length).toBeLessThanOrEqual(HISTORY_IMPORT_CLIENT_ID_LIMIT)
  expect(candidate.retryClientId.length).toBeLessThanOrEqual(HISTORY_IMPORT_CLIENT_ID_LIMIT)
  expect(candidate.clientId).toMatch(/^care-hi:(?:condition|allergy):[0-9a-f]{8}$/)
  expect(candidate.retryClientId).toMatch(
    /^care-hi:(?:condition|allergy):[0-9a-f]{8}:[0-9a-f]{8}$/,
  )
}

const bucketCoordinates = (
  entries: readonly { profileField: ProfileField; sourceIndex: number }[],
): string[] => entries.map(sourceCoordinate)

const sorted = (values: readonly string[]): string[] => [...values].sort()

const importRecord = (
  id: string,
  kind: HistoryImportKind,
  title: string,
  archived: boolean,
): MedicalHistoryRecord => ({
  id,
  kind,
  title: title.trim(),
  status: 'unknown',
  archived,
  source: 'user_entered',
  ...(kind === 'allergy' ? { severity: 'unknown' as const } : {}),
  date: null,
  clientId: null,
  createdAt: '2026-03-12T10:00:00.000Z',
  updatedAt: '2026-03-12T10:00:00.000Z',
})

const perKindDuplicateCaseArb = baseTitleArb.chain((baseTitle) => fc.record({
  conditionFirst: styledTitleFor(baseTitle),
  conditionDuplicate: styledTitleFor(baseTitle),
  allergyFirst: styledTitleFor(baseTitle),
  allergyDuplicate: styledTitleFor(baseTitle),
  ids: fc.uniqueArray(fc.uuid(), { minLength: 2, maxLength: 2 }),
  archivedKind: fc.constantFrom(...IMPORT_KINDS),
}))

interface CollisionCase {
  candidate: HistoryImportCandidate
  mode: CollisionMode
}

const collisionCaseArb: fc.Arbitrary<CollisionCase> = fc.tuple(
  fc.constantFrom(...IMPORT_KINDS),
  validProfileTitleArb,
  fc.constantFrom(...COLLISION_MODES),
).map(([kind, title, mode]) => {
  const profile: HistoryImportProfile = kind === 'condition'
    ? { conditions: [title], allergies: [] }
    : { conditions: [], allergies: [title] }
  const candidate = planHistoryImport(profile, []).created[0]
  if (candidate === undefined) throw new Error('Valid generated title must create a candidate')
  return { candidate, mode }
})

const collisionResponse = (
  candidate: HistoryImportCandidate,
  mode: CollisionMode,
): unknown => {
  if (mode === 'wrong_type') {
    return { type: 'medicine', data: { kind: candidate.kind, title: candidate.title } }
  }
  if (mode === 'wrong_kind') {
    const kind = candidate.kind === 'condition' ? 'allergy' : 'condition'
    return { type: 'medical_history', data: { kind, title: candidate.title } }
  }
  if (mode === 'wrong_title') {
    return {
      type: 'medical_history',
      data: { kind: candidate.kind, title: `${candidate.title} unrelated` },
    }
  }
  if (mode === 'non_text_title') {
    return { type: 'medical_history', data: { kind: candidate.kind, title: 42 } }
  }
  return { type: 'medical_history' }
}

// **Validates: Requirements 8.11, 8.12, 8.13, 8.14, 8.15, 8.16, 8.17, 18.6**
describe('Property 9: Medical History import is normalized, idempotent, and non-destructive', () => {
  it('maps and partitions every profile entry by normalized title without mutating inputs', () => {
    fc.assert(
      fc.property(planningCaseArb, ({ profile, existing }) => {
        const profileBefore = cloneJson(profile)
        const existingBefore = cloneJson(existing)
        const conditionsReference = profile.conditions
        const allergiesReference = profile.allergies
        const existingReferences = [...existing]
        const expected = expectedPartition(profile, existing)

        const plan = planHistoryImport(profile, existing)
        const expectedCreated = expected.filter((entry) => entry.bucket === 'created')
        const expectedMatched = expected.filter((entry) => entry.bucket === 'matched')
        const expectedSkipped = expected.filter((entry) => entry.bucket === 'skipped')
        const expectedInvalid = expected.filter((entry) => entry.bucket === 'invalid')

        expect(plan.report).toStrictEqual({
          created: expectedCreated.length,
          matched: expectedMatched.length,
          skipped: expectedSkipped.length,
          invalid: expectedInvalid.length,
        })
        expect(plan.report).toStrictEqual({
          created: plan.created.length,
          matched: plan.matched.length,
          skipped: plan.skipped.length,
          invalid: plan.invalid.length,
        })

        expect(bucketCoordinates(plan.created)).toEqual(
          expectedCreated.map((entry) => entry.coordinate),
        )
        expect(bucketCoordinates(plan.matched)).toEqual(
          expectedMatched.map((entry) => entry.coordinate),
        )
        expect(bucketCoordinates(plan.skipped)).toEqual(
          expectedSkipped.map((entry) => entry.coordinate),
        )
        expect(bucketCoordinates(plan.invalid)).toEqual(
          expectedInvalid.map((entry) => entry.coordinate),
        )

        const allCoordinates = [
          ...bucketCoordinates(plan.created),
          ...bucketCoordinates(plan.matched),
          ...bucketCoordinates(plan.skipped),
          ...bucketCoordinates(plan.invalid),
        ]
        const sourceCount = (profile.conditions?.length ?? 0) + (profile.allergies?.length ?? 0)
        expect(allCoordinates).toHaveLength(sourceCount)
        expect(new Set(allCoordinates).size).toBe(sourceCount)
        expect(sorted(allCoordinates)).toEqual(sorted(expected.map((entry) => entry.coordinate)))

        plan.created.forEach((candidate, index) => {
          assertExactCandidate(candidate, expectedCreated[index])
        })
        plan.matched.forEach((match, index) => {
          const oracle = expectedMatched[index]
          expect(match).toStrictEqual({
            profileField: oracle.profileField,
            sourceIndex: oracle.sourceIndex,
            kind: oracle.kind,
            title: oracle.title,
            normalizedTitle: oracle.normalizedTitle,
            recordId: oracle.recordId,
            reason: 'existing_record',
          })
        })
        plan.skipped.forEach((skipped, index) => {
          const oracle = expectedSkipped[index]
          expect(skipped).toStrictEqual({
            profileField: oracle.profileField,
            sourceIndex: oracle.sourceIndex,
            kind: oracle.kind,
            title: oracle.title,
            normalizedTitle: oracle.normalizedTitle,
            reason: 'duplicate_profile_entry',
          })
        })
        plan.invalid.forEach((invalid, index) => {
          const oracle = expectedInvalid[index]
          const values = oracle.profileField === 'conditions'
            ? profile.conditions
            : profile.allergies
          expect(invalid).toMatchObject({
            profileField: oracle.profileField,
            sourceIndex: oracle.sourceIndex,
            kind: oracle.kind,
            value: values?.[oracle.sourceIndex],
            reason: oracle.invalidReason,
          })
          expect(invalid.message).toMatch(
            new RegExp(`^${oracle.profileField}\\[${oracle.sourceIndex}\\]`),
          )
        })

        const repeated = planHistoryImport(profile, existing)
        expect(repeated).toStrictEqual(plan)
        expect(repeated.created.map((candidate) => candidate.clientId)).toEqual(
          plan.created.map((candidate) => candidate.clientId),
        )
        expect(repeated.created.map((candidate) => candidate.retryClientId)).toEqual(
          plan.created.map((candidate) => candidate.retryClientId),
        )

        const persisted = plan.created.map(candidateAsRecord)
        const afterPersistence = planHistoryImport(profile, [...existing, ...persisted])
        expect(afterPersistence.created).toEqual([])
        expect(afterPersistence.report).toStrictEqual({
          created: 0,
          matched: plan.matched.length + plan.created.length,
          skipped: plan.skipped.length,
          invalid: plan.invalid.length,
        })
        expect(bucketCoordinates(afterPersistence.skipped)).toEqual(
          bucketCoordinates(plan.skipped),
        )
        expect(bucketCoordinates(afterPersistence.invalid)).toEqual(
          bucketCoordinates(plan.invalid),
        )
        expect(new Set(afterPersistence.matched.map((match) =>
          keyFor(match.kind, match.normalizedTitle))).size).toBe(afterPersistence.matched.length)

        expect(profile).toStrictEqual(profileBefore)
        expect(existing).toStrictEqual(existingBefore)
        expect(profile.conditions).toBe(conditionsReference)
        expect(profile.allergies).toBe(allergiesReference)
        existing.forEach((record, index) => expect(record).toBe(existingReferences[index]))
      }),
      { numRuns: 200, seed: 18_080_009 },
    )
  })

  it('deduplicates within each kind while matching both active and archived records', () => {
    fc.assert(
      fc.property(perKindDuplicateCaseArb, (generated) => {
        const conditionArchived = generated.archivedKind === 'condition'
        const existing = [
          importRecord(
            generated.ids[0],
            'condition',
            generated.conditionFirst,
            conditionArchived,
          ),
          importRecord(
            generated.ids[1],
            'allergy',
            generated.allergyFirst,
            !conditionArchived,
          ),
        ]
        const profile: HistoryImportProfile = {
          conditions: [generated.conditionFirst, generated.conditionDuplicate],
          allergies: [generated.allergyFirst, generated.allergyDuplicate],
        }
        const profileBefore = cloneJson(profile)
        const existingBefore = cloneJson(existing)

        const plan = planHistoryImport(profile, existing)
        const normalizedTitle = oracleNormalize(generated.conditionFirst)

        expect(plan.report).toStrictEqual({ created: 0, matched: 2, skipped: 2, invalid: 0 })
        expect(plan.matched.map((match) => ({
          kind: match.kind,
          normalizedTitle: match.normalizedTitle,
          recordId: match.recordId,
        }))).toStrictEqual([
          {
            kind: 'condition',
            normalizedTitle,
            recordId: generated.ids[0],
          },
          {
            kind: 'allergy',
            normalizedTitle,
            recordId: generated.ids[1],
          },
        ])
        expect(plan.skipped.map((entry) => ({
          kind: entry.kind,
          normalizedTitle: entry.normalizedTitle,
          reason: entry.reason,
        }))).toStrictEqual([
          {
            kind: 'condition',
            normalizedTitle,
            reason: 'duplicate_profile_entry',
          },
          {
            kind: 'allergy',
            normalizedTitle,
            reason: 'duplicate_profile_entry',
          },
        ])
        expect(existing.some((record) => record.archived)).toBe(true)
        expect(existing.some((record) => !record.archived)).toBe(true)
        expect(profile).toStrictEqual(profileBefore)
        expect(existing).toStrictEqual(existingBefore)
      }),
      { numRuns: 125, seed: 18_080_010 },
    )
  })

  it('accepts only matching responses and makes one bounded deterministic collision retry', () => {
    fc.assert(
      fc.property(collisionCaseArb, ({ candidate, mode }) => {
        const candidateBefore = cloneJson(candidate)
        const mismatchedResponse = collisionResponse(candidate, mode)
        const responseBefore = cloneJson(mismatchedResponse)

        expect(historyImportResponseMatches(candidate, mismatchedResponse)).toBe(false)
        expect(resolveHistoryImportResponse(candidate, mismatchedResponse, 'primary'))
          .toStrictEqual({
            outcome: 'retry',
            clientId: candidate.retryClientId,
          })
        expect(resolveHistoryImportResponse(candidate, mismatchedResponse, 'retry'))
          .toStrictEqual({ outcome: 'skipped', reason: 'collision' })
        expect(candidate.retryClientId).toBe(
          expectedRetryClientId(candidate.clientId, candidate.canonicalInput),
        )
        expect(candidate.retryClientId.length)
          .toBeLessThanOrEqual(HISTORY_IMPORT_CLIENT_ID_LIMIT)

        const matchingResponse = {
          type: 'medical_history',
          data: {
            kind: candidate.kind,
            title: ` \t${candidate.normalizedTitle.toUpperCase().replace(/ /g, '\n  ')} `,
          },
        }
        expect(historyImportResponseMatches(candidate, matchingResponse)).toBe(true)
        const primaryMatch = resolveHistoryImportResponse(candidate, matchingResponse, 'primary')
        const retryMatch = resolveHistoryImportResponse(candidate, matchingResponse, 'retry')
        expect(primaryMatch).toStrictEqual({ outcome: 'matched', record: matchingResponse })
        expect(retryMatch).toStrictEqual({ outcome: 'matched', record: matchingResponse })
        if (primaryMatch.outcome === 'matched') expect(primaryMatch.record).toBe(matchingResponse)
        if (retryMatch.outcome === 'matched') expect(retryMatch.record).toBe(matchingResponse)

        expect(candidate).toStrictEqual(candidateBefore)
        expect(mismatchedResponse).toStrictEqual(responseBefore)
      }),
      { numRuns: 150, seed: 18_080_011 },
    )
  })
})