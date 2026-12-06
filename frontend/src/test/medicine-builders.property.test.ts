// Feature: phase-8-medical-care, Property 4: Medicine builders reject or satisfy the complete medicine contract
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  buildMedicine,
  buildMedicineLog,
  type HHMM,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'

const FIXED_NOW = new Date(2026, 2, 12, 12, 0, 0, 0)
const FIXED_LOCAL_DAY = '2026-03-12'
const FIVE_MINUTES_MS = 5 * 60 * 1_000
const DAY_MS = 24 * 60 * 60 * 1_000
const FIXED_LOCAL_DAY_NUMBER = Math.floor(Date.UTC(2026, 2, 12) / DAY_MS)
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HHMM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

const LIMITS = {
  name: 120,
  times: 12,
  weekdays: 7,
  prescribingClinician: 120,
  reason: 500,
  note: 2_000,
  logNote: 1_000,
} as const

const PROHIBITED_FIELDS = [
  'dose',
  'dosage',
  'strength',
  'amount',
  'quantity',
  'doseUnit',
  'amountUnit',
] as const

const MEDICINE_OUTPUT_FIELDS = new Set([
  'name',
  'kind',
  'scheduleMode',
  'times',
  'weekdays',
  'endDate',
  'prescribingClinician',
  'reason',
  'note',
  'status',
])
const LOG_OUTPUT_FIELDS = new Set([
  'medicineId',
  'scheduledTime',
  'status',
  'loggedAt',
  'note',
])

interface MedicineCase {
  draft: unknown
  startDate: unknown
  expectedErrorField?: string
}

interface LogCase {
  draft: unknown
  date: unknown
  expectedErrorField?: string
}

type JsonRecord = Record<string, unknown>

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const cloneJsonLike = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(cloneJsonLike) as T
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, cloneJsonLike(entry)]),
    ) as T
  }
  return value
}

const daysInMonth = (year: number, month: number): number => {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    return leap ? 29 : 28
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

const dateKey = (value: unknown): number | null => {
  if (typeof value !== 'string') return null
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null
  return year * 10_000 + month * 100 + day
}

const isoFromDayNumber = (dayNumber: number): string =>
  new Date(dayNumber * DAY_MS).toISOString().slice(0, 10)

const canonicalTimes = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.length === 0) return null
  const unique = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string' || !HHMM_PATTERN.test(entry)) return null
    unique.add(entry)
  }
  if (unique.size > LIMITS.times) return null
  return [...unique].sort()
}

const canonicalWeekdays = (value: unknown): number[] | null => {
  if (!Array.isArray(value) || value.length === 0) return null
  const unique = new Set<number>()
  for (const entry of value) {
    if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > 6) {
      return null
    }
    unique.add(entry)
  }
  if (unique.size > LIMITS.weekdays) return null
  return [...unique].sort((left, right) => left - right)
}

const optionalTextIsInvalid = (
  value: unknown,
  maximum: number,
  trim: boolean,
): boolean => {
  if (value === undefined || value === null) return false
  if (typeof value !== 'string') return true
  const text = trim ? value.trim() : value
  return text.length > maximum
}

const expectedOptionalText = (
  value: unknown,
  trim: boolean,
  omitBlank: boolean,
): string | undefined => {
  if (value === undefined || value === null || typeof value !== 'string') return undefined
  const text = trim ? value.trim() : value
  return omitBlank && text.trim().length === 0 ? undefined : text
}

