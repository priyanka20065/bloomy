import { describe, expect, it } from 'vitest'
import {
  adherenceSummary,
  asNeededClientId,
  attachLogs,
  expandSchedule,
  groupMedicineHistory,
  isElapsed,
  scheduledClientId,
  upcomingWindowBounds,
  type HHMM,
  type ISODate,
  type Medicine,
  type MedicineLog,
  type MedicineLogStatus,
} from '../lib/medicines'

const TIMESTAMP = '2026-01-01T00:00:00.000Z'
const SCHEDULED_ID = '123e4567-e89b-12d3-a456-426614174100'
const AS_NEEDED_ID = '123e4567-e89b-12d3-a456-426614174200'

const atLocalTime = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date => new Date(year, month - 1, day, hour, minute, 0, 0)

const medicine = (overrides: Partial<Medicine> = {}): Medicine => ({
  id: SCHEDULED_ID,
  name: 'Daily routine',
  kind: 'medicine',
  scheduleMode: 'scheduled',
  times: ['08:00'],
  status: 'active',
  date: null,
  clientId: null,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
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
  medicineId = SCHEDULED_ID,
  date = '2026-01-10',
  time = '08:00',
  status = 'taken',
  loggedAt = '2026-01-10T08:05:00.000Z',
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

describe('medicine schedule, logging, and factual summaries', () => {
  it('includes start and end dates only when their weekdays match', () => {
    const bounded = medicine({
      date: '2024-03-10',
      endDate: '2024-03-12',
      weekdays: [0, 2],
      times: ['08:00'],
    })

    expect(expandSchedule([bounded], '2024-03-09', '2024-03-13').map(({ date }) => date))
      .toEqual(['2024-03-10', '2024-03-12'])
  })

  it('supports open start or end bounds and excludes archived and as-needed medicines', () => {
    const endOnly = medicine({
      id: '123e4567-e89b-12d3-a456-426614174101',
      name: 'End only',
      endDate: '2026-01-02',
    })
    const startOnly = medicine({
      id: '123e4567-e89b-12d3-a456-426614174102',
      name: 'Start only',
      date: '2026-01-03',
    })
    const archived = medicine({
      id: '123e4567-e89b-12d3-a456-426614174103',
      name: 'Archived',
      status: 'archived',
    })
    const asNeeded = medicine({
      id: AS_NEEDED_ID,
      name: 'As needed',
      scheduleMode: 'as_needed',
      times: undefined,
    })

    const due = expandSchedule(
      [endOnly, startOnly, archived, asNeeded],
      '2026-01-01',
      '2026-01-04',
    )

    expect(due.filter(({ medicineId }) => medicineId === endOnly.id).map(({ date }) => date))
      .toEqual(['2026-01-01', '2026-01-02'])
    expect(due.filter(({ medicineId }) => medicineId === startOnly.id).map(({ date }) => date))
      .toEqual(['2026-01-03', '2026-01-04'])
    expect(due.some(({ medicineId }) => medicineId === archived.id || medicineId === asNeeded.id))
      .toBe(false)
  })

  it('recomputes an exact seven-day window from local-midnight inputs', () => {
    const beforeMidnight = atLocalTime(2026, 1, 31, 23, 59)
    const localMidnight = atLocalTime(2026, 2, 1, 0, 0)
    const beforeBounds = upcomingWindowBounds(beforeMidnight)
    const midnightBounds = upcomingWindowBounds(localMidnight)

    expect(beforeBounds).toEqual({ from: '2026-01-31', to: '2026-02-06' })
    expect(midnightBounds).toEqual({ from: '2026-02-01', to: '2026-02-07' })
    expect(expandSchedule([medicine()], midnightBounds.from, midnightBounds.to).map(({ date }) => date))
      .toEqual([
        '2026-02-01',
        '2026-02-02',
        '2026-02-03',
        '2026-02-04',
        '2026-02-05',
        '2026-02-06',
        '2026-02-07',
      ])
  })

  it('keeps one local date and the stored wall time across spring-forward and fall-back dates', () => {
    const spring = medicine({ times: ['02:30'] })
    const fall = medicine({ times: ['01:30'] })

    expect(expandSchedule([spring], '2024-03-09', '2024-03-11').map(({ date, time }) =>
      `${date} ${time}`,
    )).toEqual([
      '2024-03-09 02:30',
      '2024-03-10 02:30',
      '2024-03-11 02:30',
    ])
    expect(expandSchedule([fall], '2024-11-02', '2024-11-04').map(({ date, time }) =>
      `${date} ${time}`,
    )).toEqual([
      '2024-11-02 01:30',
      '2024-11-03 01:30',
      '2024-11-04 01:30',
    ])

    expect(isElapsed('2024-03-10', '02:30', atLocalTime(2024, 3, 10, 1, 59))).toBe(false)
    expect(isElapsed('2024-03-10', '02:30', atLocalTime(2024, 3, 10, 3, 0))).toBe(true)
    expect(isElapsed('2024-11-03', '01:30', atLocalTime(2024, 11, 3, 1, 15))).toBe(false)
    expect(isElapsed('2024-11-03', '01:30', atLocalTime(2024, 11, 3, 1, 45))).toBe(true)
  })

  it('creates the exact scheduled and as-needed client ids', () => {
    const scheduled = scheduledClientId(SCHEDULED_ID, '2026-01-10', '08:00')
    const suffix = '123e4567-e89b-12d3-a456-426614174999'
    const asNeeded = asNeededClientId(AS_NEEDED_ID, suffix)

    expect(scheduled).toBe(`medicine-log:${SCHEDULED_ID}:2026-01-10:08:00`)
    expect(scheduled).toHaveLength(66)
    expect(asNeeded).toBe(`medicine-log:${AS_NEEDED_ID}:as-needed:${suffix}`)
    expect(asNeeded).toHaveLength(96)
  })

  it('attaches the latest persisted log to its exact scheduled occurrence', () => {
    const due = expandSchedule([
      medicine({ date: '2026-01-10' }),
    ], '2026-01-10', '2026-01-10')
    const older = scheduledLog({
      id: '123e4567-e89b-12d3-a456-426614174301',
      status: 'taken',
      loggedAt: '2026-01-10T08:05:00.000Z',
    })
    const latest = scheduledLog({
      id: '123e4567-e89b-12d3-a456-426614174302',
      status: 'skipped',
      loggedAt: '2026-01-10T09:00:00.000Z',
    })

    expect(attachLogs(due, [latest, older])[0].log).toBe(latest)
    expect(attachLogs(due, [older, latest])[0].log).toBe(latest)
  })

  it('uses local wall-clock fields at past, exact-minute, future-minute, and midnight edges', () => {
    const noon = atLocalTime(2026, 1, 10, 12, 0)
    const localMidnight = atLocalTime(2026, 1, 11, 0, 0)

    expect(isElapsed('2026-01-09', '23:59', noon)).toBe(true)
    expect(isElapsed('2026-01-10', '12:00', noon)).toBe(true)
    expect(isElapsed('2026-01-10', '12:01', noon)).toBe(false)
    expect(isElapsed('2026-01-11', '00:00', noon)).toBe(false)
    expect(isElapsed('2026-01-10', '23:59', localMidnight)).toBe(true)
    expect(isElapsed('2026-01-11', '00:00', localMidnight)).toBe(true)
    expect(isElapsed('2026-01-11', '00:01', localMidnight)).toBe(false)
  })

  it('withholds percentages below three elapsed occurrences and rounds factual counts', () => {
    const now = atLocalTime(2026, 1, 10, 12, 0)
    const belowThresholdMedicine = medicine({
      date: '2026-01-10',
      times: ['08:00', '09:00'],
    })
    const belowThreshold = adherenceSummary([
      belowThresholdMedicine,
    ], [scheduledLog({
      id: '123e4567-e89b-12d3-a456-426614174401',
      time: '08:00',
    })], now, 7)

    expect(belowThreshold).toEqual({
      days: 7,
      elapsed: 2,
      taken: 1,
      skipped: 0,
      unlogged: 1,
      percentage: null,
    })

    const times: HHMM[] = ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30']
    const scheduled = medicine({ date: '2026-01-10', times })
    const logs = [
      ...times.slice(0, 4).map((time, index) => scheduledLog({
        id: `123e4567-e89b-12d3-a456-42661417441${index}`,
        time,
      })),
      scheduledLog({
        id: '123e4567-e89b-12d3-a456-426614174420',
        time: '10:00',
        status: 'skipped',
      }),
    ]
    const asNeeded = medicine({
      id: AS_NEEDED_ID,
      name: 'As needed',
      scheduleMode: 'as_needed',
      times: undefined,
    })
    const asNeededEntry: MedicineLog = {
      id: '123e4567-e89b-12d3-a456-426614174421',
      medicineId: AS_NEEDED_ID,
      date: '2026-01-10',
      clientId: asNeededClientId(
        AS_NEEDED_ID,
        '123e4567-e89b-12d3-a456-426614174422',
      ),
      status: 'taken',
      loggedAt: '2026-01-10T11:00:00.000Z',
      createdAt: '2026-01-10T11:00:00.000Z',
      updatedAt: '2026-01-10T11:00:00.000Z',
    }

    expect(adherenceSummary([scheduled, asNeeded], [...logs, asNeededEntry], now, 7)).toEqual({
      days: 7,
      elapsed: 6,
      taken: 4,
      skipped: 1,
      unlogged: 1,
      percentage: 67,
    })
  })

  it('groups history by descending date and newest log within each local date', () => {
    const olderDate = scheduledLog({
      id: '123e4567-e89b-12d3-a456-426614174501',
      date: '2026-01-09',
      loggedAt: '2026-01-09T12:00:00.000Z',
    })
    const earlierToday = scheduledLog({
      id: '123e4567-e89b-12d3-a456-426614174502',
      loggedAt: '2026-01-10T08:00:00.000Z',
    })
    const latestToday = scheduledLog({
      id: '123e4567-e89b-12d3-a456-426614174503',
      time: '09:00',
      loggedAt: '2026-01-10T10:00:00.000Z',
    })

    const history = groupMedicineHistory([earlierToday, olderDate, latestToday])

    expect([...history.keys()]).toEqual(['2026-01-10', '2026-01-09'])
    expect(history.get('2026-01-10')?.map(({ id }) => id)).toEqual([
      latestToday.id,
      earlierToday.id,
    ])
    expect(history.get('2026-01-09')).toEqual([olderDate])
  })
})
