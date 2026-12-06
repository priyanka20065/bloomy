import { describe, expect, it } from 'vitest'
import { addCalendarDays, localDay } from '../lib/careTime'
import {
  CARE_REACTION_LINES,
  MEDICAL_SAFETY_NOTICE,
  MEDICINE_LIMITS,
  MEDICINE_SAVE_REMINDER,
  PROHIBITED_MEDICINE_FIELDS,
  SCHEDULE_STORAGE_NOTICE,
  buildMedicine,
  buildMedicineLog,
  type BuildResult,
  type MedicineData,
  type MedicineLogData,
} from '../lib/medicines'

const MEDICINE_ID = '123e4567-e89b-12d3-a456-426614174000'
const NOW = new Date('2026-03-12T12:00:00.000Z')
const TODAY = localDay(NOW)

const medicineDraft = (
  overrides: Record<string, unknown> = {},
): Partial<MedicineData> => ({
  name: 'Example medicine',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  status: 'active',
  ...overrides,
} as unknown as Partial<MedicineData>)

const logDraft = (
  overrides: Record<string, unknown> = {},
): Partial<MedicineLogData> => ({
  medicineId: MEDICINE_ID,
  scheduledTime: '08:00',
  status: 'taken',
  loggedAt: NOW.toISOString(),
  ...overrides,
} as unknown as Partial<MedicineLogData>)

const expectData = <T>(result: BuildResult<T>): T => {
  expect(result).not.toHaveProperty('error')
  if ('error' in result) throw new Error(result.error)
  return result.data
}

const expectFieldError = <T>(result: BuildResult<T>, field: string): string => {
  expect(result).toHaveProperty('error')
  if (!('error' in result)) throw new Error(`Expected an error naming ${field}`)
  expect(result.error).toContain(field)
  return result.error
}

const generatedMedicineCopy = [
  MEDICAL_SAFETY_NOTICE,
  MEDICINE_SAVE_REMINDER,
  SCHEDULE_STORAGE_NOTICE,
  ...Object.values(CARE_REACTION_LINES),
]

describe('medicine safe-copy exports', () => {
  it('exports the fixed English safety, save, storage, and taken-reaction copy', () => {
    expect(MEDICAL_SAFETY_NOTICE).toBe(
      'Bloomly is a personal organizer. It does not prescribe or diagnose. Follow the prescription or product label and your clinician’s advice.',
    )
    expect(MEDICINE_SAVE_REMINDER).toBe(
      'Follow the prescription or product label and your clinician’s advice.',
    )
    expect(SCHEDULE_STORAGE_NOTICE).toBe(
      'Routine times are stored in Bloomly. When you choose this in Reminders settings, Bloomly can use them for reminders while the app is open.',
    )
    expect(CARE_REACTION_LINES).toEqual({
      taken: 'Your personal log is saved.',
    })
  })

  it('states the organizer boundary, external-label reminder, and storage-only behavior', () => {
    expect(MEDICAL_SAFETY_NOTICE).toContain('personal organizer')
    expect(MEDICAL_SAFETY_NOTICE).toContain('does not prescribe or diagnose')
    expect(MEDICAL_SAFETY_NOTICE).toContain(MEDICINE_SAVE_REMINDER)
    expect(SCHEDULE_STORAGE_NOTICE).toContain('Routine times are stored')
    expect(SCHEDULE_STORAGE_NOTICE).toContain('while the app is open')
  })

  it('contains no generated prescription, dose, amount, interaction, diagnosis, or treatment claim', () => {
    const unsafeClaims = [
      /\b(?:Bloomly|we) (?:prescribes?|diagnoses?|recommends?)\b/i,
      /\byou (?:should|must|need to) (?:take|use|start|stop|increase|decrease|double|skip)\b/i,
      /\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|tablets?|capsules?|doses?)\b/i,
      /\b(?:safe|unsafe|effective|appropriate) (?:to take|for you|with)\b/i,
      /\b(?:no|known|possible|dangerous) interactions?\b/i,
      /\b(?:your diagnosis|treatment success|adherence score)\b/i,
    ]

    for (const line of generatedMedicineCopy) {
      for (const claim of unsafeClaims) expect(line).not.toMatch(claim)
    }
  })

  it('keeps every generated line independent of protected and user-entered identifiers', () => {
    const identifiers = [
      'Warfarin',
      'Dr Green',
      'Community clinic',
      'My medical history title',
      'private-report.pdf',
      'insurance-tag',
      'user note text',
    ]

    for (const line of generatedMedicineCopy) {
      expect(line).not.toMatch(/[{}]|\$\{|%s/i)
      for (const identifier of identifiers) {
        expect(line.toLowerCase()).not.toContain(identifier.toLowerCase())
      }
    }
  })
})