const invalidMedicineFields = (draftValue: unknown, startDate: unknown): Set<string> => {
  const draft = isRecord(draftValue) ? draftValue : {}
  const invalid = new Set<string>()

  if (typeof draft.name !== 'string' || draft.name.trim().length === 0 ||
      draft.name.trim().length > LIMITS.name) invalid.add('name')
  if (draft.kind !== 'medicine' && draft.kind !== 'supplement') invalid.add('kind')
  if (draft.scheduleMode !== 'scheduled' && draft.scheduleMode !== 'as_needed') {
    invalid.add('scheduleMode')
  }
  if (draft.scheduleMode === 'scheduled' && canonicalTimes(draft.times) === null) {
    invalid.add('times')
  }
  if (draft.weekdays !== undefined && draft.weekdays !== null &&
      canonicalWeekdays(draft.weekdays) === null) invalid.add('weekdays')

  const startKey = startDate === null ? null : dateKey(startDate)
  if (startDate !== null && startKey === null) invalid.add('date')

  const endKey = draft.endDate === undefined || draft.endDate === null
    ? null
    : dateKey(draft.endDate)
  if (draft.endDate !== undefined && draft.endDate !== null && endKey === null) {
    invalid.add('endDate')
  } else if (startKey !== null && endKey !== null && endKey < startKey) {
    invalid.add('endDate')
  }

  if (optionalTextIsInvalid(draft.prescribingClinician, LIMITS.prescribingClinician, true)) {
    invalid.add('prescribingClinician')
  }
  if (optionalTextIsInvalid(draft.reason, LIMITS.reason, true)) invalid.add('reason')
  if (optionalTextIsInvalid(draft.note, LIMITS.note, false)) invalid.add('note')
  if (draft.status !== 'active' && draft.status !== 'archived') invalid.add('status')
  return invalid
}

const invalidLogFields = (draftValue: unknown, date: unknown): Set<string> => {
  const draft = isRecord(draftValue) ? draftValue : {}
  const invalid = new Set<string>()
  const recordDate = dateKey(date)
  const today = dateKey(FIXED_LOCAL_DAY)

  if (recordDate === null || today === null || recordDate > today) invalid.add('date')
  if (typeof draft.medicineId !== 'string' || !UUID_PATTERN.test(draft.medicineId)) {
    invalid.add('medicineId')
  }
  if (draft.scheduledTime !== undefined && draft.scheduledTime !== null &&
      (typeof draft.scheduledTime !== 'string' || !HHMM_PATTERN.test(draft.scheduledTime))) {
    invalid.add('scheduledTime')
  }
  if (draft.status !== 'taken' && draft.status !== 'skipped') invalid.add('status')

  if (typeof draft.loggedAt !== 'string') {
    invalid.add('loggedAt')
  } else {
    const loggedAt = new Date(draft.loggedAt)
    if (Number.isNaN(loggedAt.getTime()) ||
        loggedAt.getTime() > FIXED_NOW.getTime() + FIVE_MINUTES_MS) {
      invalid.add('loggedAt')
    }
  }
  if (optionalTextIsInvalid(draft.note, LIMITS.logNote, false)) invalid.add('note')
  return invalid
}

const assertOnlyFields = (data: object, allowed: ReadonlySet<string>): void => {
  for (const field of Object.keys(data)) expect(allowed.has(field)).toBe(true)
}

