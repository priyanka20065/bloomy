import { describe, expect, it } from 'vitest'
import {
  CARE_OFFSET_HEADER,
  addCalendarDays,
  careOffsetMinutes,
  careWriteHeaders,
  compareLocalDays,
  formatLocalDate,
  localDay,
  localHHMM,
  parseLocalDate,
  weekdayForLocalDate,
} from '../lib/careTime'

class DateWithOffset extends Date {
  constructor(private readonly offset: number) {
    super(0)
  }

  override getTimezoneOffset(): number {
    return this.offset
  }
}

describe('careTime local calendar helpers', () => {
  it('strictly parses leap days', () => {
    expect(parseLocalDate('2024-02-29')).toEqual({ year: 2024, month: 2, day: 29 })
    expect(parseLocalDate('2000-02-29')).toEqual({ year: 2000, month: 2, day: 29 })
    expect(parseLocalDate('2023-02-29')).toBeNull()
    expect(parseLocalDate('1900-02-29')).toBeNull()
  })

  it.each([
    '',
    '2024-2-09',
    '24-02-09',
    '2024-02-09T00:00:00Z',
    '2024-00-10',
    '2024-13-10',
    '2024-04-31',
    '2024-01-00',
  ])('rejects invalid local date %j', (value) => {
    expect(parseLocalDate(value)).toBeNull()
  })

  it('formats valid fields and rejects impossible fields', () => {
    expect(formatLocalDate({ year: 7, month: 1, day: 2 })).toBe('0007-01-02')
    expect(() => formatLocalDate({ year: 2025, month: 2, day: 29 })).toThrow(RangeError)
    expect(() => formatLocalDate({ year: 10_000, month: 1, day: 1 })).toThrow(RangeError)
  })

  it('adds calendar days across leap days and month boundaries', () => {
    expect(addCalendarDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addCalendarDays('2024-02-28', 2)).toBe('2024-03-01')
    expect(addCalendarDays('2023-03-01', -1)).toBe('2023-02-28')
    expect(addCalendarDays('2024-01-31', 1)).toBe('2024-02-01')
  })

  it('adds calendar days across year boundaries', () => {
    expect(addCalendarDays('2025-12-31', 1)).toBe('2026-01-01')
    expect(addCalendarDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(addCalendarDays('2024-06-15', 0)).toBe('2024-06-15')
  })

  it('does not skip or duplicate DST-host calendar dates', () => {
    expect(addCalendarDays('2024-03-09', 1)).toBe('2024-03-10')
    expect(addCalendarDays('2024-03-10', 1)).toBe('2024-03-11')
    expect(addCalendarDays('2024-11-02', 1)).toBe('2024-11-03')
    expect(addCalendarDays('2024-11-03', 1)).toBe('2024-11-04')
  })

  it('calculates weekdays with Sunday as zero', () => {
    expect(weekdayForLocalDate('2024-02-29')).toBe(4)
    expect(weekdayForLocalDate('2024-03-10')).toBe(0)
    expect(weekdayForLocalDate('2024-03-11')).toBe(1)
  })

  it('extracts the Date local day and wall-clock HH:mm', () => {
    const date = new Date(2026, 5, 9, 7, 5, 59)
    expect(localDay(date)).toBe('2026-06-09')
    expect(localHHMM(date)).toBe('07:05')
  })

  it('compares strict Local_Days', () => {
    expect(compareLocalDays('2024-02-29', '2024-03-01')).toBe(-1)
    expect(compareLocalDays('2026-06-09', '2026-06-09')).toBe(0)
    expect(compareLocalDays('2027-01-01', '2026-12-31')).toBe(1)
    expect(() => compareLocalDays('2024-02-30', '2024-03-01')).toThrow(RangeError)
  })

  it('negates west-of-UTC and east-of-UTC timezone offsets in care headers', () => {
    const west = new DateWithOffset(300)
    const east = new DateWithOffset(-330)

    expect(careOffsetMinutes(west)).toBe(-300)
    expect(careWriteHeaders(west)).toEqual({ [CARE_OFFSET_HEADER]: '-300' })
    expect(careOffsetMinutes(east)).toBe(330)
    expect(careWriteHeaders(east)).toEqual({ [CARE_OFFSET_HEADER]: '330' })
  })
})
