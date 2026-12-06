// Feature: phase-8-medical-care, Property 6: Legacy medicine-log conversion preserves facts without duplication
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  planLegacyLogs,
  type HHMM,
  type ISODate,
  type LegacyLogPlan,
  type LegacyLogRejectionReason,
  type LegacyMedLog,
  type Medicine,
  type MedicineLogStatus,
} from '../lib/medicines'
import type { RecordView } from '../lib/records'

const GENERATED_RECORD_COUNT = 104
const DAY_MS = 24 * 60 * 60 * 1_000
const FUTURE_TOLERANCE_MS = 5 * 60 * 1_000
const NOW = new Date(2026, 2, 15, 12, 0, 0, 0)
const TODAY = '2026-03-15' as ISODate
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

const CASE_MODES = [
  'eligible_scheduled',
  'eligible_as_needed',
  'eligible_scheduled_non_uuid_legacy_id',
  'invalid_name',
  'unmatched_name',
  'invalid_date',
  'future_date',
  'invalid_time',
  'unsupported_status',
  'invalid_created_at',
  'future_created_at',
  'invalid_medicine_id',
  'invalid_legacy_record_id',
] as const

type CaseMode = (typeof CASE_MODES)[number]

const REJECTION_REASONS = [
  'invalid_name',
  'unmatched_name',
  'invalid_date',
  'future_date',
  'invalid_time',
  'unsupported_status',
  'invalid_created_at',
  'future_created_at',
  'invalid_medicine_id',
  'invalid_legacy_record_id',
] as const satisfies readonly LegacyLogRejectionReason[]

interface GeneratedSeed {
  identity: string
  minuteOfDay: number
  daysAgo: number
  createdDeltaMs: number
  status: MedicineLogStatus
  kind: Medicine['kind']
  fallbackScheduleMode: Medicine['scheduleMode']
  nameStyle: 'lower' | 'upper' | 'mixed_whitespace'
  invalidTime: string
  invalidStatus: string
  invalidCreatedAt: string
}

interface GeneratedCase {
  mode: CaseMode
  legacy: RecordView<LegacyMedLog>
  medicine: Medicine
}

const isoDateAtOffset = (daysFromToday: number): ISODate =>
  new Date(Date.UTC(2026, 2, 15) + daysFromToday * DAY_MS)
    .toISOString()
    .slice(0, 10) as ISODate

const hhmmFromMinute = (minuteOfDay: number): HHMM => {
  const hour = Math.floor(minuteOfDay / 60).toString().padStart(2, '0')
  const minute = (minuteOfDay % 60).toString().padStart(2, '0')
  return `${hour}:${minute}` as HHMM
}

const rotateUuid = (uuid: string): string => {
  const nextNibble = ((Number.parseInt(uuid[0], 16) + 1) % 16).toString(16)
  return `${nextNibble}${uuid.slice(1)}`
}

const normalizedName = (value: string): string =>
  value.trim().replace(/\s+/g, ' ').toLowerCase()

const styledName = (
  canonicalName: string,
  style: GeneratedSeed['nameStyle'],
): string => {
  if (style === 'upper') return `  ${canonicalName.toUpperCase()}  `
  if (style === 'mixed_whitespace') {
    return `\t${canonicalName.replace(' ', ' \n  ')}\t`
  }
  return ` ${canonicalName} `
}

const validIsoDate = (value: unknown): value is ISODate => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
}

const supportedStatus = (value: string): value is MedicineLogStatus =>
  value === 'taken' || value === 'skipped'

const weekday = (date: ISODate): number =>
  new Date(`${date}T00:00:00.000Z`).getUTCDay()

const scheduleModeFor = (
  mode: CaseMode,
  fallback: Medicine['scheduleMode'],
): Medicine['scheduleMode'] => {
  if (mode === 'eligible_scheduled' ||
      mode === 'eligible_scheduled_non_uuid_legacy_id') return 'scheduled'
  if (mode === 'eligible_as_needed' || mode === 'invalid_legacy_record_id') {
    return 'as_needed'
  }
  return fallback
}