const assertMedicineOutput = (
  sourceValue: unknown,
  startDate: unknown,
  data: MedicineData,
): void => {
  const source = isRecord(sourceValue) ? sourceValue : {}
  assertOnlyFields(data, MEDICINE_OUTPUT_FIELDS)
  for (const field of PROHIBITED_FIELDS) expect(data).not.toHaveProperty(field)
  for (const field of Object.keys(source)) {
    if (!MEDICINE_OUTPUT_FIELDS.has(field)) expect(data).not.toHaveProperty(field)
  }

  expect(data.name).toBe((source.name as string).trim())
  expect(data.name.length).toBeGreaterThanOrEqual(1)
  expect(data.name.length).toBeLessThanOrEqual(LIMITS.name)
  expect(['medicine', 'supplement']).toContain(data.kind)
  expect(['scheduled', 'as_needed']).toContain(data.scheduleMode)
  expect(['active', 'archived']).toContain(data.status)

  if (data.scheduleMode === 'scheduled') {
    const expectedTimes = canonicalTimes(source.times)
    expect(expectedTimes).not.toBeNull()
    expect(data.times).toEqual(expectedTimes)
    expect(data.times!.length).toBeGreaterThanOrEqual(1)
    expect(data.times!.length).toBeLessThanOrEqual(LIMITS.times)
    expect(new Set(data.times).size).toBe(data.times!.length)
  } else {
    expect(data).not.toHaveProperty('times')
  }

  if (source.weekdays === undefined || source.weekdays === null) {
    expect(data).not.toHaveProperty('weekdays')
  } else {
    const expectedWeekdays = canonicalWeekdays(source.weekdays)
    expect(expectedWeekdays).not.toBeNull()
    expect(data.weekdays).toEqual(expectedWeekdays)
    expect(data.weekdays!.length).toBeGreaterThanOrEqual(1)
    expect(data.weekdays!.length).toBeLessThanOrEqual(LIMITS.weekdays)
    expect(new Set(data.weekdays).size).toBe(data.weekdays!.length)
  }

  const startKey = startDate === null ? null : dateKey(startDate)
  expect(startDate === null || startKey !== null).toBe(true)
  if (source.endDate === undefined || source.endDate === null) {
    expect(data).not.toHaveProperty('endDate')
  } else {
    const endKey = dateKey(data.endDate)
    expect(data.endDate).toBe(source.endDate)
    expect(endKey).not.toBeNull()
    if (startKey !== null) expect(endKey!).toBeGreaterThanOrEqual(startKey)
  }

  expect(data.prescribingClinician).toBe(
    expectedOptionalText(source.prescribingClinician, true, true),
  )
  expect(data.reason).toBe(expectedOptionalText(source.reason, true, true))
  expect(data.note).toBe(expectedOptionalText(source.note, false, true))
  if (data.prescribingClinician !== undefined) {
    expect(data.prescribingClinician).toBe(data.prescribingClinician.trim())
    expect(data.prescribingClinician.length).toBeLessThanOrEqual(LIMITS.prescribingClinician)
  }
  if (data.reason !== undefined) {
    expect(data.reason).toBe(data.reason.trim())
    expect(data.reason.length).toBeLessThanOrEqual(LIMITS.reason)
  }
  if (data.note !== undefined) expect(data.note.length).toBeLessThanOrEqual(LIMITS.note)
}

const assertLogOutput = (
  sourceValue: unknown,
  date: unknown,
  data: MedicineLogData,
): void => {
  const source = isRecord(sourceValue) ? sourceValue : {}
  assertOnlyFields(data, LOG_OUTPUT_FIELDS)
  for (const field of PROHIBITED_FIELDS) expect(data).not.toHaveProperty(field)
  for (const field of Object.keys(source)) {
    if (!LOG_OUTPUT_FIELDS.has(field)) expect(data).not.toHaveProperty(field)
  }

  const recordDate = dateKey(date)
  const today = dateKey(FIXED_LOCAL_DAY)
  expect(recordDate).not.toBeNull()
  expect(recordDate!).toBeLessThanOrEqual(today!)
  expect(data.medicineId).toBe(source.medicineId)
  expect(data.medicineId).toMatch(UUID_PATTERN)
  expect(['taken', 'skipped']).toContain(data.status)
  expect(data.status).toBe(source.status)

  if (source.scheduledTime === undefined || source.scheduledTime === null) {
    expect(data).not.toHaveProperty('scheduledTime')
  } else {
    expect(data.scheduledTime).toBe(source.scheduledTime)
    expect(data.scheduledTime).toMatch(HHMM_PATTERN)
  }

  const sourceInstant = new Date(source.loggedAt as string)
  expect(data.loggedAt).toBe(sourceInstant.toISOString())
  expect(data.loggedAt.endsWith('Z')).toBe(true)
  expect(new Date(data.loggedAt).toISOString()).toBe(data.loggedAt)
  expect(new Date(data.loggedAt).getTime())
    .toBeLessThanOrEqual(FIXED_NOW.getTime() + FIVE_MINUTES_MS)

  expect(data.note).toBe(expectedOptionalText(source.note, false, false))
  if (data.note !== undefined) expect(data.note.length).toBeLessThanOrEqual(LIMITS.logNote)
}

const ALPHANUMERIC = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789']
const asciiTextArb = (minimum: number, maximum: number): fc.Arbitrary<string> =>
  fc.array(fc.constantFrom(...ALPHANUMERIC), { minLength: minimum, maxLength: maximum })
    .map((characters) => characters.join(''))

