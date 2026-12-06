// Feature: phase-8-medical-care, Property 5: Medicine imports are normalized, idempotent, collision-safe, and non-destructive
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  MEDICINE_IMPORT_CLIENT_ID_LIMIT,
  MEDICINE_LIMITS,
  configureMedicineImport,
  medicineImportResponseMatches,
  partitionMedicineImport,
  resolveMedicineImportResponse,
  type ConfiguredMedicineImport,
  type HHMM,
  type ISODate,
  type Medicine,
  type MedicineData,
  type MedicineImportCandidate,
  type MedicineImportConfiguration,
} from '../lib/medicines'

const TIMESTAMP = '2026-03-12T10:00:00.000Z'
const DAY_MS = 24 * 60 * 60 * 1_000
const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
const BASE_NAMES = [
  'fish oil',
  'vitamin d',
  'magnesium',
  'vitamín c',
  'evening primrose',
  '魚油',
] as const
const WHITESPACE = [' ', '  ', '\t', '\n', ' \t '] as const
const WRAPPERS = ['', ' ', '  ', '\t', '\n'] as const
const COLLISION_MODES = [
  'wrong_type',
  'wrong_name',
  'missing_data',
  'non_text_name',
  'non_record',
] as const

type ExpectedBucket = 'candidate' | 'matched' | 'skipped' | 'invalid'
type CollisionMode = (typeof COLLISION_MODES)[number]

interface ExpectedEntry {
  sourceIndex: number
  bucket: ExpectedBucket
  name?: string
  normalizedName?: string
  recordId?: string
  invalidReason?: 'not_text' | 'blank' | 'too_long'
}

interface PlanningCase {
  profileNames: unknown[]
  existing: Medicine[]
  activeRecordId: string
  archivedRecordId: string
}

interface DateWindow {
  startDate: ISODate | null
  endDate?: ISODate
}

interface ConfigurationCase {
  source: string[]
  configuration: MedicineImportConfiguration
}

interface CommonConfiguration {
  kind: Medicine['kind']
  status: Medicine['status']
  window: DateWindow
  weekdays: number[] | undefined
  prescribingClinician: string | undefined
  reason: string | undefined
  note: string | undefined
}

const oracleNormalize = (value: string): string =>
  value.trim().replace(/\s+/g, ' ').toLowerCase()

const oracleFnv1a32 = (value: string): string => {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(value)) {
    hash = Math.imul(hash ^ byte, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

const wordArb = fc.array(fc.constantFrom(...LETTERS), {
  minLength: 1,
  maxLength: 12,
}).map((characters) => characters.join(''))

const randomBaseNameArb = fc.array(wordArb, {
  minLength: 1,
  maxLength: 3,
}).map((words) => words.join(' '))

const baseNameArb = fc.oneof(
  fc.constantFrom(...BASE_NAMES),
  randomBaseNameArb,
)

const mixedCase = (value: string): string => [...value]
  .map((character, index) => index % 2 === 0 ? character.toUpperCase() : character)
  .join('')

const styledNameFor = (baseName: string): fc.Arbitrary<string> => fc.record({
  caseStyle: fc.constantFrom('lower', 'upper', 'mixed'),
  separator: fc.constantFrom(...WHITESPACE),
  leading: fc.constantFrom(...WRAPPERS),
  trailing: fc.constantFrom(...WRAPPERS),
}).map(({ caseStyle, separator, leading, trailing }) => {
  const words = baseName.split(' ')
  const casedWords = words.map((word) => {
    if (caseStyle === 'upper') return word.toUpperCase()
    if (caseStyle === 'mixed') return mixedCase(word)
    return word
  })
  return `${leading}${casedWords.join(separator)}${trailing}`
})

const validProfileNameArb = baseNameArb.chain(styledNameFor)
const blankProfileNameArb = fc.array(fc.constantFrom(' ', '\t', '\n', '\r'), {
  minLength: 0,
  maxLength: 12,
}).map((characters) => characters.join(''))
const tooLongProfileNameArb = fc.integer({
  min: MEDICINE_LIMITS.name + 1,
  max: MEDICINE_LIMITS.name + 30,
}).map((length) => ` ${'x'.repeat(length)} `)
const nonTextProfileValueArb = fc.oneof(
  fc.constant(null),
  fc.boolean(),
  fc.integer({ min: -100, max: 100 }),
  fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 5 }),
  fc.record({ value: fc.string({ maxLength: 12 }) }),
) as fc.Arbitrary<unknown>

