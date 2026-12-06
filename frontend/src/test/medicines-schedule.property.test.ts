// Feature: phase-8-medical-care, Property 1: Schedule expansion emits exactly the eligible occurrences
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  expandSchedule,
  type DueOccurrence,
  type HHMM,
  type ISODate,
  type Medicine,
} from '../lib/medicines'

const TIMESTAMP = '2026-01-01T00:00:00.000Z'
const LOWERCASE_LETTERS = [...'abcdefghijklmnopqrstuvwxyz']

interface CivilDate {
  year: number
  month: number
  day: number
}

interface ScheduleRange {
  from: ISODate
  to: ISODate
  fromDay: number
  toDay: number
}

interface ScheduleBounds {
  date: ISODate | null
  endDate?: ISODate
}

interface MedicineSpec {
  name: string
  kind: Medicine['kind']
  scheduleMode: Medicine['scheduleMode']
  times: HHMM[]
  weekdays?: number[]
  bounds: ScheduleBounds
  status: Medicine['status']
}

interface ScheduleCase extends ScheduleRange {
  medicines: Medicine[]
}

/*
 * This calendar model is intentionally independent from careTime.ts. It maps
 * Gregorian civil dates to integer days and back without constructing Date
 * objects or adding epoch milliseconds.
 */
const civilDayNumber = ({ year, month, day }: CivilDate): number => {
  const adjustedYear = year - (month <= 2 ? 1 : 0)
  const era = Math.floor(adjustedYear / 400)
  const yearOfEra = adjustedYear - era * 400
  const shiftedMonth = month + (month > 2 ? -3 : 9)
  const dayOfYear = Math.floor((153 * shiftedMonth + 2) / 5) + day - 1
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) + dayOfYear
  return era * 146_097 + dayOfEra - 719_468
}

const civilFromDayNumber = (dayNumber: number): CivilDate => {
  const shiftedDay = dayNumber + 719_468
  const era = Math.floor(shiftedDay / 146_097)
  const dayOfEra = shiftedDay - era * 146_097
  const yearOfEra = Math.floor(
    (dayOfEra - Math.floor(dayOfEra / 1_460) + Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) / 365,
  )
  let year = yearOfEra + era * 400
  const dayOfYear = dayOfEra - (
    365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100)
  )
  const shiftedMonth = Math.floor((5 * dayOfYear + 2) / 153)
  const day = dayOfYear - Math.floor((153 * shiftedMonth + 2) / 5) + 1
  const month = shiftedMonth + (shiftedMonth < 10 ? 3 : -9)
  year += month <= 2 ? 1 : 0
  return { year, month, day }
}

const parseIsoDay = (date: ISODate): number => {
  const [year, month, day] = date.split('-').map(Number)
  return civilDayNumber({ year, month, day })
}

const isoFromDayNumber = (dayNumber: number): ISODate => {
  const { year, month, day } = civilFromDayNumber(dayNumber)
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as ISODate
}

const weekdayFromDayNumber = (dayNumber: number): number =>
  ((dayNumber + 4) % 7 + 7) % 7

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const normalizeNameForOracle = (value: string): string =>
  value.trim().replace(/\s+/g, ' ').toLowerCase()

const compareOccurrences = (left: DueOccurrence, right: DueOccurrence): number =>
  compareText(left.date, right.date) ||
  compareText(left.time, right.time) ||
  compareText(
    normalizeNameForOracle(left.medicineName),
    normalizeNameForOracle(right.medicineName),
  ) ||
  compareText(left.medicineId, right.medicineId)

const oracleExpandSchedule = (
  medicines: readonly Medicine[],
  from: ISODate,
  to: ISODate,
): DueOccurrence[] => {
  const fromDay = parseIsoDay(from)
  const toDay = parseIsoDay(to)
  const occurrenceByKey = new Map<string, DueOccurrence>()

  for (let dayNumber = fromDay; dayNumber <= toDay; dayNumber += 1) {
    const date = isoFromDayNumber(dayNumber)
    const weekday = weekdayFromDayNumber(dayNumber)

    for (const medicine of medicines) {
      if (medicine.status !== 'active' || medicine.scheduleMode !== 'scheduled') continue
      if (medicine.date !== null && dayNumber < parseIsoDay(medicine.date)) continue
      if (medicine.endDate !== undefined && dayNumber > parseIsoDay(medicine.endDate)) continue
      if (medicine.weekdays !== undefined && !medicine.weekdays.includes(weekday)) continue

      for (const time of medicine.times ?? []) {
        const key = `medicine-log:${medicine.id}:${date}:${time}`
        const candidate: DueOccurrence = {
          key,
          medicineId: medicine.id,
          medicineName: medicine.name,
          kind: medicine.kind,
          date,
          time,
          log: null,
          elapsed: false,
        }
        const current = occurrenceByKey.get(key)
        if (current === undefined || compareOccurrences(candidate, current) < 0) {
          occurrenceByKey.set(key, candidate)
        }
      }
    }
  }

  return [...occurrenceByKey.values()].sort(compareOccurrences)
}