const hhmmArb: fc.Arbitrary<HHMM> = fc.integer({ min: 0, max: 1_439 })
  .map((minuteOfDay) => {
    const hour = Math.floor(minuteOfDay / 60)
    const minute = minuteOfDay % 60
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` as HHMM
  })

const canonicalizableTimesArb: fc.Arbitrary<unknown[]> = fc
  .tuple(
    fc.uniqueArray(hhmmArb, { minLength: 1, maxLength: LIMITS.times }),
    fc.boolean(),
  )
  .map(([times, repeatFirst]) => {
    const descending = [...times].sort().reverse()
    return repeatFirst ? [...descending, descending[0]] : descending
  })

const canonicalizableWeekdaysArb: fc.Arbitrary<unknown[]> = fc
  .tuple(
    fc.uniqueArray(fc.integer({ min: 0, max: 6 }), {
      minLength: 1,
      maxLength: LIMITS.weekdays,
    }),
    fc.boolean(),
  )
  .map(([weekdays, repeatFirst]) => {
    const descending = [...weekdays].sort((left, right) => right - left)
    return repeatFirst ? [...descending, descending[0]] : descending
  })

const requiredNameArb = fc.oneof(
  fc.constant(' x '),
  fc.constant(`  ${'n'.repeat(LIMITS.name)}  `),
  asciiTextArb(1, 80),
)

const trimmedOptionalArb = (maximum: number): fc.Arbitrary<string | null> => fc.oneof(
  fc.constant(null),
  fc.constant(''),
  fc.constant('   '),
  fc.constant(' value '),
  fc.constant(`  ${'x'.repeat(maximum)}  `),
  asciiTextArb(0, Math.min(maximum, 80)),
)

const preservedOptionalArb = (maximum: number): fc.Arbitrary<string | null> => fc.oneof(
  fc.constant(null),
  fc.constant(''),
  fc.constant('   '),
  fc.constant('  preserved text  '),
  fc.constant('x'.repeat(maximum)),
  asciiTextArb(0, Math.min(maximum, 100)),
)

const dayNumberArb = fc.integer({
  min: FIXED_LOCAL_DAY_NUMBER - 2_000,
  max: FIXED_LOCAL_DAY_NUMBER + 2_000,
})

const dateBoundsArb = fc
  .tuple(
    fc.option(dayNumberArb, { nil: null }),
    fc.option(dayNumberArb, { nil: null }),
  )
  .map(([startDay, proposedEndDay]) => ({
    startDate: startDay === null ? null : isoFromDayNumber(startDay),
    endDate: proposedEndDay === null
      ? null
      : isoFromDayNumber(startDay === null ? proposedEndDay : Math.max(startDay, proposedEndDay)),
  }))

const omittedMedicineKeysArb = fc.record({
  dose: fc.jsonValue(),
  dosage: fc.jsonValue(),
  strength: fc.jsonValue(),
  amount: fc.jsonValue(),
  quantity: fc.jsonValue(),
  doseUnit: fc.jsonValue(),
  amountUnit: fc.jsonValue(),
  unknownField: fc.jsonValue(),
  nestedUnknown: fc.jsonValue(),
})

const validMedicineCaseArb: fc.Arbitrary<MedicineCase> = fc
  .tuple(
    fc.constantFrom<'scheduled' | 'as_needed'>('scheduled', 'as_needed'),
    dateBoundsArb,
  )
  .chain(([scheduleMode, bounds]) => fc.record({
    name: requiredNameArb,
    kind: fc.constantFrom<'medicine' | 'supplement'>('medicine', 'supplement'),
    times: scheduleMode === 'scheduled' ? canonicalizableTimesArb : fc.jsonValue(),
    weekdays: fc.oneof(
      fc.constant(null),
      canonicalizableWeekdaysArb,
    ),
    prescribingClinician: trimmedOptionalArb(LIMITS.prescribingClinician),
    reason: trimmedOptionalArb(LIMITS.reason),
    note: preservedOptionalArb(LIMITS.note),
    status: fc.constantFrom<'active' | 'archived'>('active', 'archived'),
    omitted: omittedMedicineKeysArb,
  }).map(({ omitted, ...fields }) => ({
    startDate: bounds.startDate,
    draft: {
      ...fields,
      ...omitted,
      scheduleMode,
      endDate: bounds.endDate,
    },
  })))

const MEDICINE_VIOLATIONS = [
  'name-missing',
  'name-type',
  'name-blank',
  'name-too-long',
  'kind-type',
  'kind-enum',
  'mode-type',
  'mode-enum',
  'times-missing',
  'times-type',
  'times-empty',
  'times-format',
  'times-too-many',
  'weekdays-type',
  'weekdays-empty',
  'weekdays-non-whole',
  'weekdays-range',
  'date-type',
  'date-format',
  'end-date-type',
  'end-date-format',
  'end-before-start',
  'clinician-type',
  'clinician-too-long',
  'reason-type',
  'reason-too-long',
  'note-type',
  'note-too-long',
  'status-type',
  'status-enum',
] as const

type MedicineViolation = typeof MEDICINE_VIOLATIONS[number]

const medicineViolationField = (violation: MedicineViolation): string => {
  if (violation.startsWith('name')) return 'name'
  if (violation.startsWith('kind')) return 'kind'
  if (violation.startsWith('mode')) return 'scheduleMode'
  if (violation.startsWith('times')) return 'times'
  if (violation.startsWith('weekdays')) return 'weekdays'
  if (violation.startsWith('date')) return 'date'
  if (violation.startsWith('end')) return 'endDate'
  if (violation.startsWith('clinician')) return 'prescribingClinician'
  if (violation.startsWith('reason')) return 'reason'
  if (violation.startsWith('note')) return 'note'
  return 'status'
}

const mutateMedicineCase = (base: MedicineCase, violation: MedicineViolation): MedicineCase => {
  const draft = cloneJsonLike(base.draft)
  if (!isRecord(draft)) throw new Error('Valid medicine generator must produce a record')
  let startDate = base.startDate

  switch (violation) {
    case 'name-missing': delete draft.name; break
    case 'name-type': draft.name = 7; break
    case 'name-blank': draft.name = '   '; break
    case 'name-too-long': draft.name = 'n'.repeat(LIMITS.name + 1); break
    case 'kind-type': draft.kind = false; break
    case 'kind-enum': draft.kind = 'vitamin'; break
    case 'mode-type': draft.scheduleMode = 1; break
    case 'mode-enum': draft.scheduleMode = 'daily'; break
    case 'times-missing': draft.scheduleMode = 'scheduled'; delete draft.times; break
    case 'times-type': draft.scheduleMode = 'scheduled'; draft.times = '08:00'; break
    case 'times-empty': draft.scheduleMode = 'scheduled'; draft.times = []; break
    case 'times-format': draft.scheduleMode = 'scheduled'; draft.times = ['24:00']; break
    case 'times-too-many':
      draft.scheduleMode = 'scheduled'
      draft.times = Array.from({ length: LIMITS.times + 1 }, (_, index) =>
        `${String(index).padStart(2, '0')}:00`)
      break
    case 'weekdays-type': draft.weekdays = 'Monday'; break
    case 'weekdays-empty': draft.weekdays = []; break
    case 'weekdays-non-whole': draft.weekdays = [1.5]; break
    case 'weekdays-range': draft.weekdays = [7]; break
    case 'date-type': startDate = 20260312; break
    case 'date-format': startDate = '2026-02-29'; break
    case 'end-date-type': draft.endDate = true; break
    case 'end-date-format': draft.endDate = '2026-13-01'; break
    case 'end-before-start': startDate = '2026-03-12'; draft.endDate = '2026-03-11'; break
    case 'clinician-type': draft.prescribingClinician = []; break
    case 'clinician-too-long':
      draft.prescribingClinician = 'c'.repeat(LIMITS.prescribingClinician + 1)
      break
    case 'reason-type': draft.reason = {}; break
    case 'reason-too-long': draft.reason = 'r'.repeat(LIMITS.reason + 1); break
    case 'note-type': draft.note = 9; break
    case 'note-too-long': draft.note = 'n'.repeat(LIMITS.note + 1); break
    case 'status-type': draft.status = null; break
    case 'status-enum': draft.status = 'paused'; break
  }

  return {
    draft,
    startDate,
    expectedErrorField: medicineViolationField(violation),
  }
}

const invalidMedicineCaseArb: fc.Arbitrary<MedicineCase> = fc
  .tuple(validMedicineCaseArb, fc.constantFrom(...MEDICINE_VIOLATIONS))
  .map(([base, violation]) => mutateMedicineCase(base, violation))

const wildMedicineCaseArb: fc.Arbitrary<MedicineCase> = fc.record({
  draft: fc.jsonValue(),
  startDate: fc.oneof(fc.constant(null), fc.jsonValue()),
})

const medicineCaseArb: fc.Arbitrary<MedicineCase> = fc.oneof(
  validMedicineCaseArb,
  validMedicineCaseArb,
  invalidMedicineCaseArb,
  invalidMedicineCaseArb,
  wildMedicineCaseArb,
)

const isoWithOffset = (instantMs: number, offsetMinutes: number): string => {
  const local = new Date(instantMs + offsetMinutes * 60_000).toISOString().slice(0, -1)
  const sign = offsetMinutes < 0 ? '-' : '+'
  const absolute = Math.abs(offsetMinutes)
  return `${local}${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(absolute % 60).padStart(2, '0')}`
}

const validLoggedAtArb: fc.Arbitrary<string> = fc.record({
  deltaMs: fc.oneof(
    fc.constant(-30 * DAY_MS),
    fc.constant(0),
    fc.constant(FIVE_MINUTES_MS),
    fc.integer({ min: -365 * DAY_MS, max: FIVE_MINUTES_MS }),
  ),
  offsetMinutes: fc.constantFrom(-840, -480, -300, 0, 330, 600, 840),
  useZulu: fc.boolean(),
}).map(({ deltaMs, offsetMinutes, useZulu }) => {
  const instantMs = FIXED_NOW.getTime() + deltaMs
  return useZulu
    ? new Date(instantMs).toISOString()
    : isoWithOffset(instantMs, offsetMinutes)
})

const validLogDateArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant(FIXED_LOCAL_DAY),
  fc.constant('2024-02-29'),
  fc.integer({ min: FIXED_LOCAL_DAY_NUMBER - 5_000, max: FIXED_LOCAL_DAY_NUMBER })
    .map(isoFromDayNumber),
)

const validLogCaseArb: fc.Arbitrary<LogCase> = fc.record({
  medicineId: fc.uuid(),
  scheduledTime: fc.oneof(fc.constant(null), hhmmArb),
  status: fc.constantFrom<'taken' | 'skipped'>('taken', 'skipped'),
  loggedAt: validLoggedAtArb,
  note: preservedOptionalArb(LIMITS.logNote),
  date: validLogDateArb,
  omitted: omittedMedicineKeysArb,
}).map(({ date, omitted, ...fields }) => ({
  date,
  draft: {
    ...fields,
    ...omitted,
    scheduleMode: 'unknown input key',
    anotherUnknown: { nested: true },
  },
}))

const LOG_VIOLATIONS = [
  'date-type',
  'date-format',
  'date-future',
  'medicine-id-missing',
  'medicine-id-type',
  'medicine-id-format',
  'time-type',
  'time-format',
  'status-type',
  'status-enum',
  'instant-missing',
  'instant-type',
  'instant-format',
  'instant-future',
  'note-type',
  'note-too-long',
] as const

type LogViolation = typeof LOG_VIOLATIONS[number]

const logViolationField = (violation: LogViolation): string => {
  if (violation.startsWith('date')) return 'date'
  if (violation.startsWith('medicine-id')) return 'medicineId'
  if (violation.startsWith('time')) return 'scheduledTime'
  if (violation.startsWith('status')) return 'status'
  if (violation.startsWith('instant')) return 'loggedAt'
  return 'note'
}

const mutateLogCase = (base: LogCase, violation: LogViolation): LogCase => {
  const draft = cloneJsonLike(base.draft)
  if (!isRecord(draft)) throw new Error('Valid log generator must produce a record')
  let date = base.date

  switch (violation) {
    case 'date-type': date = false; break
    case 'date-format': date = '2026-02-29'; break
    case 'date-future': date = isoFromDayNumber(FIXED_LOCAL_DAY_NUMBER + 1); break
    case 'medicine-id-missing': delete draft.medicineId; break
    case 'medicine-id-type': draft.medicineId = 12; break
    case 'medicine-id-format': draft.medicineId = 'not-a-uuid'; break
    case 'time-type': draft.scheduledTime = 800; break
    case 'time-format': draft.scheduledTime = '24:00'; break
    case 'status-type': draft.status = []; break
    case 'status-enum': draft.status = 'missed'; break
    case 'instant-missing': delete draft.loggedAt; break
    case 'instant-type': draft.loggedAt = 0; break
    case 'instant-format': draft.loggedAt = 'not-an-instant'; break
    case 'instant-future':
      draft.loggedAt = new Date(FIXED_NOW.getTime() + FIVE_MINUTES_MS + 1).toISOString()
      break
    case 'note-type': draft.note = {}; break
    case 'note-too-long': draft.note = 'n'.repeat(LIMITS.logNote + 1); break
  }

  return {
    draft,
    date,
    expectedErrorField: logViolationField(violation),
  }
}

const invalidLogCaseArb: fc.Arbitrary<LogCase> = fc
  .tuple(validLogCaseArb, fc.constantFrom(...LOG_VIOLATIONS))
  .map(([base, violation]) => mutateLogCase(base, violation))

const wildLogCaseArb: fc.Arbitrary<LogCase> = fc.record({
  draft: fc.jsonValue(),
  date: fc.jsonValue(),
})

const logCaseArb: fc.Arbitrary<LogCase> = fc.oneof(
  validLogCaseArb,
  validLogCaseArb,
  invalidLogCaseArb,
  invalidLogCaseArb,
  wildLogCaseArb,
)

const namedErrorField = (error: string): string => error.trim().split(/\s+/, 1)[0]

// **Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.10, 2.11, 2.12, 2.13, 2.14, 2.15, 2.16, 4.2, 4.3, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 12.4**
describe('Property 4: Medicine builders reject or satisfy the complete medicine contract', () => {
  it('rejects or canonicalizes JSON-like medicine drafts without leaking keys or mutating input', () => {
    fc.assert(
      fc.property(medicineCaseArb, ({ draft, startDate, expectedErrorField }) => {
        const before = cloneJsonLike(draft)
        const result = buildMedicine(
          draft as Partial<MedicineData>,
          startDate as string | null,
        )

        expect(draft).toEqual(before)
        const invalidFields = invalidMedicineFields(draft, startDate)
        if ('error' in result) {
          expect(result.error.trim().length).toBeGreaterThan(0)
          const field = namedErrorField(result.error)
          expect(invalidFields.has(field)).toBe(true)
          if (expectedErrorField !== undefined) expect(field).toBe(expectedErrorField)
          return
        }

        expect(expectedErrorField).toBeUndefined()
        expect([...invalidFields]).toEqual([])
        assertMedicineOutput(draft, startDate, result.data)
      }),
      { numRuns: 250, seed: 2_204_004 },
    )
  })

  it('rejects or canonicalizes JSON-like medicine-log drafts against a fixed local now', () => {
    fc.assert(
      fc.property(logCaseArb, ({ draft, date, expectedErrorField }) => {
        const before = cloneJsonLike(draft)
        const nowBefore = FIXED_NOW.getTime()
        const result = buildMedicineLog(
          draft as Partial<MedicineLogData>,
          date as string,
          FIXED_NOW,
        )

        expect(draft).toEqual(before)
        expect(FIXED_NOW.getTime()).toBe(nowBefore)
        const invalidFields = invalidLogFields(draft, date)
        if ('error' in result) {
          expect(result.error.trim().length).toBeGreaterThan(0)
          const field = namedErrorField(result.error)
          expect(invalidFields.has(field)).toBe(true)
          if (expectedErrorField !== undefined) expect(field).toBe(expectedErrorField)
          return
        }

        expect(expectedErrorField).toBeUndefined()
        expect([...invalidFields]).toEqual([])
        assertLogOutput(draft, date, result.data)
      }),
      { numRuns: 250, seed: 4_204_004 },
    )
  })
})