describe('buildMedicine', () => {
  it('exports the backend-aligned medicine limits and exact prohibited field list', () => {
    expect(MEDICINE_LIMITS).toEqual({
      name: 120,
      times: 12,
      weekdays: 7,
      prescribingClinician: 120,
      reason: 500,
      note: 2_000,
      logNote: 1_000,
    })
    expect(PROHIBITED_MEDICINE_FIELDS).toEqual([
      'dose',
      'dosage',
      'strength',
      'amount',
      'quantity',
      'doseUnit',
      'amountUnit',
    ])
  })

  it('accepts lower field boundaries and trims only documented medicine text', () => {
    const data = expectData(buildMedicine(medicineDraft({
      name: ' x ',
      times: ['00:00'],
      weekdays: [0],
      endDate: '2026-01-01',
      prescribingClinician: ' c ',
      reason: ' r ',
      note: ' n ',
    }), '2026-01-01'))

    expect(data).toEqual({
      name: 'x',
      kind: 'medicine',
      scheduleMode: 'scheduled',
      status: 'active',
      times: ['00:00'],
      weekdays: [0],
      endDate: '2026-01-01',
      prescribingClinician: 'c',
      reason: 'r',
      note: ' n ',
    })
  })

  it('accepts every upper boundary and canonicalizes descending times and weekdays', () => {
    const times = [
      '23:59', '10:10', '09:09', '08:08', '07:07', '06:06',
      '05:05', '04:04', '03:03', '02:02', '01:01', '00:00',
    ]
    const data = expectData(buildMedicine(medicineDraft({
      name: `  ${'n'.repeat(MEDICINE_LIMITS.name)}  `,
      kind: 'supplement',
      times,
      weekdays: [6, 5, 4, 3, 2, 1, 0],
      prescribingClinician: `  ${'c'.repeat(MEDICINE_LIMITS.prescribingClinician)}  `,
      reason: `  ${'r'.repeat(MEDICINE_LIMITS.reason)}  `,
      note: 'n'.repeat(MEDICINE_LIMITS.note),
      status: 'archived',
    }), null))

    expect(data.name).toHaveLength(MEDICINE_LIMITS.name)
    expect(data.times).toEqual([...times].sort())
    expect(data.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(data.prescribingClinician).toHaveLength(MEDICINE_LIMITS.prescribingClinician)
    expect(data.reason).toHaveLength(MEDICINE_LIMITS.reason)
    expect(data.note).toHaveLength(MEDICINE_LIMITS.note)
    expect(data).toMatchObject({ kind: 'supplement', status: 'archived' })
  })

  it('sorts and de-duplicates canonical lists without mutating the draft', () => {
    const times = ['18:30', '08:00', '18:30']
    const weekdays = [5, 1, 5]
    const draft = medicineDraft({ times, weekdays })

    const data = expectData(buildMedicine(draft, null))

    expect(data.times).toEqual(['08:00', '18:30'])
    expect(data.weekdays).toEqual([1, 5])
    expect(times).toEqual(['18:30', '08:00', '18:30'])
    expect(weekdays).toEqual([5, 1, 5])
  })

  it('omits times and all-empty optional text for an as-needed medicine', () => {
    const data = expectData(buildMedicine(medicineDraft({
      name: 'As needed',
      kind: 'supplement',
      scheduleMode: 'as_needed',
      times: ['not-a-time'],
      prescribingClinician: '   ',
      reason: '\t',
      note: '\n  ',
      status: 'archived',
    }), null))

    expect(data).toEqual({
      name: 'As needed',
      kind: 'supplement',
      scheduleMode: 'as_needed',
      status: 'archived',
    })
    expect(data).not.toHaveProperty('times')
  })

  it('emits none of the seven prohibited dose fields or unknown input fields', () => {
    const prohibitedInput = Object.fromEntries(
      PROHIBITED_MEDICINE_FIELDS.map((field) => [field, `private-${field}`]),
    )
    const data = expectData(buildMedicine(medicineDraft({
      ...prohibitedInput,
      unknown: 'discard me',
    }), null))

    for (const field of PROHIBITED_MEDICINE_FIELDS) expect(data).not.toHaveProperty(field)
    expect(data).not.toHaveProperty('unknown')
    expect(Object.keys(data).sort()).toEqual([
      'kind', 'name', 'scheduleMode', 'status', 'times',
    ])
  })

  it.each([
    ['name missing', { name: undefined }, 'name'],
    ['name type', { name: 7 }, 'name'],
    ['name blank', { name: '   ' }, 'name'],
    ['name over maximum', { name: 'n'.repeat(MEDICINE_LIMITS.name + 1) }, 'name'],
    ['kind missing', { kind: undefined }, 'kind'],
    ['kind invalid', { kind: 'vitamin' }, 'kind'],
    ['schedule mode missing', { scheduleMode: undefined }, 'scheduleMode'],
    ['schedule mode invalid', { scheduleMode: 'daily' }, 'scheduleMode'],
    ['status missing', { status: undefined }, 'status'],
    ['status invalid', { status: 'paused' }, 'status'],
  ])('returns a field-naming error for %s', (_case, overrides, field) => {
    expectFieldError(buildMedicine(medicineDraft(overrides), null), field)
  })

  it('rejects every scheduled-times boundary violation with a times error', () => {
    const invalidTimes: unknown[] = [
      undefined,
      '08:00',
      [],
      ['24:00'],
      ['23:60'],
      [800],
      Array.from({ length: MEDICINE_LIMITS.times + 1 }, (_, index) => `${String(index).padStart(2, '0')}:00`),
    ]

    for (const times of invalidTimes) {
      expectFieldError(buildMedicine(medicineDraft({ times }), null), 'times')
    }
  })

  it('rejects every weekday boundary violation with a weekdays error', () => {
    const invalidWeekdays: unknown[] = [
      'Monday',
      [],
      [-1],
      [7],
      [1.5],
      ['1'],
    ]

    for (const weekdays of invalidWeekdays) {
      expectFieldError(buildMedicine(medicineDraft({ weekdays }), null), 'weekdays')
    }
  })

  it('rejects invalid start/end dates and an end date before the start by field name', () => {
    expectFieldError(buildMedicine(medicineDraft(), '2026-02-29'), 'date')
    expectFieldError(buildMedicine(medicineDraft({ endDate: '2026-02-29' }), null), 'endDate')
    expectFieldError(
      buildMedicine(medicineDraft({ endDate: '2026-01-01' }), '2026-01-02'),
      'endDate',
    )
  })

  it('rejects wrong-type and over-limit optional text by its exact field name', () => {
    for (const [field, maximum] of [
      ['prescribingClinician', MEDICINE_LIMITS.prescribingClinician],
      ['reason', MEDICINE_LIMITS.reason],
      ['note', MEDICINE_LIMITS.note],
    ] as const) {
      expectFieldError(buildMedicine(medicineDraft({ [field]: 7 }), null), field)
      expectFieldError(
        buildMedicine(medicineDraft({ [field]: 'x'.repeat(maximum + 1) }), null),
        field,
      )
    }
  })
})

describe('buildMedicineLog', () => {
  it('accepts a minimal past-date log and omits absent optional fields', () => {
    const date = addCalendarDays(TODAY, -1)
    const data = expectData(buildMedicineLog(logDraft({
      scheduledTime: undefined,
      note: undefined,
    }), date, NOW))

    expect(data).toEqual({
      medicineId: MEDICINE_ID,
      status: 'taken',
      loggedAt: NOW.toISOString(),
    })
  })

  it('accepts both statuses, both HH:mm endpoints, and preserves a maximum-length note', () => {
    const taken = expectData(buildMedicineLog(logDraft({
      status: 'taken',
      scheduledTime: '00:00',
      note: 'n'.repeat(MEDICINE_LIMITS.logNote),
    }), TODAY, NOW))
    const skipped = expectData(buildMedicineLog(logDraft({
      status: 'skipped',
      scheduledTime: '23:59',
    }), TODAY, NOW))

    expect(taken.status).toBe('taken')
    expect(taken.scheduledTime).toBe('00:00')
    expect(taken.note).toHaveLength(MEDICINE_LIMITS.logNote)
    expect(skipped.status).toBe('skipped')
    expect(skipped.scheduledTime).toBe('23:59')
  })

  it('normalizes an offset ISO instant to a UTC loggedAt value', () => {
    const data = expectData(buildMedicineLog(logDraft({
      loggedAt: '2026-03-12T08:30:45.250-02:30',
      note: '  preserve log spacing  ',
    }), TODAY, NOW))

    expect(data.loggedAt).toBe('2026-03-12T11:00:45.250Z')
    expect(data.note).toBe('  preserve log spacing  ')
  })

  it('accepts exactly five minutes ahead and rejects the next millisecond', () => {
    const boundary = new Date(NOW.getTime() + 5 * 60_000)
    expect(expectData(buildMedicineLog(
      logDraft({ loggedAt: boundary.toISOString() }),
      TODAY,
      NOW,
    )).loggedAt).toBe(boundary.toISOString())

    expectFieldError(buildMedicineLog(
      logDraft({ loggedAt: new Date(boundary.getTime() + 1).toISOString() }),
      TODAY,
      NOW,
    ), 'loggedAt')
  })

  it('rejects malformed and future record dates with a date error', () => {
    expectFieldError(buildMedicineLog(logDraft(), '2026-02-29', NOW), 'date')
    expectFieldError(
      buildMedicineLog(logDraft(), addCalendarDays(TODAY, 1), NOW),
      'date',
    )
  })

  it('rejects an invalid current clock with a loggedAt error', () => {
    expectFieldError(buildMedicineLog(logDraft(), TODAY, new Date(Number.NaN)), 'loggedAt')
  })

  it.each([
    ['medicineId missing', { medicineId: undefined }, 'medicineId'],
    ['medicineId type', { medicineId: 7 }, 'medicineId'],
    ['medicineId shape', { medicineId: 'not-a-uuid' }, 'medicineId'],
    ['scheduledTime type', { scheduledTime: 800 }, 'scheduledTime'],
    ['scheduledTime lower boundary', { scheduledTime: '-1:00' }, 'scheduledTime'],
    ['scheduledTime upper boundary', { scheduledTime: '24:00' }, 'scheduledTime'],
    ['status missing', { status: undefined }, 'status'],
    ['status invalid', { status: 'missed' }, 'status'],
    ['loggedAt missing', { loggedAt: undefined }, 'loggedAt'],
    ['loggedAt type', { loggedAt: 7 }, 'loggedAt'],
    ['loggedAt malformed', { loggedAt: 'not-an-instant' }, 'loggedAt'],
    ['note type', { note: 7 }, 'note'],
    ['note over maximum', { note: 'n'.repeat(MEDICINE_LIMITS.logNote + 1) }, 'note'],
  ])('returns a field-naming error for %s', (_case, overrides, field) => {
    expectFieldError(buildMedicineLog(logDraft(overrides), TODAY, NOW), field)
  })
})