const hhmmArb: fc.Arbitrary<HHMM> = fc.oneof(
  fc.constant('00:00' as HHMM),
  fc.constant('23:59' as HHMM),
  fc.integer({ min: 0, max: 1_439 }).map((minuteOfDay) => {
    const hour = Math.floor(minuteOfDay / 60)
    const minute = minuteOfDay % 60
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` as HHMM
  }),
)

const timesArb: fc.Arbitrary<HHMM[]> = fc.uniqueArray(hhmmArb, {
  minLength: 1,
  maxLength: 6,
})

const weekdaysArb: fc.Arbitrary<number[] | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.uniqueArray(fc.integer({ min: 0, max: 6 }), {
    minLength: 1,
    maxLength: 7,
  }),
)

const wordArb = fc.array(fc.constantFrom(...LOWERCASE_LETTERS), {
  minLength: 1,
  maxLength: 10,
}).map((characters) => characters.join(''))

const nameArb: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('Alpha Care', 'ALPHA   CARE', 'beta', 'Beta', 'Zulu'),
  fc.tuple(wordArb, fc.option(wordArb, { nil: null }), fc.boolean())
    .map(([first, second, uppercase]) => {
      const value = second === null ? first : `${first}  ${second}`
      return uppercase ? value.toUpperCase() : value
    }),
)

const DST_ADJACENT_DATES = [
  '2023-03-12',
  '2023-10-29',
  '2023-11-05',
  '2024-03-10',
  '2024-03-31',
  '2024-10-27',
  '2024-11-03',
  '2025-03-09',
  '2025-03-30',
  '2025-10-26',
  '2025-11-02',
  '2026-03-08',
  '2026-03-29',
  '2026-10-25',
  '2026-11-01',
] as const satisfies readonly ISODate[]

const scheduleRangeArb: fc.Arbitrary<ScheduleRange> = fc.record({
  anchor: fc.constantFrom(...DST_ADJACENT_DATES),
  daysBefore: fc.integer({ min: 0, max: 7 }),
  daysAfter: fc.integer({ min: 0, max: 7 }),
}).map(({ anchor, daysBefore, daysAfter }) => {
  const anchorDay = parseIsoDay(anchor)
  const fromDay = anchorDay - daysBefore
  const toDay = anchorDay + daysAfter
  return {
    from: isoFromDayNumber(fromDay),
    to: isoFromDayNumber(toDay),
    fromDay,
    toDay,
  }
})

type BoundsMode = 'none' | 'start' | 'end' | 'both'

const boundsModeArb: fc.Arbitrary<BoundsMode> = fc.constantFrom('none', 'start', 'end', 'both')

const scheduleBoundsArb = (range: ScheduleRange): fc.Arbitrary<ScheduleBounds> => {
  const boundaryDayArb = fc.oneof(
    fc.constant(range.fromDay - 1),
    fc.constant(range.fromDay),
    fc.constant(range.toDay),
    fc.constant(range.toDay + 1),
    fc.integer({ min: range.fromDay - 10, max: range.toDay + 10 }),
  )

  return fc.tuple(boundsModeArb, boundaryDayArb, boundaryDayArb)
    .map(([mode, firstDay, secondDay]) => {
      if (mode === 'none') return { date: null }
      if (mode === 'start') return { date: isoFromDayNumber(firstDay) }
      if (mode === 'end') {
        return { date: null, endDate: isoFromDayNumber(secondDay) }
      }

      const startDay = Math.min(firstDay, secondDay)
      const endDay = Math.max(firstDay, secondDay)
      return {
        date: isoFromDayNumber(startDay),
        endDate: isoFromDayNumber(endDay),
      }
    })
}

const medicineSpecArb = (range: ScheduleRange): fc.Arbitrary<MedicineSpec> => fc.record({
  name: nameArb,
  kind: fc.constantFrom<Medicine['kind']>('medicine', 'supplement'),
  scheduleMode: fc.constantFrom<Medicine['scheduleMode']>('scheduled', 'as_needed'),
  times: timesArb,
  weekdays: weekdaysArb,
  bounds: scheduleBoundsArb(range),
  status: fc.constantFrom<Medicine['status']>('active', 'archived'),
}).map((generated) => ({
  ...generated,
  times: [...generated.times],
  ...(generated.weekdays === undefined ? {} : { weekdays: [...generated.weekdays] }),
}))

const medicineFromSpec = (id: string, spec: MedicineSpec): Medicine => ({
  id,
  name: spec.name,
  kind: spec.kind,
  scheduleMode: spec.scheduleMode,
  ...(spec.scheduleMode === 'scheduled' ? { times: [...spec.times] } : {}),
  ...(spec.weekdays === undefined ? {} : { weekdays: [...spec.weekdays] }),
  ...(spec.bounds.endDate === undefined ? {} : { endDate: spec.bounds.endDate }),
  status: spec.status,
  date: spec.bounds.date,
  clientId: null,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
})

const cloneMedicine = (medicine: Medicine): Medicine => ({
  ...medicine,
  ...(medicine.times === undefined ? {} : { times: [...medicine.times] }),
  ...(medicine.weekdays === undefined ? {} : { weekdays: [...medicine.weekdays] }),
})

const fixedSpec = (
  name: string,
  scheduleMode: Medicine['scheduleMode'],
  status: Medicine['status'],
  times: readonly HHMM[],
): MedicineSpec => ({
  name,
  kind: 'medicine',
  scheduleMode,
  times: [...times],
  bounds: { date: null },
  status,
})

const scheduleCaseArb: fc.Arbitrary<ScheduleCase> = scheduleRangeArb.chain((range) =>
  fc.record({
    ids: fc.uniqueArray(fc.uuid(), { minLength: 10, maxLength: 10 }),
    commonTimes: fc.uniqueArray(hhmmArb, { minLength: 2, maxLength: 2 }),
    boundedSpec: medicineSpecArb(range),
    extraSpecs: fc.array(medicineSpecArb(range), { minLength: 0, maxLength: 4 }),
    rotationSeed: fc.nat(1_000),
    reverse: fc.boolean(),
  }).map(({ ids, commonTimes, boundedSpec, extraSpecs, rotationSeed, reverse }) => {
    const descendingTimes = [...commonTimes].sort(compareText).reverse()
    const alphaFirst = medicineFromSpec(
      ids[0],
      fixedSpec('Alpha Care', 'scheduled', 'active', descendingTimes),
    )
    const generated = [
      alphaFirst,
      medicineFromSpec(
        ids[1],
        fixedSpec('ALPHA   CARE', 'scheduled', 'active', descendingTimes),
      ),
      medicineFromSpec(ids[2], fixedSpec('Zulu', 'scheduled', 'active', descendingTimes)),
      medicineFromSpec(ids[3], fixedSpec('As needed', 'as_needed', 'active', descendingTimes)),
      medicineFromSpec(ids[4], fixedSpec('Archived', 'scheduled', 'archived', descendingTimes)),
      medicineFromSpec(ids[5], {
        ...boundedSpec,
        scheduleMode: 'scheduled',
        status: 'active',
      }),
      ...extraSpecs.map((spec, index) => medicineFromSpec(ids[index + 6], spec)),
      cloneMedicine(alphaFirst),
    ]

    const rotation = rotationSeed % generated.length
    const rotated = [...generated.slice(rotation), ...generated.slice(0, rotation)]
    const medicines = reverse ? rotated.reverse() : rotated
    return { ...range, medicines }
  }),
)

const occurrenceMembership = (occurrence: DueOccurrence): string => JSON.stringify([
  occurrence.medicineId,
  occurrence.medicineName,
  occurrence.kind,
  occurrence.date,
  occurrence.time,
  occurrence.key,
])

// **Validates: Requirements 2.5, 2.7, 2.8, 2.9, 2.10, 2.11, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 18.4**
describe('Property 1: Schedule expansion emits exactly the eligible occurrences', () => {
  it('matches an independent calendar oracle without duplicates, reordering, or input mutation', () => {
    fc.assert(
      fc.property(scheduleCaseArb, ({ medicines, from, to }) => {
        const medicinesBefore = medicines.map(cloneMedicine)
        const expected = oracleExpandSchedule(medicines, from, to)
        const actual = expandSchedule(medicines, from, to)

        expect(actual).toEqual(expected)
        expect(actual.map(occurrenceMembership).slice().sort(compareText))
          .toEqual(expected.map(occurrenceMembership).slice().sort(compareText))

        const keys = actual.map((occurrence) => occurrence.key)
        expect(new Set(keys).size).toBe(keys.length)
        for (const occurrence of actual) {
          expect(occurrence.key).toBe(
            `medicine-log:${occurrence.medicineId}:${occurrence.date}:${occurrence.time}`,
          )
        }

        for (let index = 1; index < actual.length; index += 1) {
          expect(compareOccurrences(actual[index - 1], actual[index])).toBeLessThan(0)
        }

        expect(new Set(medicines.map((medicine) => medicine.id)).size)
          .toBeLessThan(medicines.length)
        expect(expandSchedule(medicines, from, to)).toEqual(actual)
        expect(medicines).toEqual(medicinesBefore)
      }),
      { numRuns: 200, seed: 13_010_001 },
    )
  })
})