const generatedCase = (
  seed: GeneratedSeed,
  index: number,
): GeneratedCase => {
  const mode = CASE_MODES[index % CASE_MODES.length]
  const canonicalName = `medicine ${seed.identity}`
  const sourceDate = isoDateAtOffset(-seed.daysAgo)
  const sourceTime = hhmmFromMinute(seed.minuteOfDay)
  const currentTime = hhmmFromMinute((seed.minuteOfDay + 1) % 1_440)
  const validLegacyId = rotateUuid(seed.identity)
  const scheduleMode = scheduleModeFor(mode, seed.fallbackScheduleMode)
  const validCreatedAt = mode === 'eligible_as_needed'
    ? new Date(NOW.getTime() + FUTURE_TOLERANCE_MS).toISOString()
    : new Date(NOW.getTime() + seed.createdDeltaMs).toISOString()

  const medicine: Medicine = {
    id: mode === 'invalid_medicine_id' ? `invalid-${seed.identity}` : seed.identity,
    name: canonicalName,
    kind: seed.kind,
    scheduleMode,
    ...(scheduleMode === 'scheduled'
      ? {
          times: [currentTime],
          weekdays: [(weekday(sourceDate) + 1) % 7],
        }
      : {}),
    status: 'archived',
    date: isoDateAtOffset(1),
    clientId: null,
    createdAt: new Date(NOW.getTime() - DAY_MS).toISOString(),
    updatedAt: new Date(NOW.getTime() - DAY_MS).toISOString(),
  }

  const legacyId = mode === 'eligible_scheduled_non_uuid_legacy_id' ||
      mode === 'invalid_legacy_record_id'
    ? `legacy-${validLegacyId}`
    : validLegacyId

  const legacy: RecordView<LegacyMedLog> = {
    id: legacyId,
    type: 'med_log',
    clientId: null,
    date: mode === 'invalid_date'
      ? '2026-02-30'
      : mode === 'future_date'
        ? isoDateAtOffset(1)
        : sourceDate,
    data: {
      name: mode === 'invalid_name'
        ? ' \t\n '
        : mode === 'unmatched_name'
          ? `unmatched ${seed.identity}`
          : styledName(canonicalName, seed.nameStyle),
      time: mode === 'invalid_time' ? seed.invalidTime : sourceTime,
      status: mode === 'unsupported_status' ? seed.invalidStatus : seed.status,
    },
    createdAt: mode === 'invalid_created_at'
      ? seed.invalidCreatedAt
      : mode === 'future_created_at'
        ? new Date(NOW.getTime() + FUTURE_TOLERANCE_MS + 1).toISOString()
        : validCreatedAt,
    updatedAt: validCreatedAt,
  }

  return { mode, legacy, medicine }
}

const seedArb: fc.Arbitrary<GeneratedSeed> = fc.record({
  identity: fc.uuid(),
  minuteOfDay: fc.integer({ min: 0, max: 1_439 }),
  daysAgo: fc.integer({ min: 0, max: 365 }),
  createdDeltaMs: fc.integer({ min: -31 * DAY_MS, max: FUTURE_TOLERANCE_MS }),
  status: fc.constantFrom<MedicineLogStatus>('taken', 'skipped'),
  kind: fc.constantFrom<Medicine['kind']>('medicine', 'supplement'),
  fallbackScheduleMode: fc.constantFrom<Medicine['scheduleMode']>('scheduled', 'as_needed'),
  nameStyle: fc.constantFrom<GeneratedSeed['nameStyle']>(
    'lower',
    'upper',
    'mixed_whitespace',
  ),
  invalidTime: fc.constantFrom('', '8:00', '24:00', '23:60', 'noon'),
  invalidStatus: fc.constantFrom('', 'missed', 'unknown', 'TAKEN'),
  invalidCreatedAt: fc.constantFrom('', 'not-an-instant', '2026-99-99T00:00:00Z'),
})