const profileValueArb = fc.oneof(
  validProfileNameArb,
  validProfileNameArb,
  validProfileNameArb,
  blankProfileNameArb,
  tooLongProfileNameArb,
  nonTextProfileValueArb,
) as fc.Arbitrary<unknown>

const instantArb = fc.integer({ min: 0, max: 2_000_000_000 })
  .map((seconds) => new Date(seconds * 1_000).toISOString())

const hhmmArb: fc.Arbitrary<HHMM> = fc.integer({ min: 0, max: 1_439 })
  .map((minuteOfDay) => {
    const hours = Math.floor(minuteOfDay / 60).toString().padStart(2, '0')
    const minutes = (minuteOfDay % 60).toString().padStart(2, '0')
    return `${hours}:${minutes}` as HHMM
  })

const existingMedicineArb: fc.Arbitrary<Medicine> = fc.record({
  id: fc.uuid(),
  name: validProfileNameArb,
  kind: fc.constantFrom<Medicine['kind']>('medicine', 'supplement'),
  scheduleMode: fc.constantFrom<Medicine['scheduleMode']>('scheduled', 'as_needed'),
  status: fc.constantFrom<Medicine['status']>('active', 'archived'),
  time: hhmmArb,
  createdAt: instantArb,
  updatedAt: instantArb,
}).map((generated) => ({
  id: generated.id,
  name: generated.name.trim(),
  kind: generated.kind,
  scheduleMode: generated.scheduleMode,
  ...(generated.scheduleMode === 'scheduled' ? { times: [generated.time] } : {}),
  status: generated.status,
  date: null,
  clientId: null,
  createdAt: generated.createdAt,
  updatedAt: generated.updatedAt,
}))

const medicineRecord = (
  id: string,
  name: string,
  status: Medicine['status'],
  scheduleMode: Medicine['scheduleMode'],
): Medicine => ({
  id,
  name: name.trim(),
  kind: status === 'active' ? 'medicine' : 'supplement',
  scheduleMode,
  ...(scheduleMode === 'scheduled' ? { times: ['08:00' as HHMM] } : {}),
  status,
  date: null,
  clientId: null,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
})

const distinctBaseNamesArb = fc.uniqueArray(baseNameArb, {
  minLength: 2,
  maxLength: 2,
  selector: oracleNormalize,
})

const planningCaseArb: fc.Arbitrary<PlanningCase> = distinctBaseNamesArb
  .chain(([activeBaseName, archivedBaseName]) => fc.record({
    activeProfileName: styledNameFor(activeBaseName),
    activeDuplicateName: styledNameFor(activeBaseName),
    activeExistingName: styledNameFor(activeBaseName),
    archivedProfileName: styledNameFor(archivedBaseName),
    archivedDuplicateName: styledNameFor(archivedBaseName),
    archivedExistingName: styledNameFor(archivedBaseName),
    profileTail: fc.array(profileValueArb, { maxLength: 24 }),
    extraExisting: fc.uniqueArray(existingMedicineArb, {
      maxLength: 20,
      selector: (record) => record.id,
    }),
    ids: fc.uniqueArray(fc.uuid(), { minLength: 2, maxLength: 2 }),
  }).map((generated) => {
    const activeRecordId = `active-${generated.ids[0]}`
    const archivedRecordId = `archived-${generated.ids[1]}`
    return {
      profileNames: [
        generated.activeProfileName,
        generated.activeDuplicateName,
        generated.archivedProfileName,
        generated.archivedDuplicateName,
        ...generated.profileTail,
      ],
      existing: [
        medicineRecord(
          activeRecordId,
          generated.activeExistingName,
          'active',
          'scheduled',
        ),
        medicineRecord(
          archivedRecordId,
          generated.archivedExistingName,
          'archived',
          'as_needed',
        ),
        ...generated.extraExisting,
      ],
      activeRecordId,
      archivedRecordId,
    }
  }))

