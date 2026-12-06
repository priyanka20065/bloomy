export const CARE_OFFSET_HEADER = 'X-Bloomly-UTC-Offset-Minutes'

/** Calendar fields for one strict YYYY-MM-DD Local_Day. */
export interface LocalDateParts {
  year: number
  month: number
  day: number
}

const ISO_LOCAL_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const pad2 = (value: number): string => String(value).padStart(2, '0')

const isLeapYear = (year: number): boolean => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)

const daysInMonth = (year: number, month: number): number => {
  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

const hasValidFields = ({ year, month, day }: LocalDateParts): boolean =>
  Number.isInteger(year) && year >= 0 && year <= 9999 &&
  Number.isInteger(month) && month >= 1 && month <= 12 &&
  Number.isInteger(day) && day >= 1 && day <= daysInMonth(year, month)

/** Parses exactly YYYY-MM-DD and rejects normalized or impossible calendar dates. */
export function parseLocalDate(value: string): LocalDateParts | null {
  const match = ISO_LOCAL_DATE.exec(value)
  if (!match) return null

  const parts: LocalDateParts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  }
  return hasValidFields(parts) ? parts : null
}

/** Formats valid Gregorian calendar fields as exactly YYYY-MM-DD. */
export function formatLocalDate(parts: LocalDateParts): string {
  if (!hasValidFields(parts)) throw new RangeError('Invalid local calendar date')
  return `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`
}

const requireLocalDate = (value: string): LocalDateParts => {
  const parts = parseLocalDate(value)
  if (!parts) throw new RangeError('Invalid local calendar date')
  return parts
}

const utcCalendarDate = (parts: LocalDateParts): Date => {
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  // setUTCFullYear avoids Date.UTC's special treatment of years 0 through 99.
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day)
  return date
}

const requireValidDate = (date: Date): void => {
  if (Number.isNaN(date.getTime())) throw new RangeError('Invalid Date')
}

/** Formats the Local_Day represented by a Date's local calendar fields. */
export function localDay(date: Date = new Date()): string {
  requireValidDate(date)
  return formatLocalDate({ year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate() })
}

/** Adds whole Gregorian calendar days without local epoch arithmetic. */
export function addCalendarDays(value: string, amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Calendar-day amount must be a safe integer')

  const date = utcCalendarDate(requireLocalDate(value))
  date.setUTCDate(date.getUTCDate() + amount)
  if (Number.isNaN(date.getTime())) throw new RangeError('Local calendar date is outside the supported range')

  return formatLocalDate({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  })
}

/** Returns the Local_Day weekday using 0 for Sunday through 6 for Saturday. */
export function weekdayForLocalDate(value: string): number {
  return utcCalendarDate(requireLocalDate(value)).getUTCDay()
}

/** Extracts the Date's local wall-clock time as HH:mm. */
export function localHHMM(date: Date = new Date()): string {
  requireValidDate(date)
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** Compares strict Local_Days and returns -1, 0, or 1. */
export function compareLocalDays(left: string, right: string): -1 | 0 | 1 {
  const a = requireLocalDate(left)
  const b = requireLocalDate(right)
  const aKey = a.year * 10_000 + a.month * 100 + a.day
  const bKey = b.year * 10_000 + b.month * 100 + b.day
  return aKey < bKey ? -1 : aKey > bKey ? 1 : 0
}

/** Device offset in minutes east of UTC, matching the backend header contract. */
export function careOffsetMinutes(date: Date = new Date()): number {
  const value = -date.getTimezoneOffset()
  if (!Number.isFinite(value)) throw new RangeError('Invalid timezone offset')
  return value
}

/** Header supplied by Phase 8 record writes only. */
export function careWriteHeaders(date: Date = new Date()): Record<typeof CARE_OFFSET_HEADER, string> {
  return { [CARE_OFFSET_HEADER]: String(careOffsetMinutes(date)) }
}
