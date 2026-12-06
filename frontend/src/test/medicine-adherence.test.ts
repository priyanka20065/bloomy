import { describe, expect, it } from 'vitest'
import {
  adherenceSummary,
  asNeededClientId,
  scheduledClientId,
  type HHMM,
  type ISODate,
  type Medicine,
  type MedicineLog,
  type MedicineLogStatus,
} from '../lib/medicines'

const scheduledMedicineId = '123e4567-e89b-12d3-a456-426614174100'
const asNeededMedicineId = '123e4567-e89b-12d3-a456-426614174200'
const timestamp = '2026-01-01T00:00:00.000Z'

const atLocalTime = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date => new Date(year, month - 1, day, hour, minute, 0, 0)

const medicine = (overrides: Partial<Medicine> = {}): Medicine => ({
  id: scheduledMedicineId,
  name: 'Daily routine',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  status: 'active',
  date: null,
  clientId: null,
  createdAt: timestamp,
  updatedAt: timestamp,
  ...overrides,
})

interface ScheduledLogOptions {
  id: string
  medicineId?: string
  date?: ISODate
  time?: HHMM
  status?: MedicineLogStatus
  loggedAt?: string
  createdAt?: string
  updatedAt?: string
}

const scheduledLog = ({
  id,
  medicineId = scheduledMedicineId,
  date = '2026-01-10',
  time = '08:00',
  status = 'taken',
  loggedAt = '2026-01-10T08:00:00.000Z',
  createdAt = loggedAt,
  updatedAt = createdAt,
}: ScheduledLogOptions): MedicineLog => ({
  id,
  medicineId,
  date,
  clientId: scheduledClientId(medicineId, date, time),
  scheduledTime: time,
  status,
  loggedAt,
  createdAt,
  updatedAt,
})

describe('factual medicine adherence summaries', () => {
  const now = atLocalTime(2026, 1, 10, 12, 0)
  const elapsedTimes = ['08:00', '09:00', '10:00'] as const

  it.each([
    { count: 0, percentage: null },
    { count: 1, percentage: null },
    { count: 2, percentage: null },
    { count: 3, percentage: 0 },
  ] as const)(
    'applies the percentage threshold at $count elapsed occurrences',
    ({ count, percentage }) => {
      const medicines = count === 0
        ? []
        : [medicine({ date: '2026-01-10', times: elapsedTimes.slice(0, count) })]

      expect(adherenceSummary(medicines, [], now, 7)).toEqual({
        days: 7,
        elapsed: count,
        taken: 0,
        skipped: 0,
        unlogged: count,
        percentage,
      })
    },
  )

  it('partitions every elapsed occurrence and rounds taken percentage to the nearest whole number', () => {
    const times = ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30'] as const
    const logs = [
      ...times.slice(0, 4).map((time, index) => scheduledLog({
        id: `taken-${index}`,
        time,
      })),
      scheduledLog({ id: 'skipped', time: times[4], status: 'skipped' }),
    ]

    expect(adherenceSummary([
      medicine({ date: '2026-01-10', times: [...times] }),
    ], logs, now, 7)).toEqual({
      days: 7,
      elapsed: 6,
      taken: 4,
      skipped: 1,
      unlogged: 1,
      percentage: 67,
    })
  })

  it('counts today at the current wall-clock minute and excludes later today times', () => {
    const summary = adherenceSummary([
      medicine({ date: '2026-01-10', times: ['11:59', '12:00', '12:01'] }),
    ], [], now, 7)

    expect(summary).toEqual({
      days: 7,
      elapsed: 2,
      taken: 0,
      skipped: 0,
      unlogged: 2,
      percentage: null,
    })
  })

  it('uses exactly 7 or 30 local days and honors inclusive schedule bounds', () => {
    const laterNow = atLocalTime(2026, 1, 30, 12, 0)
    const daily = medicine({ times: ['08:00'] })

    expect(adherenceSummary([daily], [], laterNow, 7).elapsed).toBe(7)
    expect(adherenceSummary([daily], [], laterNow, 30)).toMatchObject({
      days: 30,
      elapsed: 30,
      unlogged: 30,
      percentage: 0,
    })

    const bounded = medicine({
      id: '123e4567-e89b-12d3-a456-426614174101',
      date: '2026-01-08',
      endDate: '2026-01-09',
      times: ['08:00'],
    })
    expect(adherenceSummary([bounded], [], now, 7).elapsed).toBe(2)
  })

  it('is invariant when as-needed medicines and as-needed log entries are added', () => {
    const scheduled = medicine({ date: '2026-01-10' })
    const exactLog = scheduledLog({ id: 'exact-taken' })
    const baseline = adherenceSummary([scheduled], [exactLog], now, 7)
    const asNeeded = medicine({
      id: asNeededMedicineId,
      name: 'As needed entry',
      scheduleMode: 'as_needed',
      times: undefined,
    })
    const asNeededLogs: MedicineLog[] = [
      {
        id: 'as-needed-medicine-log',
        medicineId: asNeededMedicineId,
        date: '2026-01-10',
        clientId: asNeededClientId(
          asNeededMedicineId,
          '123e4567-e89b-12d3-a456-426614174201',
        ),
        status: 'taken',
        loggedAt: '2026-01-10T09:00:00.000Z',
        createdAt: '2026-01-10T09:00:00.000Z',
        updatedAt: '2026-01-10T09:00:00.000Z',
      },
      {
        id: 'as-needed-entry-for-scheduled-medicine',
        medicineId: scheduledMedicineId,
        date: '2026-01-10',
        clientId: asNeededClientId(
          scheduledMedicineId,
          '123e4567-e89b-12d3-a456-426614174202',
        ),
        scheduledTime: '08:00',
        status: 'skipped',
        loggedAt: '2026-01-10T10:00:00.000Z',
        createdAt: '2026-01-10T10:00:00.000Z',
        updatedAt: '2026-01-10T10:00:00.000Z',
      },
    ]

    expect(adherenceSummary(
      [scheduled, asNeeded],
      [exactLog, ...asNeededLogs],
      now,
      7,
    )).toEqual(baseline)
  })

  it('uses the latest exact log when duplicate persisted logs exist', () => {
    const scheduled = medicine({ date: '2026-01-10' })
    const older = scheduledLog({
      id: 'older-taken',
      status: 'taken',
      loggedAt: '2026-01-10T08:05:00.000Z',
    })
    const latest = scheduledLog({
      id: 'latest-skipped',
      status: 'skipped',
      loggedAt: '2026-01-10T09:00:00.000Z',
    })
    const expected = {
      days: 7 as const,
      elapsed: 1,
      taken: 0,
      skipped: 1,
      unlogged: 0,
      percentage: null,
    }

    expect(adherenceSummary([scheduled], [older, latest], now, 7)).toEqual(expected)
    expect(adherenceSummary([scheduled], [latest, older], now, 7)).toEqual(expected)
  })

  it('does not mutate medicine or log inputs', () => {
    const medicines = [medicine({
      date: '2026-01-09',
      weekdays: [5, 6],
      times: ['08:00', '09:00'],
    })]
    const logs = [scheduledLog({ id: 'immutable-log', date: '2026-01-09' })]
    const medicinesBefore = JSON.stringify(medicines)
    const logsBefore = JSON.stringify(logs)

    adherenceSummary(medicines, logs, now, 7)

    expect(JSON.stringify(medicines)).toBe(medicinesBefore)
    expect(JSON.stringify(logs)).toBe(logsBefore)
  })
})
