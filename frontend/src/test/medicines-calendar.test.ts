import { describe, expect, it } from 'vitest'
import {
  UPCOMING_WINDOW_DAYS,
  inclusiveLocalDates,
  isElapsed,
  isWithinScheduleBounds,
  medicineWeekday,
  upcomingWindowBounds,
  type HHMM,
} from '../lib/medicines'

const atLocalTime = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date => new Date(year, month - 1, day, hour, minute, 0, 0)

describe('medicine local calendar helpers', () => {
  it('iterates inclusively across leap day and returns no dates for an inverted range', () => {
    expect(inclusiveLocalDates('2024-02-28', '2024-03-01')).toEqual([
      '2024-02-28',
      '2024-02-29',
      '2024-03-01',
    ])
    expect(inclusiveLocalDates('2024-03-01', '2024-02-29')).toEqual([])
  })

  it('keeps a spring-forward routine time unchanged and uses Sunday as weekday zero', () => {
    const routineTime: HHMM = '02:30'

    expect(inclusiveLocalDates('2024-03-09', '2024-03-11')).toEqual([
      '2024-03-09',
      '2024-03-10',
      '2024-03-11',
    ])
    expect(medicineWeekday('2024-03-10')).toBe(0)
    expect(isElapsed('2024-03-10', routineTime, atLocalTime(2024, 3, 10, 1, 59))).toBe(false)
    expect(isElapsed('2024-03-10', routineTime, atLocalTime(2024, 3, 10, 3, 0))).toBe(true)
    expect(routineTime).toBe('02:30')
  })

  it('compares the repeated fall-back hour only by its local HH:mm fields', () => {
    const routineTime: HHMM = '01:30'

    expect(inclusiveLocalDates('2024-11-02', '2024-11-04')).toEqual([
      '2024-11-02',
      '2024-11-03',
      '2024-11-04',
    ])
    expect(isElapsed('2024-11-03', routineTime, atLocalTime(2024, 11, 3, 1, 15))).toBe(false)
    expect(isElapsed('2024-11-03', routineTime, atLocalTime(2024, 11, 3, 1, 45))).toBe(true)
    expect(routineTime).toBe('01:30')
  })

  it('applies absent, start-only, end-only, and inclusive two-sided date bounds', () => {
    expect(isWithinScheduleBounds('2026-01-02', null)).toBe(true)

    expect(isWithinScheduleBounds('2025-12-31', '2026-01-01')).toBe(false)
    expect(isWithinScheduleBounds('2026-01-01', '2026-01-01')).toBe(true)
    expect(isWithinScheduleBounds('2026-01-02', '2026-01-01')).toBe(true)

    expect(isWithinScheduleBounds('2026-01-02', null, '2026-01-02')).toBe(true)
    expect(isWithinScheduleBounds('2026-01-03', null, '2026-01-02')).toBe(false)

    expect(isWithinScheduleBounds('2026-01-01', '2026-01-01', '2026-01-03')).toBe(true)
    expect(isWithinScheduleBounds('2026-01-03', '2026-01-01', '2026-01-03')).toBe(true)
  })

  it('moves the seven-day Upcoming_Window and elapsed boundary at local midnight', () => {
    const beforeMidnight = atLocalTime(2026, 1, 1, 23, 59)
    const midnight = atLocalTime(2026, 1, 2, 0, 0)

    expect(UPCOMING_WINDOW_DAYS).toBe(7)
    expect(upcomingWindowBounds(beforeMidnight)).toEqual({
      from: '2026-01-01',
      to: '2026-01-07',
    })
    expect(upcomingWindowBounds(midnight)).toEqual({
      from: '2026-01-02',
      to: '2026-01-08',
    })

    expect(isElapsed('2026-01-01', '23:59', midnight)).toBe(true)
    expect(isElapsed('2026-01-02', '00:00', midnight)).toBe(true)
    expect(isElapsed('2026-01-02', '00:01', midnight)).toBe(false)
    expect(isElapsed('2026-01-03', '00:00', midnight)).toBe(false)
  })
})