const caseCollectionArb: fc.Arbitrary<GeneratedCase[]> = fc.uniqueArray(seedArb, {
  minLength: GENERATED_RECORD_COUNT,
  maxLength: GENERATED_RECORD_COUNT,
  selector: (seed) => seed.identity,
}).map((seeds) => seeds.map(generatedCase))

const oraclePlan = (
  legacy: readonly RecordView<LegacyMedLog>[],
  medicines: readonly Medicine[],
  now: Date,
): LegacyLogPlan => {
  const conversions: LegacyLogPlan['conversions'] = []
  const notImported: LegacyLogPlan['notImported'] = []
  const medicinesByName = new Map<string, Medicine>()

  for (const medicine of medicines) {
    const name = normalizedName(medicine.name)
    if (name !== '' && !medicinesByName.has(name)) medicinesByName.set(name, medicine)
  }

  const reject = (legacyRecordId: string, reason: LegacyLogRejectionReason): void => {
    notImported.push({ legacyRecordId, reason })
  }

  for (const record of legacy) {
    const name = normalizedName(record.data.name)
    if (name === '') {
      reject(record.id, 'invalid_name')
      continue
    }

    const medicine = medicinesByName.get(name)
    if (medicine === undefined) {
      reject(record.id, 'unmatched_name')
      continue
    }

    if (!validIsoDate(record.date)) {
      reject(record.id, 'invalid_date')
      continue
    }
    if (record.date > TODAY) {
      reject(record.id, 'future_date')
      continue
    }
    if (!HHMM_PATTERN.test(record.data.time)) {
      reject(record.id, 'invalid_time')
      continue
    }
    if (!supportedStatus(record.data.status)) {
      reject(record.id, 'unsupported_status')
      continue
    }

    const createdAt = new Date(record.createdAt)
    if (Number.isNaN(createdAt.getTime())) {
      reject(record.id, 'invalid_created_at')
      continue
    }
    if (createdAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
      reject(record.id, 'future_created_at')
      continue
    }
    if (!UUID_PATTERN.test(medicine.id)) {
      reject(record.id, 'invalid_medicine_id')
      continue
    }
    if (medicine.scheduleMode === 'as_needed' && !UUID_PATTERN.test(record.id)) {
      reject(record.id, 'invalid_legacy_record_id')
      continue
    }

    const scheduledTime = record.data.time as HHMM
    const clientId = medicine.scheduleMode === 'scheduled'
      ? `medicine-log:${medicine.id}:${record.date}:${scheduledTime}`
      : `medicine-log:${medicine.id}:as-needed:${record.id}`

    conversions.push({
      legacyRecordId: record.id,
      medicineId: medicine.id,
      date: record.date,
      clientId,
      data: {
        medicineId: medicine.id,
        scheduledTime,
        status: record.data.status,
        loggedAt: createdAt.toISOString(),
      },
    })
  }

  return { conversions, notImported }
}

