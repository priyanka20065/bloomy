// Feature: phase-8-medical-care, Property 2: Medicine log client ids are stable and tuple-specific
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  asNeededClientId,
  scheduledClientId,
  type HHMM,
  type ISODate,
} from '../lib/medicines'

const DAY_MS = 24 * 60 * 60 * 1_000
const CLIENT_ID_MAX = 96
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface ScheduledTuple {
  medicineId: string
  date: ISODate
  time: HHMM
}

interface AsNeededTuple {
  medicineId: string
  suffix: string
}

const isoDateArb: fc.Arbitrary<ISODate> = fc.integer({
  min: 0,
  max: 36_524,
}).map((day) =>
  new Date(Date.UTC(2000, 0, 1) + day * DAY_MS).toISOString().slice(0, 10) as ISODate)

const hhmmArb: fc.Arbitrary<HHMM> = fc.integer({ min: 0, max: 1_439 })
  .map((minuteOfDay) => {
    const hours = Math.floor(minuteOfDay / 60).toString().padStart(2, '0')
    const minutes = (minuteOfDay % 60).toString().padStart(2, '0')
    return `${hours}:${minutes}` as HHMM
  })

const scheduledTupleArb: fc.Arbitrary<ScheduledTuple> = fc.record({
  medicineId: fc.uuid(),
  date: isoDateArb,
  time: hhmmArb,
})

const scheduledIdentity = ({ medicineId, date, time }: ScheduledTuple): string =>
  `${medicineId}\0${date}\0${time}`

const sameScheduledTuple = (left: ScheduledTuple, right: ScheduledTuple): boolean =>
  left.medicineId === right.medicineId && left.date === right.date && left.time === right.time

const scheduledPairArb = scheduledTupleArb.chain((first) => fc.oneof(
  fc.constant({ first, second: { ...first } }),
  fc.uuid().filter((medicineId) => medicineId !== first.medicineId)
    .map((medicineId) => ({ first, second: { ...first, medicineId } })),
  isoDateArb.filter((date) => date !== first.date)
    .map((date) => ({ first, second: { ...first, date } })),
  hhmmArb.filter((time) => time !== first.time)
    .map((time) => ({ first, second: { ...first, time } })),
))

const uniqueScheduledTuplesArb = fc.uniqueArray(scheduledTupleArb, {
  minLength: 2,
  maxLength: 24,
  selector: scheduledIdentity,
})

const asNeededTupleArb: fc.Arbitrary<AsNeededTuple> = fc.record({
  medicineId: fc.uuid(),
  suffix: fc.uuid(),
})

const sameAsNeededTuple = (left: AsNeededTuple, right: AsNeededTuple): boolean =>
  left.medicineId === right.medicineId && left.suffix === right.suffix

const asNeededPairArb = asNeededTupleArb.chain((first) => fc.oneof(
  fc.constant({ first, second: { ...first } }),
  fc.uuid().filter((medicineId) => medicineId !== first.medicineId)
    .map((medicineId) => ({ first, second: { ...first, medicineId } })),
  fc.uuid().filter((suffix) => suffix !== first.suffix)
    .map((suffix) => ({ first, second: { ...first, suffix } })),
))

const distinctSuffixCaseArb = fc.tuple(
  fc.uuid(),
  fc.tuple(fc.uuid(), fc.uuid()).filter(([first, second]) => first !== second),
)

const invalidUuidArb = fc.string({ maxLength: 35 })
  .filter((value) => !UUID_PATTERN.test(value))

const invalidDates = [
  '',
  '2026-1-01',
  '2026-00-01',
  '2026-01-00',
  '2026-02-29',
  '2024-02-30',
  '2026-13-01',
  'not-a-date',
] as const

const invalidTimes = [
  '',
  '0:00',
  '00:0',
  '09:5',
  '24:00',
  '23:60',
  '-1:00',
  'noon',
] as const

const invalidScheduledCaseArb = fc.oneof(
  fc.tuple(invalidUuidArb, isoDateArb, hhmmArb).map(([medicineId, date, time]) => ({
    medicineId,
    date,
    time,
    expectedField: 'medicineId',
  })),
  fc.tuple(fc.uuid(), fc.constantFrom(...invalidDates), hhmmArb)
    .map(([medicineId, date, time]) => ({
      medicineId,
      date: date as ISODate,
      time,
      expectedField: 'date',
    })),
  fc.tuple(fc.uuid(), isoDateArb, fc.constantFrom(...invalidTimes))
    .map(([medicineId, date, time]) => ({
      medicineId,
      date,
      time: time as HHMM,
      expectedField: 'time',
    })),
)