const expectedPartition = (
  profileNames: readonly unknown[],
  existing: readonly Medicine[],
): ExpectedEntry[] => {
  const existingByName = new Map<string, Medicine>()
  for (const record of existing) {
    const normalizedName = oracleNormalize(record.name)
    if (normalizedName !== '' && !existingByName.has(normalizedName)) {
      existingByName.set(normalizedName, record)
    }
  }

  const expected: ExpectedEntry[] = []
  const seen = new Set<string>()
  for (let sourceIndex = 0; sourceIndex < profileNames.length; sourceIndex += 1) {
    const value: unknown = profileNames[sourceIndex]
    if (typeof value !== 'string') {
      expected.push({ sourceIndex, bucket: 'invalid', invalidReason: 'not_text' })
      continue
    }

    const name = value.trim()
    if (name === '') {
      expected.push({ sourceIndex, bucket: 'invalid', invalidReason: 'blank' })
      continue
    }
    if (name.length > MEDICINE_LIMITS.name) {
      expected.push({ sourceIndex, bucket: 'invalid', invalidReason: 'too_long' })
      continue
    }

    const normalizedName = oracleNormalize(name)
    if (seen.has(normalizedName)) {
      expected.push({ sourceIndex, bucket: 'skipped', name, normalizedName })
      continue
    }
    seen.add(normalizedName)

    const existingRecord = existingByName.get(normalizedName)
    if (existingRecord !== undefined) {
      expected.push({
        sourceIndex,
        bucket: 'matched',
        name,
        normalizedName,
        recordId: existingRecord.id,
      })
    } else {
      expected.push({ sourceIndex, bucket: 'candidate', name, normalizedName })
    }
  }
  return expected
}

const isoDateFromDay = (day: number): ISODate =>
  new Date(Date.UTC(2020, 0, 1) + day * DAY_MS).toISOString().slice(0, 10) as ISODate

const dateWindowArb: fc.Arbitrary<DateWindow> = fc.record({
  anchorDay: fc.integer({ min: 0, max: 7_300 }),
  hasStart: fc.boolean(),
  hasEnd: fc.boolean(),
  duration: fc.integer({ min: 0, max: 730 }),
}).map(({ anchorDay, hasStart, hasEnd, duration }) => ({
  startDate: hasStart ? isoDateFromDay(anchorDay) : null,
  ...(hasEnd ? { endDate: isoDateFromDay(anchorDay + duration) } : {}),
}))

const optionalTrimmedTextArb = fc.option(
  fc.oneof(
    fc.constant('   '),
    fc.array(wordArb, { minLength: 1, maxLength: 3 })
      .map((words) => `  ${words.join(' ')}  `),
  ),
  { nil: undefined },
)

const optionalNoteArb = fc.option(
  fc.oneof(
    fc.constant(' \t '),
    fc.array(wordArb, { minLength: 1, maxLength: 4 })
      .map((words) => ` ${words.join('\n')} `),
  ),
  { nil: undefined },
)

const weekdaysArb = fc.option(
  fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 }),
  { nil: undefined },
)

const commonConfigurationArb: fc.Arbitrary<CommonConfiguration> = fc.record({
  kind: fc.constantFrom<Medicine['kind']>('medicine', 'supplement'),
  status: fc.constantFrom<Medicine['status']>('active', 'archived'),
  window: dateWindowArb,
  weekdays: weekdaysArb,
  prescribingClinician: optionalTrimmedTextArb,
  reason: optionalTrimmedTextArb,
  note: optionalNoteArb,
})

const configurationFrom = (
  generated: CommonConfiguration,
  scheduleMode: Medicine['scheduleMode'],
  times?: readonly HHMM[],
): MedicineImportConfiguration => ({
  kind: generated.kind,
  scheduleMode,
  ...(times === undefined ? {} : { times }),
  ...(generated.weekdays === undefined ? {} : { weekdays: generated.weekdays }),
  startDate: generated.window.startDate,
  ...(generated.window.endDate === undefined ? {} : { endDate: generated.window.endDate }),
  ...(generated.prescribingClinician === undefined
    ? {}
    : { prescribingClinician: generated.prescribingClinician }),
  ...(generated.reason === undefined ? {} : { reason: generated.reason }),
  ...(generated.note === undefined ? {} : { note: generated.note }),
  status: generated.status,
})