// **Validates: Requirements 6.2, 6.10, 6.11, 6.12, 6.13, 16.8, 18.6**
describe('Property 6: Legacy medicine-log conversion preserves facts without duplication', () => {
  it('matches the exact eligibility predicate and emits stable fact-preserving keys without mutation', () => {
    fc.assert(
      fc.property(caseCollectionArb, (cases) => {
        const legacy = cases.map((entry) => entry.legacy)
        const medicines = cases.map((entry) => entry.medicine)
        const expected = oraclePlan(legacy, medicines, NOW)
        const legacySnapshot = structuredClone(legacy)
        const medicinesSnapshot = structuredClone(medicines)
        const legacyBytes = JSON.stringify(legacy)
        const medicinesBytes = JSON.stringify(medicines)
        const legacyReferences = [...legacy]
        const legacyDataReferences = legacy.map((record) => record.data)
        const medicineReferences = [...medicines]
        const timesReferences = medicines.map((medicine) => medicine.times)
        const weekdaysReferences = medicines.map((medicine) => medicine.weekdays)

        const first = planLegacyLogs(legacy, medicines, NOW)
        const repeated = planLegacyLogs(legacy, medicines, NOW)
        const repeatedFromEqualValues = planLegacyLogs(
          structuredClone(legacy),
          structuredClone(medicines),
          new Date(NOW.getTime()),
        )

        expect(legacy).toHaveLength(GENERATED_RECORD_COUNT)
        expect(medicines).toHaveLength(GENERATED_RECORD_COUNT)
        expect(new Set(cases.map((entry) => entry.mode))).toEqual(new Set(CASE_MODES))
        expect(first).toStrictEqual(expected)
        expect(repeated).toStrictEqual(first)
        expect(repeatedFromEqualValues).toStrictEqual(first)

        const plannedLegacyIds = [
          ...first.conversions.map((conversion) => conversion.legacyRecordId),
          ...first.notImported.map((rejection) => rejection.legacyRecordId),
        ]
        expect(plannedLegacyIds).toHaveLength(legacy.length)
        expect(new Set(plannedLegacyIds).size).toBe(legacy.length)
        expect(new Set(first.notImported.map((rejection) => rejection.reason)))
          .toEqual(new Set(REJECTION_REASONS))

        const sourceById = new Map(legacy.map((record) => [record.id, record]))
        const medicineById = new Map(medicines.map((medicine) => [medicine.id, medicine]))
        const conversionKeys = first.conversions.map((conversion) => conversion.clientId)
        expect(new Set(conversionKeys).size).toBe(conversionKeys.length)

        for (const conversion of first.conversions) {
          const source = sourceById.get(conversion.legacyRecordId)
          const medicine = medicineById.get(conversion.medicineId)
          if (source === undefined || medicine === undefined) {
            throw new Error('Every conversion must reference its generated sources')
          }

          expect(conversion.data.status).toBe(source.data.status)
          expect(conversion.data.scheduledTime).toBe(source.data.time)
          expect(conversion.data.loggedAt).toBe(new Date(source.createdAt).toISOString())
          expect(new Date(conversion.data.loggedAt).getTime())
            .toBe(new Date(source.createdAt).getTime())
          expect(conversion.medicineId).toBe(medicine.id)
          expect(conversion.data.medicineId).toBe(medicine.id)
          expect(conversion.date).toBe(source.date)

          if (medicine.scheduleMode === 'scheduled') {
            expect(conversion.clientId).toBe(
              `medicine-log:${medicine.id}:${source.date}:${source.data.time}`,
            )
            expect(medicine.status).toBe('archived')
            expect(medicine.date! > source.date!).toBe(true)
            expect(medicine.times).not.toContain(source.data.time)
            expect(medicine.weekdays).not.toContain(weekday(source.date as ISODate))
          } else {
            expect(conversion.clientId).toBe(
              `medicine-log:${medicine.id}:as-needed:${source.id}`,
            )
          }
        }

        expect(legacy).toStrictEqual(legacySnapshot)
        expect(medicines).toStrictEqual(medicinesSnapshot)
        expect(JSON.stringify(legacy)).toBe(legacyBytes)
        expect(JSON.stringify(medicines)).toBe(medicinesBytes)
        legacy.forEach((record, index) => {
          expect(record).toBe(legacyReferences[index])
          expect(record.data).toBe(legacyDataReferences[index])
        })
        medicines.forEach((medicine, index) => {
          expect(medicine).toBe(medicineReferences[index])
          expect(medicine.times).toBe(timesReferences[index])
          expect(medicine.weekdays).toBe(weekdaysReferences[index])
        })
      }),
      { numRuns: 100, seed: 6_160_006 },
    )
    // 100 generated legacy-log collections; slow under full-suite load.
  }, 20_000)
})
