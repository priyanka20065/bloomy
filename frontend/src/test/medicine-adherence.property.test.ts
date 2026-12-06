// Feature: phase-8-medical-care, Property 3: Factual adherence is an elapsed-occurrence partition
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  adherenceSummary,
  type AdherenceSummary,
  type HHMM,
  type ISODate,
  type Medicine,
  type MedicineLog,
  type MedicineLogStatus,
} from '../lib/medicines'

const MINUTE_MS = 60_000
const TIMESTAMP = '2026-01-01T00:00:00.000Z'
const LOG_STATUSES = ['taken', 'skipped'] as const satisfies readonly MedicineLogStatus[]

interface CivilDate {
  year: number
  month: number
  day: number
}

interface OracleOccurrence {
  key: string
  medicineId: string
  date: ISODate
  time: HHMM
}

interface BoundsSpec {
  startOffset: number | null
  endOffset: number | null
}

interface ExtraScheduleSpec {
  kind: Medicine['kind']
  status: Medicine['status']
  times: number[]
  weekdays?: number[]
  bounds: BoundsSpec
}

type ThresholdMode = 'one' | 'two' | 'three' | 'dense'

interface AdherenceCase {
  now: Date
  thresholdMode: ThresholdMode
  scheduledMedicines: Medicine[]
  asNeededMedicines: Medicine[]
  baseLogs: MedicineLog[]
  asNeededLogs: MedicineLog[]
  changedAsNeededLogs: MedicineLog[]
  duplicate: {
    targetKey: string
    olderId: string
    newestId: string
    olderStatus: MedicineLogStatus
    newestStatus: MedicineLogStatus
  }
  ignoredExactKeys: string[]
}