const scheduledConfigurationArb: fc.Arbitrary<MedicineImportConfiguration> = fc.record({
  common: commonConfigurationArb,
  times: fc.array(hhmmArb, { minLength: 1, maxLength: MEDICINE_LIMITS.times }),
}).map(({ common, times }) => configurationFrom(common, 'scheduled', times))

const asNeededConfigurationArb: fc.Arbitrary<MedicineImportConfiguration> =
  commonConfigurationArb.map((common) => configurationFrom(common, 'as_needed'))

const validConfigurationArb = fc.oneof(
  scheduledConfigurationArb,
  asNeededConfigurationArb,
)

const configurationCaseArb: fc.Arbitrary<ConfigurationCase> = fc.record({
  profileName: validProfileNameArb,
  configuration: validConfigurationArb,
}).map(({ profileName, configuration }) => ({
  source: [profileName],
  configuration,
}))

const expectedConfiguredData = (
  candidate: MedicineImportCandidate,
  configuration: MedicineImportConfiguration,
): MedicineData => {
  const data: MedicineData = {
    name: candidate.name,
    kind: configuration.kind,
    scheduleMode: configuration.scheduleMode,
    status: configuration.status,
  }
  if (configuration.scheduleMode === 'scheduled') {
    data.times = [...new Set(configuration.times ?? [])].sort()
  }
  if (configuration.weekdays !== undefined) {
    data.weekdays = [...new Set(configuration.weekdays)].sort((left, right) => left - right)
  }
  if (configuration.endDate !== undefined) data.endDate = configuration.endDate
  if (configuration.prescribingClinician !== undefined &&
      configuration.prescribingClinician.trim() !== '') {
    data.prescribingClinician = configuration.prescribingClinician.trim()
  }
  if (configuration.reason !== undefined && configuration.reason.trim() !== '') {
    data.reason = configuration.reason.trim()
  }
  if (configuration.note !== undefined && configuration.note.trim() !== '') {
    data.note = configuration.note
  }
  return data
}

const expectedCanonicalSetup = (
  data: MedicineData,
  date: string | null,
): string => {
  const setup: Record<string, unknown> = {
    kind: data.kind,
    scheduleMode: data.scheduleMode,
    status: data.status,
  }
  if (data.times !== undefined) setup.times = [...data.times]
  if (data.weekdays !== undefined) setup.weekdays = [...data.weekdays]
  if (data.endDate !== undefined) setup.endDate = data.endDate
  if (data.prescribingClinician !== undefined) {
    setup.prescribingClinician = data.prescribingClinician
  }
  if (data.reason !== undefined) setup.reason = data.reason
  if (data.note !== undefined) setup.note = data.note
  return JSON.stringify({ date, data: setup })
}

const expectedCanonicalInput = (data: MedicineData, date: string | null): string =>
  JSON.stringify({ type: 'medicine', date, data })

const assertConfiguredImport = (
  configured: ConfiguredMedicineImport,
  candidate: MedicineImportCandidate,
  configuration: MedicineImportConfiguration,
): void => {
  const data = expectedConfiguredData(candidate, configuration)
  const canonicalSetup = expectedCanonicalSetup(data, configuration.startDate)
  const canonicalInput = expectedCanonicalInput(data, configuration.startDate)
  const clientId = `care-mi:${oracleFnv1a32(candidate.normalizedName)}:${oracleFnv1a32(canonicalSetup)}`
  const retryClientId = `${clientId}:${oracleFnv1a32(`retry\0${canonicalInput}`)}`

  expect(configured).toStrictEqual({
    sourceIndex: candidate.sourceIndex,
    name: candidate.name,
    normalizedName: candidate.normalizedName,
    date: configuration.startDate,
    data,
    canonicalSetup,
    canonicalInput,
    clientId,
    retryClientId,
  })
  expect(Object.keys(configured.data).sort()).toEqual(Object.keys(data).sort())
  expect(configured.clientId).toMatch(/^care-mi:[0-9a-f]{8}:[0-9a-f]{8}$/)
  expect(configured.retryClientId).toMatch(
    /^care-mi:[0-9a-f]{8}:[0-9a-f]{8}:[0-9a-f]{8}$/,
  )
  expect(configured.clientId.length).toBeLessThanOrEqual(MEDICINE_IMPORT_CLIENT_ID_LIMIT)
  expect(configured.retryClientId.length).toBeLessThanOrEqual(
    MEDICINE_IMPORT_CLIENT_ID_LIMIT,
  )
}