const invalidAsNeededCaseArb = fc.oneof(
  fc.tuple(invalidUuidArb, fc.uuid()).map(([medicineId, suffix]) => ({
    medicineId,
    suffix,
    expectedMessage: 'medicineId must be a UUID',
  })),
  fc.tuple(fc.uuid(), invalidUuidArb).map(([medicineId, suffix]) => ({
    medicineId,
    suffix,
    expectedMessage: 'as-needed id must be a UUID',
  })),
  fc.tuple(fc.uuid(), fc.uuid()).map(([medicineId, suffix]) => ({
    medicineId,
    suffix: `${suffix}0`,
    expectedMessage: `at most ${CLIENT_ID_MAX} characters`,
  })),
)

const caughtRangeError = (action: () => unknown): RangeError => {
  try {
    action()
  } catch (error) {
    expect(error).toBeInstanceOf(RangeError)
    return error as RangeError
  }
  throw new Error('Expected action to throw RangeError')
}

// **Validates: Requirements 4.11, 4.12, 4.13, 4.14, 6.12, 12.11, 18.5**
describe('Property 2: Medicine log client ids are stable and tuple-specific', () => {
  it('creates the exact stable 66-character scheduled id for every valid tuple', () => {
    fc.assert(
      fc.property(scheduledTupleArb, ({ medicineId, date, time }) => {
        const expected = `medicine-log:${medicineId}:${date}:${time}`
        const first = scheduledClientId(medicineId, date, time)
        const repeated = scheduledClientId(medicineId, date, time)

        expect(first).toBe(expected)
        expect(first).toHaveLength(66)
        expect(first.length).toBeLessThanOrEqual(CLIENT_ID_MAX)
        expect(repeated).toBe(first)
      }),
      { numRuns: 200, seed: 4_120_002 },
    )
  })

  it('makes scheduled id equality equivalent to tuple equality and preserves distinct tuple uniqueness', () => {
    fc.assert(
      fc.property(scheduledPairArb, ({ first, second }) => {
        const firstId = scheduledClientId(first.medicineId, first.date, first.time)
        const secondId = scheduledClientId(second.medicineId, second.date, second.time)

        expect(firstId === secondId).toBe(sameScheduledTuple(first, second))
      }),
      { numRuns: 200, seed: 4_120_003 },
    )

    fc.assert(
      fc.property(uniqueScheduledTuplesArb, (tuples) => {
        const ids = tuples.map(({ medicineId, date, time }) =>
          scheduledClientId(medicineId, date, time))

        expect(new Set(ids).size).toBe(tuples.length)
      }),
      { numRuns: 125, seed: 4_120_004 },
    )
  })

  it('creates exact stable 96-character as-needed ids whose equality follows medicine and suffix equality', () => {
    fc.assert(
      fc.property(asNeededPairArb, ({ first, second }) => {
        const firstId = asNeededClientId(first.medicineId, first.suffix)
        const repeated = asNeededClientId(first.medicineId, first.suffix)
        const secondId = asNeededClientId(second.medicineId, second.suffix)

        expect(firstId).toBe(`medicine-log:${first.medicineId}:as-needed:${first.suffix}`)
        expect(firstId).toHaveLength(96)
        expect(firstId.length).toBe(CLIENT_ID_MAX)
        expect(repeated).toBe(firstId)
        expect(firstId === secondId).toBe(sameAsNeededTuple(first, second))
      }),
      { numRuns: 200, seed: 4_120_005 },
    )
  })

  it('keeps distinct as-needed UUID suffixes unique at the 96-character maximum', () => {
    fc.assert(
      fc.property(distinctSuffixCaseArb, ([medicineId, [firstSuffix, secondSuffix]]) => {
        const first = asNeededClientId(medicineId, firstSuffix)
        const second = asNeededClientId(medicineId, secondSuffix)

        expect(first).toBe(`medicine-log:${medicineId}:as-needed:${firstSuffix}`)
        expect(second).toBe(`medicine-log:${medicineId}:as-needed:${secondSuffix}`)
        expect(first).toHaveLength(CLIENT_ID_MAX)
        expect(second).toHaveLength(CLIENT_ID_MAX)
        expect(first).not.toBe(second)
      }),
      { numRuns: 200, seed: 4_120_006 },
    )
  })

  it('rejects invalid scheduled components and invalid or over-limit as-needed components', () => {
    fc.assert(
      fc.property(invalidScheduledCaseArb, ({ medicineId, date, time, expectedField }) => {
        const error = caughtRangeError(() => scheduledClientId(medicineId, date, time))
        expect(error.message).toContain(expectedField)
      }),
      { numRuns: 125, seed: 4_120_007 },
    )

    fc.assert(
      fc.property(invalidAsNeededCaseArb, ({ medicineId, suffix, expectedMessage }) => {
        const error = caughtRangeError(() => asNeededClientId(medicineId, suffix))
        expect(error.message).toContain(expectedMessage)
      }),
      { numRuns: 125, seed: 4_120_008 },
    )
  })
})