/*
 * The oracle uses integer Gregorian civil days. It does not call careTime,
 * schedule expansion, log attachment, or any other production helper.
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

const isoFromDayNumber = (dayNumber: number): ISODate => {
  const { year, month, day } = civilFromDayNumber(dayNumber)
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as ISODate
}

const parseIsoDay = (date: ISODate): number => {
  const [year, month, day] = date.split('-').map(Number)
  return civilDayNumber({ year, month, day })
}

const localIsoDate = (date: Date): ISODate => isoFromDayNumber(civilDayNumber({
  year: date.getFullYear(),
  month: date.getMonth() + 1,
  day: date.getDate(),
}))

const minuteOfLocalDay = (date: Date): number => date.getHours() * 60 + date.getMinutes()

const hhmmFromMinute = (minuteOfDay: number): HHMM => {
  const hours = Math.floor(minuteOfDay / 60)
  const minutes = minuteOfDay % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}` as HHMM
}

const weekdayFromDayNumber = (dayNumber: number): number =>
  ((dayNumber + 4) % 7 + 7) % 7

const exactScheduledKey = (
  medicineId: string,
  date: ISODate,
  time: HHMM,
): string => `medicine-log:${medicineId}:${date}:${time}`

const exactAsNeededKey = (medicineId: string, suffix: string): string =>
  `medicine-log:${medicineId}:as-needed:${suffix}`

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

const compareLogsNewestFirst = (left: MedicineLog, right: MedicineLog): number =>
  compareText(right.loggedAt, left.loggedAt) ||
  compareText(right.updatedAt, left.updatedAt) ||
  compareText(right.createdAt, left.createdAt) ||
  compareText(left.id, right.id)

const oracleElapsedOccurrences = (
  medicines: readonly Medicine[],
  now: Date,
  days: 7 | 30,
): OracleOccurrence[] => {
  const today = localIsoDate(now)
  const todayNumber = parseIsoDay(today)
  const fromDay = todayNumber - days + 1
  const currentTime = hhmmFromMinute(minuteOfLocalDay(now))
  const seen = new Set<string>()
  const occurrences: OracleOccurrence[] = []

  for (const medicine of medicines) {
    if (medicine.status !== 'active' || medicine.scheduleMode !== 'scheduled') continue

    const times = [...new Set(medicine.times ?? [])].sort(compareText)
    const weekdays = medicine.weekdays === undefined ? null : new Set(medicine.weekdays)
    const startDay = medicine.date === null ? null : parseIsoDay(medicine.date)
    const endDay = medicine.endDate === undefined ? null : parseIsoDay(medicine.endDate)

    for (let dayNumber = fromDay; dayNumber <= todayNumber; dayNumber += 1) {
      if (startDay !== null && dayNumber < startDay) continue
      if (endDay !== null && dayNumber > endDay) continue
      if (weekdays !== null && !weekdays.has(weekdayFromDayNumber(dayNumber))) continue

      const date = isoFromDayNumber(dayNumber)
      for (const time of times) {
        if (dayNumber === todayNumber && time > currentTime) continue

        const key = exactScheduledKey(medicine.id, date, time)
        if (seen.has(key)) continue
        seen.add(key)
        occurrences.push({ key, medicineId: medicine.id, date, time })
      }
    }
  }

  return occurrences
}

const latestExactLogs = (logs: readonly MedicineLog[]): ReadonlyMap<string, MedicineLog> => {
  const latest = new Map<string, MedicineLog>()

  for (const log of logs) {
    if (log.scheduledTime === undefined) continue
    const key = exactScheduledKey(log.medicineId, log.date, log.scheduledTime)
    if (log.clientId !== key) continue

    const current = latest.get(key)
    if (current === undefined || compareLogsNewestFirst(log, current) < 0) {
      latest.set(key, log)
    }
  }

  return latest
}

const oracleAdherence = (
  medicines: readonly Medicine[],
  logs: readonly MedicineLog[],
  now: Date,
  days: 7 | 30,
): AdherenceSummary => {
  const occurrences = oracleElapsedOccurrences(medicines, now, days)
  const logsByKey = latestExactLogs(logs)
  let taken = 0
  let skipped = 0
  let unlogged = 0

  for (const occurrence of occurrences) {
    const status = logsByKey.get(occurrence.key)?.status
    if (status === 'taken') taken += 1
    else if (status === 'skipped') skipped += 1
    else unlogged += 1
  }

  const elapsed = occurrences.length
  const percentage = elapsed < 3
    ? null
    : Math.min(100, Math.max(0, Math.round((100 * taken) / elapsed)))

  return { days, elapsed, taken, skipped, unlogged, percentage }
}

const instantBefore = (now: Date, minutes: number): string =>
  new Date(now.getTime() - minutes * MINUTE_MS).toISOString()

const logUuid = (index: number): string =>
  `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`

const medicineLog = (
  id: string,
  medicineId: string,
  date: ISODate,
  scheduledTime: HHMM | undefined,
  status: MedicineLogStatus,
  clientId: string,
  instant: string,
): MedicineLog => ({
  id,
  medicineId,
  date,
  ...(scheduledTime === undefined ? {} : { scheduledTime }),
  status,
  clientId,
  loggedAt: instant,
  createdAt: instant,
  updatedAt: instant,
})

const exactLog = (
  occurrence: OracleOccurrence,
  id: string,
  status: MedicineLogStatus,
  instant: string,
): MedicineLog => medicineLog(
  id,
  occurrence.medicineId,
  occurrence.date,
  occurrence.time,
  status,
  occurrence.key,
  instant,
)

const minGeneratedDay = civilDayNumber({ year: 2023, month: 1, day: 1 })
const maxGeneratedDay = civilDayNumber({ year: 2029, month: 12, day: 31 })

const localNowArb: fc.Arbitrary<Date> = fc.record({
  dayNumber: fc.integer({ min: minGeneratedDay, max: maxGeneratedDay }),
  minuteOfDay: fc.integer({ min: 0, max: 1_438 }),
  second: fc.integer({ min: 0, max: 59 }),
}).map(({ dayNumber, minuteOfDay, second }) => {
  const { year, month, day } = civilFromDayNumber(dayNumber)
  return new Date(
    year,
    month - 1,
    day,
    Math.floor(minuteOfDay / 60),
    minuteOfDay % 60,
    second,
    0,
  )
}).filter((now) => Number.isFinite(now.getTime()) && minuteOfLocalDay(now) < 1_439)

const timesArb: fc.Arbitrary<number[]> = fc.uniqueArray(
  fc.integer({ min: 0, max: 1_439 }),
  { minLength: 1, maxLength: 3 },
).map((times) => [...times].sort((left, right) => left - right))

const weekdaysArb: fc.Arbitrary<number[] | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.uniqueArray(fc.integer({ min: 0, max: 6 }), {
    minLength: 1,
    maxLength: 7,
  }).map((weekdays) => [...weekdays].sort((left, right) => left - right)),
)

const boundsArb: fc.Arbitrary<BoundsSpec> = fc.oneof(
  fc.constant({ startOffset: null, endOffset: null }),
  fc.integer({ min: -35, max: 5 }).map((startOffset): BoundsSpec => ({
    startOffset,
    endOffset: null,
  })),
  fc.integer({ min: -35, max: 35 }).map((endOffset): BoundsSpec => ({
    startOffset: null,
    endOffset,
  })),
  fc.tuple(
    fc.integer({ min: -35, max: 5 }),
    fc.integer({ min: 0, max: 40 }),
  ).map(([startOffset, span]): BoundsSpec => ({
    startOffset,
    endOffset: startOffset + span,
  })),
)

const extraScheduleSpecArb: fc.Arbitrary<ExtraScheduleSpec> = fc.record({
  kind: fc.constantFrom<Medicine['kind']>('medicine', 'supplement'),
  status: fc.constantFrom<Medicine['status']>('active', 'archived'),
  times: timesArb,
  weekdays: weekdaysArb,
  bounds: boundsArb,
}).map((spec) => ({
  ...spec,
  times: [...spec.times],
  ...(spec.weekdays === undefined ? {} : { weekdays: [...spec.weekdays] }),
}))

const logPatternArb: fc.Arbitrary<Array<MedicineLogStatus | null>> = fc.array(
  fc.oneof(
    fc.constant(null),
    fc.constantFrom<MedicineLogStatus>(...LOG_STATUSES),
  ),
  { minLength: 1, maxLength: 8 },
)

const scheduledMedicine = (
  id: string,
  name: string,
  kind: Medicine['kind'],
  status: Medicine['status'],
  times: readonly HHMM[],
  date: ISODate | null,
  endDate?: ISODate,
  weekdays?: readonly number[],
): Medicine => ({
  id,
  name,
  kind,
  scheduleMode: 'scheduled',
  times: [...times],
  ...(weekdays === undefined ? {} : { weekdays: [...weekdays] }),
  ...(endDate === undefined ? {} : { endDate }),
  status,
  date,
  clientId: null,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
})

const adherenceCaseArb: fc.Arbitrary<AdherenceCase> = localNowArb.chain((now) => {
  const currentMinute = minuteOfLocalDay(now)

  return fc.record({
    ids: fc.uniqueArray(fc.uuid(), { minLength: 10, maxLength: 10 }),
    elapsedMinute: fc.integer({ min: 0, max: currentMinute }),
    thresholdMode: fc.constantFrom<ThresholdMode>('one', 'two', 'three', 'dense'),
    latestStatus: fc.constantFrom<MedicineLogStatus>(...LOG_STATUSES),
    logPattern: logPatternArb,
    asNeededStatuses: fc.tuple(
      fc.constantFrom<MedicineLogStatus>(...LOG_STATUSES),
      fc.constantFrom<MedicineLogStatus>(...LOG_STATUSES),
      fc.constantFrom<MedicineLogStatus>(...LOG_STATUSES),
    ),
    extraSpecs: fc.array(extraScheduleSpecArb, { maxLength: 3 }),
    olderFirst: fc.boolean(),
  }).map(({
    ids,
    elapsedMinute,
    thresholdMode,
    latestStatus,
    logPattern,
    asNeededStatuses,
    extraSpecs,
    olderFirst,
  }) => {
    const today = localIsoDate(now)
    const todayNumber = parseIsoDay(today)
    const elapsedTime = hhmmFromMinute(elapsedMinute)
    const futureTime = hhmmFromMinute(currentMinute + 1)
    const sparseElapsed = thresholdMode === 'one'
      ? 1
      : thresholdMode === 'two'
        ? 2
        : 3
    const primaryDate = thresholdMode === 'dense'
      ? null
      : isoFromDayNumber(todayNumber - sparseElapsed + 1)

    const primary = scheduledMedicine(
      ids[0],
      'Primary routine',
      'medicine',
      'active',
      [elapsedTime],
      primaryDate,
    )
    const futureOnly = scheduledMedicine(
      ids[1],
      'Future routine',
      'supplement',
      'active',
      [futureTime],
      today,
    )
    const extras = extraSpecs.map((spec, index) => {
      const startDate = spec.bounds.startOffset === null
        ? null
        : isoFromDayNumber(todayNumber + spec.bounds.startOffset)
      const endDate = spec.bounds.endOffset === null
        ? undefined
        : isoFromDayNumber(todayNumber + spec.bounds.endOffset)
      const status = thresholdMode === 'dense' ? spec.status : 'archived'
      return scheduledMedicine(
        ids[index + 3],
        `Generated routine ${index}`,
        spec.kind,
        status,
        spec.times.map(hhmmFromMinute),
        startDate,
        endDate,
        spec.weekdays,
      )
    })
    const scheduledMedicines = [primary, futureOnly, ...extras]
    const asNeededMedicine: Medicine = {
      id: ids[2],
      name: 'As-needed routine',
      kind: 'medicine',
      scheduleMode: 'as_needed',
      status: 'active',
      date: null,
      clientId: null,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    }

    const elapsedThirty = oracleElapsedOccurrences(scheduledMedicines, now, 30)
    const targetKey = exactScheduledKey(primary.id, today, elapsedTime)
    const target = elapsedThirty.find((occurrence) => occurrence.key === targetKey)
    if (target === undefined) throw new Error('Generated primary occurrence must be elapsed')

    const olderStatus: MedicineLogStatus = latestStatus === 'taken' ? 'skipped' : 'taken'
    const older = exactLog(target, logUuid(1), olderStatus, instantBefore(now, 2))
    const newest = exactLog(target, logUuid(2), latestStatus, instantBefore(now, 1))
    const generatedExactLogs = elapsedThirty.flatMap((occurrence, index) => {
      if (occurrence.key === targetKey) return []
      const decision = logPattern[index % logPattern.length]
      return decision === null
        ? []
        : [exactLog(occurrence, logUuid(100 + index), decision, instantBefore(now, 20 + index))]
    })

    const unmatchedTime = hhmmFromMinute((currentMinute + 2) % 1_440)
    const outsideDate = isoFromDayNumber(todayNumber - 31)
    const futureKey = exactScheduledKey(futureOnly.id, today, futureTime)
    const unmatchedScheduleKey = exactScheduledKey(futureOnly.id, today, unmatchedTime)
    const outsideKey = exactScheduledKey(primary.id, outsideDate, elapsedTime)
    const unmatchedLogs = [
      medicineLog(
        logUuid(10),
        futureOnly.id,
        today,
        futureTime,
        asNeededStatuses[0],
        futureKey,
        instantBefore(now, 3),
      ),
      medicineLog(
        logUuid(11),
        futureOnly.id,
        today,
        unmatchedTime,
        asNeededStatuses[1],
        unmatchedScheduleKey,
        instantBefore(now, 4),
      ),
      medicineLog(
        logUuid(12),
        primary.id,
        outsideDate,
        elapsedTime,
        asNeededStatuses[2],
        outsideKey,
        instantBefore(now, 5),
      ),
      medicineLog(
        logUuid(13),
        primary.id,
        today,
        elapsedTime,
        olderStatus,
        `unmatched:${ids[7]}`,
        instantBefore(now, 6),
      ),
    ]
    const duplicateLogs = olderFirst ? [older, newest] : [newest, older]
    const baseLogs = [...duplicateLogs, ...generatedExactLogs, ...unmatchedLogs]

    const asNeededLogs = [
      medicineLog(
        logUuid(20),
        asNeededMedicine.id,
        today,
        undefined,
        asNeededStatuses[0],
        exactAsNeededKey(asNeededMedicine.id, ids[7]),
        instantBefore(now, 7),
      ),
      medicineLog(
        logUuid(21),
        asNeededMedicine.id,
        isoFromDayNumber(todayNumber - 1),
        elapsedTime,
        asNeededStatuses[1],
        exactAsNeededKey(asNeededMedicine.id, ids[8]),
        instantBefore(now, 8),
      ),
      medicineLog(
        logUuid(22),
        primary.id,
        today,
        elapsedTime,
        asNeededStatuses[2],
        exactAsNeededKey(primary.id, ids[9]),
        instantBefore(now, 9),
      ),
    ]
    const changedAsNeededLogs = asNeededLogs.map((log, index): MedicineLog => {
      const instant = instantBefore(now, 40 + index)
      return {
        ...log,
        status: log.status === 'taken' ? 'skipped' : 'taken',
        loggedAt: instant,
        createdAt: instant,
        updatedAt: instant,
      }
    })

    return {
      now,
      thresholdMode,
      scheduledMedicines,
      asNeededMedicines: [asNeededMedicine],
      baseLogs,
      asNeededLogs,
      changedAsNeededLogs,
      duplicate: {
        targetKey,
        olderId: older.id,
        newestId: newest.id,
        olderStatus,
        newestStatus: latestStatus,
      },
      ignoredExactKeys: [futureKey, unmatchedScheduleKey, outsideKey],
    }
  })
})

const statusContribution = (status: MedicineLogStatus, expected: MedicineLogStatus): number =>
  status === expected ? 1 : 0

// **Validates: Requirements 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 18.7**
describe('Property 3: Factual adherence is an elapsed-occurrence partition', () => {
  it('matches an independent oracle for exact, duplicate, unmatched, and as-needed logs', () => {
    fc.assert(
      fc.property(adherenceCaseArb, (generated) => {
        const fullMedicines = [
          ...generated.scheduledMedicines,
          ...generated.asNeededMedicines,
        ]
        const fullLogs = [...generated.baseLogs, ...generated.asNeededLogs]
        const medicinesBefore = JSON.stringify(fullMedicines)
        const baseLogsBefore = JSON.stringify(generated.baseLogs)
        const asNeededLogsBefore = JSON.stringify(generated.asNeededLogs)
        const changedLogsBefore = JSON.stringify(generated.changedAsNeededLogs)
        const nowBefore = generated.now.getTime()
        const exactDuplicates = generated.baseLogs.filter(
          (log) => log.clientId === generated.duplicate.targetKey,
        )

        expect(exactDuplicates).toHaveLength(2)
        expect(latestExactLogs(exactDuplicates).get(generated.duplicate.targetKey)?.id)
          .toBe(generated.duplicate.newestId)
        expect(generated.asNeededLogs.some((log) => log.scheduledTime === undefined)).toBe(true)

        for (const days of [7, 30] as const) {
          const expected = oracleAdherence(fullMedicines, fullLogs, generated.now, days)
          const actual = adherenceSummary(fullMedicines, fullLogs, generated.now, days)
          const elapsedOccurrences = oracleElapsedOccurrences(fullMedicines, generated.now, days)
          const elapsedKeys = new Set(elapsedOccurrences.map((occurrence) => occurrence.key))

          expect(actual).toEqual(expected)
          expect(actual.elapsed).toBe(elapsedOccurrences.length)
          expect(actual.elapsed).toBe(actual.taken + actual.skipped + actual.unlogged)
          for (const ignoredKey of generated.ignoredExactKeys) {
            expect(elapsedKeys.has(ignoredKey)).toBe(false)
          }

          const withoutLogs = adherenceSummary(fullMedicines, [], generated.now, days)
          expect(withoutLogs).toEqual({
            days,
            elapsed: elapsedOccurrences.length,
            taken: 0,
            skipped: 0,
            unlogged: elapsedOccurrences.length,
            percentage: elapsedOccurrences.length < 3 ? null : 0,
          })

          expect(actual.percentage === null).toBe(actual.elapsed < 3)
          if (actual.elapsed >= 3) {
            const rounded = Math.round((100 * actual.taken) / actual.elapsed)
            const clamped = Math.min(100, Math.max(0, rounded))
            expect(actual.percentage).toBe(clamped)
            expect(actual.percentage).toBeGreaterThanOrEqual(0)
            expect(actual.percentage).toBeLessThanOrEqual(100)
          }

          if (generated.thresholdMode !== 'dense') {
            const expectedElapsed = generated.thresholdMode === 'one'
              ? 1
              : generated.thresholdMode === 'two'
                ? 2
                : 3
            expect(actual.elapsed).toBe(expectedElapsed)
          }

          const baseline = adherenceSummary(
            generated.scheduledMedicines,
            generated.baseLogs,
            generated.now,
            days,
          )
          const withAsNeededMedicineOnly = adherenceSummary(
            fullMedicines,
            generated.baseLogs,
            generated.now,
            days,
          )
          const withChangedAsNeededLogs = adherenceSummary(
            fullMedicines,
            [...generated.baseLogs, ...generated.changedAsNeededLogs],
            generated.now,
            days,
          )
          expect(actual).toEqual(baseline)
          expect(withAsNeededMedicineOnly).toEqual(baseline)
          expect(withChangedAsNeededLogs).toEqual(baseline)

          expect(adherenceSummary(fullMedicines, fullLogs, generated.now, days)).toEqual(actual)
          expect(adherenceSummary(
            [...fullMedicines].reverse(),
            [...fullLogs].reverse(),
            generated.now,
            days,
          )).toEqual(actual)

          const withoutOlderLogs = fullLogs.filter(
            (log) => log.id !== generated.duplicate.olderId,
          )
          const withoutNewestLogs = fullLogs.filter(
            (log) => log.id !== generated.duplicate.newestId,
          )
          expect(adherenceSummary(
            fullMedicines,
            withoutOlderLogs,
            generated.now,
            days,
          )).toEqual(actual)

          const withoutNewest = adherenceSummary(
            fullMedicines,
            withoutNewestLogs,
            generated.now,
            days,
          )
          expect(withoutNewest).toEqual(oracleAdherence(
            fullMedicines,
            withoutNewestLogs,
            generated.now,
            days,
          ))
          expect(withoutNewest.elapsed).toBe(actual.elapsed)
          expect(withoutNewest.unlogged).toBe(actual.unlogged)
          expect(withoutNewest.taken).toBe(
            actual.taken +
            statusContribution(generated.duplicate.olderStatus, 'taken') -
            statusContribution(generated.duplicate.newestStatus, 'taken'),
          )
          expect(withoutNewest.skipped).toBe(
            actual.skipped +
            statusContribution(generated.duplicate.olderStatus, 'skipped') -
            statusContribution(generated.duplicate.newestStatus, 'skipped'),
          )
        }

        expect(JSON.stringify(fullMedicines)).toBe(medicinesBefore)
        expect(JSON.stringify(generated.baseLogs)).toBe(baseLogsBefore)
        expect(JSON.stringify(generated.asNeededLogs)).toBe(asNeededLogsBefore)
        expect(JSON.stringify(generated.changedAsNeededLogs)).toBe(changedLogsBefore)
        expect(generated.now.getTime()).toBe(nowBefore)
      }),
      { numRuns: 200, seed: 5_130_003 },
    )
  })
})