const collisionResponse = (
  configured: ConfiguredMedicineImport,
  mode: CollisionMode,
): unknown => {
  if (mode === 'wrong_type') {
    return { type: 'medical_history', data: { name: configured.name } }
  }
  if (mode === 'wrong_name') {
    return { type: 'medicine', data: { name: `${configured.name} unrelated` } }
  }
  if (mode === 'missing_data') return { type: 'medicine' }
  if (mode === 'non_text_name') return { type: 'medicine', data: { name: 42 } }
  return null
}

const persistedCandidate = (
  candidate: MedicineImportCandidate,
  index: number,
): Medicine => medicineRecord(
  `persisted-${index}-${candidate.normalizedName}`,
  candidate.name,
  index % 2 === 0 ? 'active' : 'archived',
  index % 2 === 0 ? 'scheduled' : 'as_needed',
)

const sortedNumbers = (values: readonly number[]): number[] =>
  [...values].sort((left, right) => left - right)

const withoutConfigurationField = (
  configuration: MedicineImportConfiguration,
  field: keyof MedicineImportConfiguration,
): MedicineImportConfiguration => {
  const copy = { ...configuration } as Record<string, unknown>
  delete copy[field]
  return copy as unknown as MedicineImportConfiguration
}

// **Validates: Requirements 6.1, 6.2, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.13, 6.14, 18.6**
describe('Property 5: Medicine imports are normalized, idempotent, collision-safe, and non-destructive', () => {
  it('partitions every profile entry exactly once and suppresses active and archived matches', () => {
    fc.assert(
      fc.property(planningCaseArb, ({
        profileNames,
        existing,
        activeRecordId,
        archivedRecordId,
      }) => {
        const profileSnapshot = structuredClone(profileNames)
        const existingSnapshot = structuredClone(existing)
        const profileBytes = JSON.stringify(profileNames)
        const existingBytes = JSON.stringify(existing)
        const existingReferences = [...existing]
        const expected = expectedPartition(profileNames, existing)

        const plan = partitionMedicineImport(profileNames, existing)
        const expectedCandidates = expected.filter((entry) => entry.bucket === 'candidate')
        const expectedMatched = expected.filter((entry) => entry.bucket === 'matched')
        const expectedSkipped = expected.filter((entry) => entry.bucket === 'skipped')
        const expectedInvalid = expected.filter((entry) => entry.bucket === 'invalid')

        expect(plan.report).toStrictEqual({
          candidates: expectedCandidates.length,
          matched: expectedMatched.length,
          skipped: expectedSkipped.length,
          invalid: expectedInvalid.length,
        })
        expect(plan.report).toStrictEqual({
          candidates: plan.candidates.length,
          matched: plan.matched.length,
          skipped: plan.skipped.length,
          invalid: plan.invalid.length,
        })

        expect(plan.candidates).toStrictEqual(expectedCandidates.map((entry) => ({
          sourceIndex: entry.sourceIndex,
          name: entry.name,
          normalizedName: entry.normalizedName,
        })))
        expect(plan.matched).toStrictEqual(expectedMatched.map((entry) => ({
          sourceIndex: entry.sourceIndex,
          name: entry.name,
          normalizedName: entry.normalizedName,
          recordId: entry.recordId,
          reason: 'existing_record',
        })))
        expect(plan.skipped).toStrictEqual(expectedSkipped.map((entry) => ({
          sourceIndex: entry.sourceIndex,
          name: entry.name,
          normalizedName: entry.normalizedName,
          reason: 'duplicate_profile_entry',
        })))
        plan.invalid.forEach((entry, index) => {
          const oracle = expectedInvalid[index]
          expect(entry).toMatchObject({
            sourceIndex: oracle.sourceIndex,
            value: profileNames[oracle.sourceIndex],
            reason: oracle.invalidReason,
          })
          expect(entry.message).toMatch(new RegExp(`^medicines\\[${oracle.sourceIndex}\\]`))
        })

        const allSourceIndices = [
          ...plan.candidates,
          ...plan.matched,
          ...plan.skipped,
          ...plan.invalid,
        ].map((entry) => entry.sourceIndex)
        expect(allSourceIndices).toHaveLength(profileNames.length)
        expect(new Set(allSourceIndices).size).toBe(profileNames.length)
        expect(sortedNumbers(allSourceIndices)).toEqual(
          profileNames.map((_, sourceIndex) => sourceIndex),
        )

        const distinctFirstEntries = [...plan.candidates, ...plan.matched]
        expect(new Set(distinctFirstEntries.map((entry) => entry.normalizedName)).size)
          .toBe(distinctFirstEntries.length)
        expect(plan.matched.some((entry) => entry.recordId === activeRecordId)).toBe(true)
        expect(plan.matched.some((entry) => entry.recordId === archivedRecordId)).toBe(true)
        expect(existing.some((record) => record.status === 'active')).toBe(true)
        expect(existing.some((record) => record.status === 'archived')).toBe(true)

        const repeated = partitionMedicineImport(profileNames, existing)
        expect(repeated).toStrictEqual(plan)

        const persisted = plan.candidates.map(persistedCandidate)
        const afterPersistence = partitionMedicineImport(
          profileNames,
          [...existing, ...persisted],
        )
        expect(afterPersistence.candidates).toEqual([])
        expect(afterPersistence.report).toStrictEqual({
          candidates: 0,
          matched: plan.matched.length + plan.candidates.length,
          skipped: plan.skipped.length,
          invalid: plan.invalid.length,
        })
        expect(sortedNumbers(afterPersistence.matched.map((entry) => entry.sourceIndex)))
          .toEqual(sortedNumbers(distinctFirstEntries.map((entry) => entry.sourceIndex)))
        expect(afterPersistence.skipped).toStrictEqual(plan.skipped)
        expect(afterPersistence.invalid).toStrictEqual(plan.invalid)

        expect(profileNames).toStrictEqual(profileSnapshot)
        expect(existing).toStrictEqual(existingSnapshot)
        expect(JSON.stringify(profileNames)).toBe(profileBytes)
        expect(JSON.stringify(existing)).toBe(existingBytes)
        existing.forEach((record, index) => expect(record).toBe(existingReferences[index]))
      }),
      { numRuns: 200, seed: 6_140_005 },
    )
  })

  it('uses only explicit configuration and emits canonical stable bounded primary and retry ids', () => {
    fc.assert(
      fc.property(configurationCaseArb, ({ source, configuration }) => {
        const sourceSnapshot = structuredClone(source)
        const configurationSnapshot = structuredClone(configuration)
        const sourceBytes = JSON.stringify(source)
        const configurationBytes = JSON.stringify(configuration)
        const timesReference = configuration.times
        const weekdaysReference = configuration.weekdays
        const candidate = partitionMedicineImport(source, []).candidates[0]
        if (candidate === undefined) throw new Error('Valid generated source must be a candidate')
        expect(candidate).not.toHaveProperty('kind')
        expect(candidate).not.toHaveProperty('scheduleMode')
        expect(candidate).not.toHaveProperty('times')
        expect(candidate).not.toHaveProperty('weekdays')

        expect(configureMedicineImport(
          candidate,
          withoutConfigurationField(configuration, 'kind'),
        )).toEqual({ error: 'kind must be medicine or supplement' })
        expect(configureMedicineImport(
          candidate,
          withoutConfigurationField(configuration, 'scheduleMode'),
        )).toEqual({ error: 'scheduleMode must be scheduled or as_needed' })
        expect(configureMedicineImport(
          candidate,
          withoutConfigurationField(configuration, 'status'),
        )).toEqual({ error: 'status must be active or archived' })
        expect(configureMedicineImport(
          candidate,
          withoutConfigurationField(configuration, 'startDate'),
        )).toEqual({ error: 'date must be a valid ISO date (YYYY-MM-DD)' })
        if (configuration.scheduleMode === 'scheduled') {
          expect(configureMedicineImport(
            candidate,
            withoutConfigurationField(configuration, 'times'),
          )).toEqual({ error: 'times must be a list of 1 to 12 HH:mm values' })
        }

        const first = configureMedicineImport(candidate, configuration)
        if ('error' in first) throw new Error(first.error)
        assertConfiguredImport(first.data, candidate, configuration)

        const repeated = configureMedicineImport(candidate, configuration)
        expect(repeated).toStrictEqual(first)

        const equivalentConfiguration: MedicineImportConfiguration = {
          ...configuration,
          ...(configuration.times === undefined
            ? {}
            : { times: [...configuration.times].reverse() }),
          ...(configuration.weekdays === undefined
            ? {}
            : { weekdays: [...configuration.weekdays].reverse() }),
        }
        const equivalent = configureMedicineImport(candidate, equivalentConfiguration)
        expect(equivalent).toStrictEqual(first)

        expect(source).toStrictEqual(sourceSnapshot)
        expect(configuration).toStrictEqual(configurationSnapshot)
        expect(JSON.stringify(source)).toBe(sourceBytes)
        expect(JSON.stringify(configuration)).toBe(configurationBytes)
        expect(configuration.times).toBe(timesReference)
        expect(configuration.weekdays).toBe(weekdaysReference)
      }),
      { numRuns: 200, seed: 6_140_006 },
    )
  })

  it('accepts matching normalized responses but retries a collision once and never overwrites it', () => {
    fc.assert(
      fc.property(
        configurationCaseArb,
        fc.constantFrom(...COLLISION_MODES),
        ({ source, configuration }, mode) => {
          const sourceSnapshot = structuredClone(source)
          const configurationSnapshot = structuredClone(configuration)
          const sourceBytes = JSON.stringify(source)
          const configurationBytes = JSON.stringify(configuration)
          const candidate = partitionMedicineImport(source, []).candidates[0]
          if (candidate === undefined) throw new Error('Valid generated source must be a candidate')
          const built = configureMedicineImport(candidate, configuration)
          if ('error' in built) throw new Error(built.error)

          const configuredSnapshot = structuredClone(built.data)
          const collision = collisionResponse(built.data, mode)
          const collisionSnapshot = structuredClone(collision)
          const collisionBytes = JSON.stringify(collision)

          expect(medicineImportResponseMatches(built.data, collision)).toBe(false)
          const primaryResolution = resolveMedicineImportResponse(
            built.data,
            collision,
            'primary',
          )
          const retryResolution = resolveMedicineImportResponse(
            built.data,
            collision,
            'retry',
          )
          expect(primaryResolution).toStrictEqual({
            outcome: 'retry',
            clientId: built.data.retryClientId,
          })
          expect(retryResolution).toStrictEqual({
            outcome: 'skipped',
            reason: 'collision',
          })
          expect(Object.keys(primaryResolution).sort()).toEqual(['clientId', 'outcome'])
          expect(Object.keys(retryResolution).sort()).toEqual(['outcome', 'reason'])
          expect(primaryResolution).not.toHaveProperty('record')
          expect(retryResolution).not.toHaveProperty('record')
          expect(primaryResolution).not.toHaveProperty('data')
          expect(retryResolution).not.toHaveProperty('data')

          const matchingResponse = {
            type: 'medicine',
            data: {
              name: ` \t${built.data.normalizedName.replace(/ /g, '\n  ')} `,
            },
          }
          expect(medicineImportResponseMatches(built.data, matchingResponse)).toBe(true)
          const primaryMatch = resolveMedicineImportResponse(
            built.data,
            matchingResponse,
            'primary',
          )
          const retryMatch = resolveMedicineImportResponse(
            built.data,
            matchingResponse,
            'retry',
          )
          expect(primaryMatch).toStrictEqual({ outcome: 'matched', record: matchingResponse })
          expect(retryMatch).toStrictEqual({ outcome: 'matched', record: matchingResponse })
          if (primaryMatch.outcome === 'matched') expect(primaryMatch.record).toBe(matchingResponse)
          if (retryMatch.outcome === 'matched') expect(retryMatch.record).toBe(matchingResponse)

          expect(source).toStrictEqual(sourceSnapshot)
          expect(configuration).toStrictEqual(configurationSnapshot)
          expect(built.data).toStrictEqual(configuredSnapshot)
          expect(collision).toStrictEqual(collisionSnapshot)
          expect(JSON.stringify(source)).toBe(sourceBytes)
          expect(JSON.stringify(configuration)).toBe(configurationBytes)
          expect(JSON.stringify(collision)).toBe(collisionBytes)
        },
      ),
      { numRuns: 175, seed: 6_140_007 },
    )
  })
})
